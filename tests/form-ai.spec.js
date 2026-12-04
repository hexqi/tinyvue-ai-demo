import { test, expect } from '@playwright/test'
import { uiAgentBridge } from '../src/ai-bridge/bridge.js'
import { createAiScope } from '../src/ai-bridge/composables.js'

async function callBridgeTool(page, toolName, args) {
  return page.evaluate(
    async ({ toolName, args }) => {
      const tools = await document.modelContext.getTools()
      const tool = tools.find(({ name }) => name === toolName)
      if (!tool) throw new Error(`Tool not found: ${toolName}`)
      const raw = await document.modelContext.executeTool(tool, JSON.stringify(args))
      const decoded = typeof raw === 'string' ? JSON.parse(raw) : raw
      const text = decoded?.content?.[0]?.text
      return {
        isError: Boolean(decoded?.isError),
        payload: text ? JSON.parse(text) : decoded
      }
    },
    { toolName, args }
  )
}

async function openFormScene(page) {
  await page.goto('./')
  await page.getByRole('button', { name: /TinyForm 表单填充/ }).click()
  await expect(page.getByRole('heading', { name: /复杂表单 AI 填充/ })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('WebMCP 已就绪')
}

test('batch fill penetrates prod/publicAccess conditionals, dynamic rows, and validates consistently', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await openFormScene(page)

  // Verify 3 Bridge tools exist + existing Grid tool coexists honestly
  const toolNames = await page.evaluate(async () =>
    (await document.modelContext.getTools()).map((t) => t.name)
  )
  expect(toolNames).toContain('ui_snapshot')
  expect(toolNames).toContain('ui_act')
  expect(toolNames).toContain('ui_query')

  // Run preset batch fill via UI button
  await page.getByRole('button', { name: '一键批量填充生产立项' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByTestId('result')).toContainText('"status": "ok"')
  await expect(page.getByTestId('selected-owners')).toContainText('张明远')
  await expect(page.getByTestId('selected-owners')).toContainText('李思琪')
  await expect(page.locator('[data-testid="resources-table"] tbody tr')).toHaveCount(3)

  // Verify snapshot reflects all filled fields & conditional fields
  const snap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  expect(snap.isError).toBe(false)
  const fieldsMap = Object.fromEntries(snap.payload.fields.map((f) => [f.ref, f]))
  expect(fieldsMap['basic.projectName'].value).toBe('华东金融风控平台')
  expect(fieldsMap['basic.env'].value).toBe('prod')
  expect(fieldsMap['compliance.drLevel'].value).toBe('multi-az')
  expect(fieldsMap['compliance.approver'].value).toBe('ap_lin')
  expect(fieldsMap['compliance.encryptionMode'].value).toBe('dedicated-kms')
  expect(fieldsMap['compliance.securityReviewTicket'].value).toBe('SEC-202601')
  expect(fieldsMap['compliance.accessMode'].value).toBe('alb-waf')
  expect(fieldsMap['compliance.wafPolicy'].value).toBe('strict')
  expect(fieldsMap['compliance.bandwidthMbps'].value).toBe(200)
  expect(fieldsMap['compliance.cidrWhitelist'].value).toBe('10.20.0.0/16')
  expect(errors).toEqual([])
})

test('ui_query searches 120+ departments and returns fieldDetails', async ({ page }) => {
  await openFormScene(page)

  const qRes = await callBridgeTool(page, 'ui_query', {
    scope: 'cloud-order',
    query: 'options',
    ref: 'basic.departmentId',
    keyword: '金融',
    page: 1,
    pageSize: 5
  })
  expect(qRes.isError).toBe(false)
  expect(qRes.payload.items.length).toBeGreaterThan(0)
  expect(qRes.payload.items[0].label).toContain('金融')
  expect(qRes.payload.optionsVersion).toBeGreaterThanOrEqual(1)

  const dRes = await callBridgeTool(page, 'ui_query', {
    scope: 'cloud-order',
    query: 'fieldDetails',
    ref: 'basic.ownerEmail'
  })
  expect(dRes.isError).toBe(false)
  expect(dRes.payload.required).toBe(true)
  expect(dRes.payload.hasOpaqueValidator).toBe(false)
})

test('strict value rejection blocks subsequent submit and allows clean recovery', async ({ page }) => {
  await openFormScene(page)

  // Label instead of value must be rejected in strict mode, and submit must be skipped
  const failRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    mode: 'stop_on_error',
    steps: [
      { op: 'patch', values: { 'basic.region': '华东一区（上海）' } },
      { op: 'submit' }
    ]
  })
  expect(failRes.isError).toBe(true)
  expect(failRes.payload.status).toBe('failed')
  expect(failRes.payload.failedStep.failedFields[0].code).toBe('invalid_option_value')
  expect(failRes.payload.skippedSteps).toHaveLength(1)
  expect(failRes.payload.skippedSteps[0].op).toBe('submit')

  // Subsequent valid call recovers cleanly
  const okRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.region': 'cn-north-1' } }]
  })
  expect(okRes.isError).toBe(false)
  expect(okRes.payload.status).toBe('ok')
})

