import { test, expect } from '@playwright/test'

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
  await expect(page.getByTestId('comparison-report')).toContainText('18 次调用')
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