test('stable rowId targets the exact row after reorder and delete', async ({ page }) => {
  await openFormScene(page)

  const addRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      { op: 'addRow', collection: 'resources', value: { role: 'db', cpu: 16, memory: 64, count: 1 } },
      { op: 'addRow', collection: 'resources', value: { role: 'cache', cpu: 4, memory: 16, count: 2 } }
    ]
  })
  const dbRowId = addRes.payload.appliedSteps[0].result.rowId
  const cacheRowId = addRes.payload.appliedSteps[1].result.rowId

  // Reorder rows in UI (move last row up) and delete first row
  await page.locator(`[data-rowid="${cacheRowId}"]`).getByRole('button', { name: '上移' }).click()
  await page.locator('[data-rowid="res_1"]').getByRole('button', { name: '删除' }).click()

  // Update dbRowId by stable rowId — must hit db row regardless of index shift
  const updRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'updateRow', collection: 'resources', rowId: dbRowId, value: { cpu: 32 } }]
  })
  expect(updRes.isError).toBe(false)
  expect(updRes.payload.appliedSteps[0].result.row.role).toBe('db')
  expect(updRes.payload.appliedSteps[0].result.row.cpu).toBe(32)
})

test('modal picker enforces sessionId, cancel does not apply, and confirm applies', async ({ page }) => {
  await openFormScene(page)

  // Open dialog and capture sessionId
  const open1 = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'pickerOpen', picker: 'owners' }]
  })
  const sid1 = open1.payload.appliedSteps[0].result.sessionId
  await expect(page.getByTestId('owner-dialog')).toBeVisible()

  // Select draft then cancel — main form owners must remain empty
  await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      { op: 'pickerSelect', picker: 'owners', sessionId: sid1, ids: ['u_105'] },
      { op: 'pickerCancel', picker: 'owners', sessionId: sid1 }
    ]
  })
  await expect(page.getByTestId('selected-owners')).toContainText('暂未选择')

  // Reopen dialog -> new sessionId; using stale sid1 must fail!
  const open2 = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'pickerOpen', picker: 'owners' }]
  })
  const sid2 = open2.payload.appliedSteps[0].result.sessionId
  expect(sid2).not.toBe(sid1)

  const staleRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'pickerSelect', picker: 'owners', sessionId: sid1, ids: ['u_103'] }]
  })
  expect(staleRes.isError).toBe(true)
  expect(staleRes.payload.failedStep.message).toContain('sessionId')

  // Valid sessionId confirms and writes to main form
  const confirmRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      { op: 'pickerSelect', picker: 'owners', sessionId: sid2, ids: ['u_103', 'u_107'] },
      { op: 'pickerConfirm', picker: 'owners', sessionId: sid2 }
    ]
  })
  expect(confirmRes.isError).toBe(false)
  await expect(page.getByTestId('selected-owners')).toContainText('王浩然')
  await expect(page.getByTestId('selected-owners')).toContainText('赵若曦')
})

test('submit confirmation gate binds dataRevision and opId prevents duplicate submission', async ({
  page
}) => {
  await openFormScene(page)
  await page.getByRole('button', { name: '一键批量填充生产立项' }).click()
  await expect(page.getByTestId('result')).toContainText('"status": "ok"')

  // First submit returns pending_confirmation
  const sub1 = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    opId: 'op_idem_001',
    steps: [{ op: 'submit' }]
  })
  expect(sub1.payload.status).toBe('pending_confirmation')
  const token = sub1.payload.confirmationToken

  // Confirm with valid token succeeds
  const sub2 = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    opId: 'op_idem_001',
    confirmationToken: token,
    steps: [{ op: 'submit' }]
  })
  expect(sub2.isError).toBe(false)
  expect(sub2.payload.status).toBe('ok')
  await expect(page.getByTestId('submit-history')).toContainText('共 1 次提交')

  // Replaying same opId is idempotent — does NOT create a second submission!
  const sub3 = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    opId: 'op_idem_001',
    steps: [{ op: 'submit' }]
  })
  expect(sub3.isError).toBe(false)
  expect(sub3.payload.appliedSteps[0].idempotentReplay).toBe(true)
  await expect(page.getByTestId('submit-history')).toContainText('共 1 次提交')
})

test('safe undo restores untouched AI fields while skipping user-modified fields', async ({ page }) => {
  await openFormScene(page)
  await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      {
        op: 'patch',
        values: {
          'basic.projectName': 'AI 填写项目',
          'basic.ownerEmail': 'ai@example.com'
        }
      }
    ]
  })

  // User manually edits projectName
  const projectInput = page.locator('input[placeholder*="华东金融风控平台"]')
  await projectInput.fill('用户手动修改名称')

  // Undo last AI batch: ownerEmail should revert, projectName must stay user's value!
  await page.getByRole('button', { name: '撤销上轮 AI 填充' }).click()
  await expect(page.getByTestId('form-status')).toContainText('跳过 1 个已被手动修改的字段')
  expect(await projectInput.inputValue()).toBe('用户手动修改名称')

  const snap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const fieldsMap = Object.fromEntries(snap.payload.fields.map((f) => [f.ref, f]))
  expect(fieldsMap['basic.projectName'].value).toBe('用户手动修改名称')
  expect(fieldsMap['basic.ownerEmail'].value).toBe('')
})

test('adversarial: KeepAlive scene switch blocks inactive scope without background mutation', async ({
  page
}) => {
  await openFormScene(page)

  // Switch back to Grid scene (FormAiScene is now KeepAlive-deactivated)
  await page.getByRole('button', { name: /TinyGrid 表格控制/ }).click()
  await expect(page.getByRole('heading', { name: /表格工具调用/ })).toBeVisible()

  // Attempting to act on inactive cloud-order must return scope_inactive
  const inactiveAct = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.projectName': '后台非法写入' } }]
  })
  expect(inactiveAct.isError).toBe(true)
  expect(inactiveAct.payload.abortedReason).toBe('scope_inactive')

  // Switch back to Form scene -> re-activated, value was NOT mutated, no duplicate tools
  await page.getByRole('button', { name: /TinyForm 表单填充/ }).click()
  const snap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const fieldsMap = Object.fromEntries(snap.payload.fields.map((f) => [f.ref, f]))
  expect(fieldsMap['basic.projectName'].value).toBe('')

  const toolNames = await page.evaluate(async () =>
    (await document.modelContext.getTools()).map((t) => t.name)
  )
  expect(toolNames.filter((n) => n === 'ui_act')).toHaveLength(1)
})

test('adversarial: timeout returns pending and isolates subsequent steps via generation', async ({
  page
}) => {
  await openFormScene(page)

  // Simulate slow settle > timeoutMs
  await page.evaluate(() => {
    window.__AI_DEMO_SETTLE_DELAY_MS__ = 300
  })

  const pendingRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    timeoutMs: 80,
    steps: [
      { op: 'patch', values: { 'basic.projectName': '超时测试项目' } },
      { op: 'patch', values: { 'basic.ownerEmail': 'should-not-run@example.com' } }
    ]
  })
  expect(pendingRes.isError).toBe(true)
  expect(pendingRes.payload.status).toBe('pending')
  expect(pendingRes.payload.skippedSteps).toHaveLength(1)

  // Clear delay and verify second step never wrote
  await page.evaluate(() => {
    window.__AI_DEMO_SETTLE_DELAY_MS__ = 0
  })
  await page.waitForTimeout(350)
  const snap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const fieldsMap = Object.fromEntries(snap.payload.fields.map((f) => [f.ref, f]))
  expect(fieldsMap['basic.ownerEmail'].value).toBe('')
})

test('Layer 1 controlled deterministic comparison runs and displays real metrics', async ({ page }) => {
  await openFormScene(page)
  await page.getByRole('button', { name: '运行 Layer 1 受控对照' }).click()
  await expect(page.getByTestId('comparison-report')).toBeVisible()
  await expect(page.getByTestId('comparison-report')).toContainText('2 次调用')
  await expect(page.getByTestId('comparison-report')).toContainText('22 次调用')
})


test('regression F001/F007/F008/F009/F010/F012/F013: confirmation invalidation, hidden ref validate, picker sessionId, merged undo, strict resource bounds', async ({
  page
}) => {
  await openFormScene(page)

  // F007: Validating a hidden/unknown ref returns immediately with field_not_visible (never hangs!)
  const hiddenVal = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'validate', refs: ['compliance.drLevel'] }]
  })
  expect(hiddenVal.isError).toBe(true)
  expect(hiddenVal.payload.validationErrors[0].code).toBe('field_not_visible')

  // F012: Out-of-range resource row is strictly rejected
  const badRow = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'addRow', collection: 'resources', value: { role: 'api', cpu: 9999, memory: 16, count: 1 } }]
  })
  expect(badRow.isError).toBe(true)
  expect(badRow.payload.failedStep.message).toContain('1~128')

  // F008: pickerCancel with missing or stale sessionId is rejected
  const o1 = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'pickerOpen', picker: 'owners' }]
  })
  const sid1 = o1.payload.appliedSteps[0].result.sessionId
  const badCancel = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'pickerCancel', picker: 'owners' }]
  })
  expect(badCancel.isError).toBe(true)
  expect(badCancel.payload.failedStep.message).toContain('sessionId')
  await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'pickerCancel', picker: 'owners', sessionId: sid1 }]
  })

  // F009 & F010: Repeated write to same field + later step failure still preserves merged undo back to ""
  await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      { op: 'patch', values: { 'basic.projectName': 'A' } },
      { op: 'patch', values: { 'basic.projectName': 'B' } },
      { op: 'addRow', collection: 'nonexistent', value: {} }
    ]
  })
  await page.getByRole('button', { name: '撤销上轮 AI 填充' }).click()
  const snapAfterUndo = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const projField = snapAfterUndo.payload.fields.find((f) => f.ref === 'basic.projectName')
  expect(projField.value).toBe('')

  // F001: Manual add resource invalidates previously issued submit confirmation token
  await page.getByRole('button', { name: '一键批量填充生产立项' }).click()
  await expect(page.getByTestId('result')).toContainText('"status": "ok"')
  const subInit = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    opId: 'op_f001_check',
    steps: [{ op: 'submit' }]
  })
  const staleToken = subInit.payload.confirmationToken
  await page.getByRole('button', { name: '+ 新增资源行' }).click()
  const subWithStale = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    opId: 'op_f001_check',
    confirmationToken: staleToken,
    steps: [{ op: 'submit' }]
  })
  expect(subWithStale.payload.status).toBe('pending_confirmation')

  // F013: Clicking UI submit button twice creates two distinct submit intents
  await page.getByRole('button', { name: '提交申请（确认门禁）' }).click()
  await page.getByRole('button', { name: '确认并执行提交' }).click()
  await expect(page.getByTestId('submit-history')).toContainText('共 1 次提交')
  await page.getByRole('button', { name: '提交申请（确认门禁）' }).click()
  await page.getByRole('button', { name: '确认并执行提交' }).click()
  await expect(page.getByTestId('submit-history')).toContainText('共 2 次提交')
})


test('ui-sdk.dev style step-by-step Send demo shows red-dashed active highlight sequentially and completes cleanly', async ({
  page
}) => {
  await openFormScene(page)

  // F005: Record the exact sequence of [data-ai-active="true"] targets via MutationObserver
  await page.evaluate(() => {
    window.__ACTIVE_HIGHLIGHT_SEQUENCE__ = []
    const record = () => {
      const el = document.querySelector('[data-ai-active="true"]')
      const ref = el?.getAttribute('data-ai-ref')
      if (ref) {
        const list = window.__ACTIVE_HIGHLIGHT_SEQUENCE__
        if (list[list.length - 1] !== ref) list.push(ref)
      }
    }
    const observer = new MutationObserver(record)
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-ai-active']
    })
    window.__HIGHLIGHT_OBSERVER__ = observer
  })

  // 1. Multi-step benchmark task: form fields + resource row + owners bar
  await page.getByRole('button', { name: /多步骤项目设置变更/ }).click()
  await expect(page.getByTestId('prompt-preview')).toContainText('acme/web-prod')
  await page.getByTestId('prompt-send-btn').click()

  await expect(page.getByTestId('active-step-banner')).toBeVisible()
  await expect(page.getByTestId('active-step-banner')).toHaveCount(0, { timeout: 10000 })
  await expect(page.locator('[data-ai-active="true"]')).toHaveCount(0)

  const seq1 = await page.evaluate(() => [...window.__ACTIVE_HIGHLIGHT_SEQUENCE__])
  // Must have observed sequential distinct targets across form fields, resource row, and picker
  expect(seq1.indexOf('basic.projectName')).toBeGreaterThanOrEqual(0)
  expect(seq1.indexOf('delivery.notifyStakeholders')).toBeGreaterThan(seq1.indexOf('basic.projectName'))
  expect(seq1.indexOf('resources:res_1')).toBeGreaterThan(seq1.indexOf('delivery.notifyStakeholders'))
  expect(seq1.indexOf('picker:owners')).toBeGreaterThan(seq1.indexOf('resources:res_1'))

  // Verify final multi-step benchmark state
  const snap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const fieldsMap = Object.fromEntries(snap.payload.fields.map((f) => [f.ref, f]))
  expect(fieldsMap['basic.projectName'].value).toBe('acme/web-prod')
  expect(fieldsMap['delivery.notifyStakeholders'].value).toBe(false)
  expect(snap.payload.collections.resources.rows[0].cpu).toBe(8)
  await expect(page.getByTestId('selected-owners')).toContainText('王浩然')

  // 2. F003: Modal picker task must highlight dialog table & confirm button while open, then main owner bar
  await page.evaluate(() => {
    window.__ACTIVE_HIGHLIGHT_SEQUENCE__ = []
  })
  await page.getByRole('button', { name: /弹窗表格交互选人/ }).click()
  await page.getByTestId('prompt-send-btn').click()
  await expect(page.getByTestId('active-step-banner')).toBeVisible()
  await expect(page.getByTestId('active-step-banner')).toHaveCount(0, { timeout: 10000 })
  await expect(page.getByTestId('selected-owners')).toContainText('赵若曦')

  const seq2 = await page.evaluate(() => {
    window.__HIGHLIGHT_OBSERVER__?.disconnect()
    return [...window.__ACTIVE_HIGHLIGHT_SEQUENCE__]
  })
  expect(seq2).toContain('picker-dialog:owners:table')
  expect(seq2).toContain('picker-dialog:owners:confirm')
  expect(seq2.indexOf('picker-dialog:owners:confirm')).toBeGreaterThan(
    seq2.indexOf('picker-dialog:owners:table')
  )
})

test('dynamic dependencies: multi-level show/hide, option availability, disabledReason, and cascade auto-clearing', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await openFormScene(page)

  // 1. Initial snapshot exposes dependency metadata (dependsOn / affects)
  const initSnap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const initMap = Object.fromEntries(initSnap.payload.fields.map((f) => [f.ref, f]))
  expect(initMap['basic.env'].affects).toContain('compliance.publicAccess')
  expect(initMap['compliance.dataLevel'].dependsOn).toContain('basic.env')

  // 2. Switching to dev disables publicAccess (field_not_writable) and L3/L4 dataLevel (option_disabled)
  const toDevRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.env': 'dev' } }]
  })
  expect(toDevRes.isError).toBe(false)
  const changedPublic = toDevRes.payload.changedFields.find(
    (f) => f.ref === 'compliance.publicAccess'
  )
  expect(changedPublic?.writable).toBe(false)
  expect(changedPublic?.disabledReason).toContain('开发环境')
  const changedDataLevel = toDevRes.payload.changedFields.find(
    (f) => f.ref === 'compliance.dataLevel'
  )
  expect(changedDataLevel?.options.find((o) => o.value === 'L4')?.disabled).toBe(true)

  const writeDisabledField = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'compliance.publicAccess': true } }]
  })
  expect(writeDisabledField.isError).toBe(true)
  expect(writeDisabledField.payload.failedStep.failedFields[0].code).toBe('field_not_writable')
  expect(writeDisabledField.payload.failedStep.failedFields[0].disabledReason).toContain('开发环境')

  const writeDisabledOpt = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'compliance.dataLevel': 'L4' } }]
  })
  expect(writeDisabledOpt.isError).toBe(true)
  expect(writeDisabledOpt.payload.failedStep.failedFields[0].code).toBe('option_disabled')
  expect(writeDisabledOpt.payload.failedStep.failedFields[0].allowedValues).toEqual(['L1', 'L2'])

  // 3. Multi-level show/hide: prod + L4 -> geo-active -> backupRegion (excludes main region) + byok-hsm -> kmsKeyArn + webhook -> webhookUrl
  const multiLevelRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      {
        op: 'patch',
        values: {
          'basic.env': 'prod',
          'basic.region': 'cn-east-1',
          'compliance.dataLevel': 'L4',
          'delivery.notifyChannel': 'webhook'
        }
      },
      {
        op: 'patch',
        values: {
          'compliance.drLevel': 'geo-active',
          'compliance.encryptionMode': 'byok-hsm'
        }
      }
    ]
  })
  expect(multiLevelRes.isError).toBe(false)
  expect(multiLevelRes.payload.appearedFields).toEqual(
    expect.arrayContaining([
      'compliance.drLevel',
      'compliance.backupRegion',
      'compliance.encryptionMode',
      'compliance.kmsKeyArn',
      'compliance.securityReviewTicket',
      'delivery.webhookUrl'
    ])
  )
  const backupSchema = multiLevelRes.payload.appearedFieldSchemas.find(
    (f) => f.ref === 'compliance.backupRegion'
  )
  expect(backupSchema.options.find((o) => o.value === 'cn-east-1')?.disabled).toBe(true)
  expect(backupSchema.options.find((o) => o.value === 'ap-southeast-1')?.disabled).toBe(true)

  // Selecting same backupRegion as main region must fail with option_disabled
  const sameBackupRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'compliance.backupRegion': 'cn-east-1' } }]
  })
  expect(sameBackupRes.isError).toBe(true)
  expect(sameBackupRes.payload.failedStep.failedFields[0].code).toBe('option_disabled')
  expect(sameBackupRes.payload.failedStep.failedFields[0].disabledReason).toContain('主可用区')

  // Valid backupRegion + publicAccess + alb-waf + strict + kmsKeyArn + securityReviewTicket
  const fillDependentsRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      {
        op: 'patch',
        values: {
          'compliance.backupRegion': 'cn-north-1',
          'compliance.kmsKeyArn': 'kms:cn-east-1:fin-key-01',
          'compliance.securityReviewTicket': 'SEC-202601',
          'compliance.publicAccess': true
        }
      },
      {
        op: 'patch',
        values: {
          'compliance.accessMode': 'alb-waf'
        }
      },
      {
        op: 'patch',
        values: {
          'compliance.wafPolicy': 'strict'
        }
      }
    ]
  })
  expect(fillDependentsRes.isError).toBe(false)

  // 4. Changing main region to match backupRegion triggers cascade auto-clear on backupRegion
  const regionConflictRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.region': 'cn-north-1' } }]
  })
  expect(regionConflictRes.isError).toBe(false)
  expect(
    regionConflictRes.payload.cascadeChanges.some(
      (c) => c.ref === 'compliance.backupRegion' && c.from === 'cn-north-1' && c.to === ''
    )
  ).toBe(true)
  await expect(page.getByTestId('cascade-banner')).toBeVisible()

  // 5. Switching to overseas ap-southeast-1 reveals crossBorderFiling and auto-clears geo-active drLevel
  const overseasRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.region': 'ap-southeast-1' } }]
  })
  expect(overseasRes.isError).toBe(false)
  expect(overseasRes.payload.appearedFields).toContain('compliance.crossBorderFiling')
  expect(
    overseasRes.payload.cascadeChanges.some(
      (c) => c.ref === 'compliance.drLevel' && c.from === 'geo-active' && c.to === ''
    )
  ).toBe(true)

  // 6. Switching env back to dev cascades: disables/resets publicAccess, clears L4 dataLevel & hides downstream fields
  const devCascadeRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.env': 'dev' } }]
  })
  expect(devCascadeRes.isError).toBe(false)
  expect(
    devCascadeRes.payload.cascadeChanges.some(
      (c) => c.ref === 'compliance.publicAccess' && c.from === true && c.to === false
    )
  ).toBe(true)
  expect(
    devCascadeRes.payload.cascadeChanges.some(
      (c) => c.ref === 'compliance.dataLevel' && c.from === 'L4' && c.to === ''
    )
  ).toBe(true)
  expect(devCascadeRes.payload.disappearedFields).toEqual(
    expect.arrayContaining(['compliance.accessMode', 'compliance.wafPolicy', 'compliance.encryptionMode'])
  )

  // 7. Quick action button '联动约束测试' surfaces option_disabled cleanly in UI
  await page.getByRole('button', { name: '重置表单' }).click()
  await page.getByRole('button', { name: '联动约束测试' }).click()
  await expect(page.locator('.mcp-panel').getByRole('alert')).toContainText('单可用区')
  await expect(page.getByTestId('result')).toContainText('"code": "option_disabled"')

  // 8. Preset prompt '多级联动（双活+BYOK）' executes end-to-end and passes validation
  await page.getByRole('button', { name: '重置表单' }).click()
  await page.locator('.demo-speed-toggle input[type="checkbox"]').uncheck()
  await page.getByRole('button', { name: /多级联动（双活\+BYOK）/ }).click()
  await page.getByTestId('prompt-send-btn').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByTestId('result')).toContainText('"status": "ok"')
  const finalSnap = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const finalMap = Object.fromEntries(finalSnap.payload.fields.map((f) => [f.ref, f]))
  expect(finalMap['compliance.backupRegion'].value).toBe('cn-north-1')
  expect(finalMap['compliance.kmsKeyArn'].value).toBe('kms:cn-east-1:clearing-hsm-01')
  expect(finalMap['delivery.webhookUrl'].value).toBe('https://hooks.example.com/ops/cloud-order')
  expect(errors).toEqual([])
})

test('regression R1 F001 & F002: cascade clears are fully undoable (with user-edit protection) and early-return ui_act responses carry full delta', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await openFormScene(page)

  // Seed prod + L4 + BYOK + publicAccess + ALB+WAF + strict
  const seedRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      {
        op: 'patch',
        values: {
          'basic.projectName': '级联撤销验证项目',
          'basic.env': 'prod',
          'basic.region': 'cn-east-1',
          'basic.departmentId': 'dept_cn_east_1_01',
          'basic.launchDate': '2026-12-20',
          'basic.ownerEmail': 'undo-cascade@example.com',
          'compliance.dataLevel': 'L4',
          'compliance.publicAccess': true
        }
      },
      {
        op: 'patch',
        values: {
          'compliance.drLevel': 'multi-az',
          'compliance.sla': '99.99',
          'compliance.approver': 'ap_lin',
          'compliance.encryptionMode': 'byok-hsm',
          'compliance.securityReviewTicket': 'SEC-202688',
          'compliance.accessMode': 'alb-waf',
          'compliance.bandwidthMbps': 150,
          'compliance.cidrWhitelist': '10.30.0.0/16'
        }
      },
      {
        op: 'patch',
        values: {
          'compliance.kmsKeyArn': 'kms:cn-east-1:undo-hsm-01',
          'compliance.wafPolicy': 'strict'
        }
      }
    ]
  })
  expect(seedRes.isError).toBe(false)

  // F002 case 1: patch(env=dev) followed by submit -> pending_confirmation MUST still carry cascadeChanges, changedFields, disappearedFields, schemaRevision
  const pendingWithCascade = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    opId: 'op_r1_f002_pending',
    steps: [
      { op: 'patch', values: { 'basic.env': 'dev' } },
      { op: 'submit' }
    ]
  })
  expect(pendingWithCascade.isError).toBe(false)
  expect(pendingWithCascade.payload.status).toBe('pending_confirmation')
  expect(pendingWithCascade.payload.schemaRevision).toBeGreaterThan(0)
  expect(pendingWithCascade.payload.disappearedFields).toEqual(
    expect.arrayContaining([
      'compliance.drLevel',
      'compliance.encryptionMode',
      'compliance.kmsKeyArn',
      'compliance.securityReviewTicket',
      'compliance.accessMode',
      'compliance.wafPolicy'
    ])
  )
  expect(
    pendingWithCascade.payload.changedFields.some(
      (f) => f.ref === 'compliance.publicAccess' && f.writable === false
    )
  ).toBe(true)
  expect(
    pendingWithCascade.payload.cascadeChanges.some(
      (c) => c.ref === 'compliance.kmsKeyArn' && c.from === 'kms:cn-east-1:undo-hsm-01' && c.to === ''
    )
  ).toBe(true)

  // F001 case 1: Undo that AI batch -> MUST restore env=prod AND all cascaded/unmounted child fields!
  await page.getByRole('button', { name: '撤销上轮 AI 填充' }).click()
  const snapAfterUndo = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const undoMap = Object.fromEntries(snapAfterUndo.payload.fields.map((f) => [f.ref, f]))
  expect(undoMap['basic.env'].value).toBe('prod')
  expect(undoMap['compliance.dataLevel'].value).toBe('L4')
  expect(undoMap['compliance.drLevel'].value).toBe('multi-az')
  expect(undoMap['compliance.sla'].value).toBe('99.99')
  expect(undoMap['compliance.approver'].value).toBe('ap_lin')
  expect(undoMap['compliance.encryptionMode'].value).toBe('byok-hsm')
  expect(undoMap['compliance.kmsKeyArn'].value).toBe('kms:cn-east-1:undo-hsm-01')
  expect(undoMap['compliance.securityReviewTicket'].value).toBe('SEC-202688')
  expect(undoMap['compliance.publicAccess'].value).toBe(true)
  expect(undoMap['compliance.accessMode'].value).toBe('alb-waf')
  expect(undoMap['compliance.wafPolicy'].value).toBe('strict')
  expect(undoMap['compliance.cidrWhitelist'].value).toBe('10.30.0.0/16')

  // F002 case 2: patch(env=dev) followed by invalid pickerApply -> picker_op_failed MUST carry full dynamic delta
  const pickerFailWithCascade = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      { op: 'patch', values: { 'basic.env': 'dev' } },
      { op: 'pickerApply', picker: 'owners', ids: ['invalid_owner_id'] }
    ]
  })
  expect(pickerFailWithCascade.isError).toBe(true)
  expect(pickerFailWithCascade.payload.failedStep.code).toBe('picker_op_failed')
  expect(pickerFailWithCascade.payload.disappearedFields).toContain('compliance.kmsKeyArn')
  expect(
    pickerFailWithCascade.payload.changedFields.some(
      (f) => f.ref === 'compliance.dataLevel' && f.options.find((o) => o.value === 'L4')?.disabled
    )
  ).toBe(true)
  expect(
    pickerFailWithCascade.payload.cascadeChanges.some(
      (c) => c.ref === 'compliance.dataLevel' && c.from === 'L4' && c.to === ''
    )
  ).toBe(true)

  // F001 case 2: User manually switches env from dev -> staging before clicking Undo:
  // Undo must preserve user's staging choice, restore staging-compatible fields (L4/BYOK/publicAccess), and NOT leave ghost prod fields!
  await page.locator('[data-ai-ref="basic.env"]').getByText('预发环境').click()
  await page.getByRole('button', { name: '撤销上轮 AI 填充' }).click()
  await expect(page.getByTestId('form-status')).toContainText('跳过 1 个已被手动修改的字段')

  const snapPartialUndo = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const partialMap = Object.fromEntries(snapPartialUndo.payload.fields.map((f) => [f.ref, f]))
  expect(partialMap['basic.env'].value).toBe('staging')
  expect(partialMap['compliance.dataLevel'].value).toBe('L4')
  expect(partialMap['compliance.encryptionMode'].value).toBe('byok-hsm')
  expect(partialMap['compliance.kmsKeyArn'].value).toBe('kms:cn-east-1:undo-hsm-01')
  expect(partialMap['compliance.drLevel']).toBeUndefined()

  // Switch back to prod -> verify no ghost drLevel leaked from the skipped prod restore
  await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'basic.env': 'prod' } }]
  })
  const snapBackProd = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const backProdMap = Object.fromEntries(snapBackProd.payload.fields.map((f) => [f.ref, f]))
  expect(backProdMap['compliance.drLevel'].value).toBe('')
  expect(errors).toEqual([])
})

test('regression R2 F001: undo never indirectly wipes a user-modified child field via reconcileAfterUndo', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await openFormScene(page)

  // Seed East China region + East China department
  const seed = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      {
        op: 'patch',
        values: {
          'basic.region': 'cn-east-1',
          'basic.departmentId': 'dept_cn_east_1_01'
        }
      }
    ]
  })
  expect(seed.isError).toBe(false)

  // AI changes projectName AND switches region to cn-north-1 (cascading departmentId -> '')
  const aiSwitch = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      {
        op: 'patch',
        values: {
          'basic.projectName': '华北迁移项目',
          'basic.region': 'cn-north-1'
        }
      }
    ]
  })
  expect(aiSwitch.isError).toBe(false)
  expect(
    aiSwitch.payload.cascadeChanges.some(
      (c) => c.ref === 'basic.departmentId' && c.from === 'dept_cn_east_1_01' && c.to === ''
    )
  ).toBe(true)

  // User manually selects a North China department in the real UI
  const deptField = page.locator('[data-ai-ref="basic.departmentId"]')
  await deptField.locator('input').click()
  await page.getByText('金融风控 · 核心研发组（华北一区）').first().click()

  const snapBeforeUndo = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const beforeMap = Object.fromEntries(snapBeforeUndo.payload.fields.map((f) => [f.ref, f]))
  expect(beforeMap['basic.region'].value).toBe('cn-north-1')
  expect(beforeMap['basic.departmentId'].value).toBe('dept_cn_north_1_01')

  // Click Undo: unrelated projectName MUST revert to '', while BOTH user's North China department AND its required region MUST stay intact!
  await page.getByRole('button', { name: '撤销上轮 AI 填充' }).click()
  await expect(page.getByTestId('form-status')).toContainText('跳过 2 个已被手动修改的字段')

  const snapAfterUndo = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const afterMap = Object.fromEntries(snapAfterUndo.payload.fields.map((f) => [f.ref, f]))
  expect(afterMap['basic.projectName'].value).toBe('')
  expect(afterMap['basic.region'].value).toBe('cn-north-1')
  expect(afterMap['basic.departmentId'].value).toBe('dept_cn_north_1_01')
  expect(errors).toEqual([])
})

test('regression R2 F002: throwing validator or submit handler returns structured makeActResponse with delta and revisions', async () => {
  const model = { region: 'cn-east-1', dept: 'dept_east_1' }
  const scope = createAiScope({
    id: 'r2-f002-probe',
    title: 'R2 F002 Probe',
    readModelValue: (ref) => model[ref],
    writeModelValue: (ref, val) => {
      model[ref] = val
    }
  })

  scope.registerField({
    ref: 'region',
    label: '可用区',
    type: 'select',
    getOptions: () => [
      { value: 'cn-east-1', label: '华东' },
      { value: 'cn-north-1', label: '华北' }
    ],
    getValue: () => model.region,
    setValue: (val) => {
      const prevDept = model.dept
      model.region = val
      if (val === 'cn-north-1' && prevDept === 'dept_east_1') {
        model.dept = ''
        scope.recordCascadeChange({
          ref: 'dept',
          from: prevDept,
          to: '',
          reason: '可用区变更清空原部门',
          triggeredBy: 'region'
        })
        scope.bumpSchemaRevision()
      }
    },
    isWritable: () => true
  })

  scope.registerField({
    ref: 'dept',
    label: '部门',
    type: 'select',
    getOptions: () =>
      model.region === 'cn-east-1'
        ? [{ value: 'dept_east_1', label: '华东部门' }]
        : [{ value: 'dept_north_1', label: '华北部门' }],
    getValue: () => model.dept,
    setValue: (val) => {
      model.dept = val
    },
    isWritable: () => true
  })

  let failMode = 'validate'
  scope.bindFormController({
    validate: async () => {
      if (failMode === 'validate') throw new Error('injected_validator_crash')
      return { valid: true, errors: [] }
    }
  })
  scope.registerAction('submit', {
    requiresConfirmation: false,
    handler: async () => {
      throw new Error('injected_submit_crash')
    }
  })

  try {
    // Case 1: patch(region=cn-north-1) succeeds with cascade, then validate throws -> MUST resolve with structured failure + delta + revisions
    const raw1 = await uiAgentBridge.enqueueAct({
      scope: 'r2-f002-probe',
      steps: [
        { op: 'patch', values: { region: 'cn-north-1' } },
        { op: 'validate' },
        { op: 'submit' }
      ]
    })
    expect(raw1.isError).toBe(true)
    const p1 = JSON.parse(raw1.content[0].text)
    expect(p1.status).toBe('failed')
    expect(p1.appliedSteps).toHaveLength(1)
    expect(p1.failedStep).toMatchObject({
      stepIndex: 1,
      op: 'validate',
      code: 'step_execution_error',
      message: 'injected_validator_crash'
    })
    expect(p1.skippedSteps).toEqual([
      { stepIndex: 2, op: 'submit', reason: 'previous_step_failed' }
    ])
    expect(p1.cascadeChanges).toEqual([
      expect.objectContaining({ ref: 'dept', from: 'dept_east_1', to: '' })
    ])
    expect(p1.changedFields.some((f) => f.ref === 'dept')).toBe(true)
    expect(p1.dataRevision).toBeGreaterThan(1)
    expect(p1.schemaRevision).toBeGreaterThan(1)

    // Undo after caught crash must restore both region and cascaded dept
    const undoReport = scope.undoLastBatch()
    expect(undoReport.restored).toEqual(expect.arrayContaining(['region', 'dept']))
    expect(model.region).toBe('cn-east-1')
    expect(model.dept).toBe('dept_east_1')

    // Case 2: patch succeeds with cascade, then submit handler throws -> MUST resolve with structured failure + delta + idempotency failed state
    failMode = 'submit'
    const raw2 = await uiAgentBridge.enqueueAct({
      scope: 'r2-f002-probe',
      opId: 'op_r2_f002_submit_crash',
      steps: [
        { op: 'patch', values: { region: 'cn-north-1' } },
        { op: 'submit' }
      ]
    })
    expect(raw2.isError).toBe(true)
    const p2 = JSON.parse(raw2.content[0].text)
    expect(p2.status).toBe('failed')
    expect(p2.appliedSteps).toHaveLength(1)
    expect(p2.failedStep).toMatchObject({
      stepIndex: 1,
      op: 'submit',
      code: 'step_execution_error',
      message: 'injected_submit_crash'
    })
    expect(p2.cascadeChanges).toEqual([
      expect.objectContaining({ ref: 'dept', from: 'dept_east_1', to: '' })
    ])
    expect(p2.changedFields.some((f) => f.ref === 'dept')).toBe(true)
  } finally {
    uiAgentBridge.scopes.delete('r2-f002-probe')
  }
})

test('regression R3 F001: clearing delivery.notifyChannel preserves empty value, increments dataRevision, and cleanly undoes webhook + webhookUrl', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await openFormScene(page)

  // Set webhook channel + callback URL
  const setup = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [
      { op: 'patch', values: { 'delivery.notifyChannel': 'webhook' } },
      { op: 'patch', values: { 'delivery.webhookUrl': 'https://hooks.example.com/ops/r3' } }
    ]
  })
  expect(setup.isError).toBe(false)
  const revBeforeClear = setup.payload.dataRevision

  // Explicitly clear delivery.notifyChannel -> must succeed (no post_write_mismatch), bump dataRevision, and cascade-clear webhookUrl
  const clearRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'patch', values: { 'delivery.notifyChannel': '' } }]
  })
  expect(clearRes.isError).toBe(false)
  expect(clearRes.payload.status).toBe('ok')
  expect(clearRes.payload.dataRevision).toBeGreaterThan(revBeforeClear)
  expect(clearRes.payload.disappearedFields).toContain('delivery.webhookUrl')
  expect(clearRes.payload.cascadeChanges).toEqual([
    expect.objectContaining({
      ref: 'delivery.webhookUrl',
      from: 'https://hooks.example.com/ops/r3',
      to: ''
    })
  ])

  // Empty notifyChannel is caught by required validation
  const valRes = await callBridgeTool(page, 'ui_act', {
    scope: 'cloud-order',
    steps: [{ op: 'validate', refs: ['delivery.notifyChannel'] }]
  })
  expect(valRes.isError).toBe(true)
  expect(valRes.payload.validationErrors[0].ref).toBe('delivery.notifyChannel')

  // Undo restores BOTH delivery.notifyChannel ('webhook') AND cascaded delivery.webhookUrl
  await page.getByRole('button', { name: '撤销上轮 AI 填充' }).click()
  const snapAfterUndo = await callBridgeTool(page, 'ui_snapshot', { scope: 'cloud-order' })
  const afterMap = Object.fromEntries(snapAfterUndo.payload.fields.map((f) => [f.ref, f]))
  expect(afterMap['delivery.notifyChannel'].value).toBe('webhook')
  expect(afterMap['delivery.webhookUrl'].value).toBe('https://hooks.example.com/ops/r3')
  expect(errors).toEqual([])
})
