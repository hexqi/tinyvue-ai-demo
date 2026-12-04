import { test, expect } from '@playwright/test'

const MODELS_URL = 'https://chat.bytedev.site/api/v1/llm/models'
const COMPLETIONS_URL = 'https://chat.bytedev.site/api/v1/llm/chat/completions'
const STORAGE_KEY = 'tinyvue-ai-demo:chat-conversations:v1'

const MOCK_MODELS_PAYLOAD = {
  models: [
    {
      id: 'deepseek-v4-flash',
      provider: 'routing',
      type: 'chat',
      display_name: 'DeepSeek V4.1-Flash',
      capabilities: {
        streaming: true,
        reasoning: { enable_thinking: true },
        functionCalling: true
      }
    },
    {
      id: 'qwen/qwen3.8-flash',
      provider: 'qwen',
      type: 'chat',
      display_name: 'Qwen3.8-Flash',
      capabilities: {
        streaming: true,
        reasoning: { enable_thinking: true },
        functionCalling: true
      }
    },
    {
      id: 'no-tools-model',
      provider: 'other',
      type: 'chat',
      display_name: 'No Tools Model',
      capabilities: {
        streaming: true,
        functionCalling: false
      }
    }
  ]
}

function sseFrame(dataObj) {
  return `event: message\ndata: ${JSON.stringify(dataObj)}\n\n`
}

function buildSseBody(frames) {
  return `${frames.map(sseFrame).join('')}data: [DONE]\n\n`
}

function chunkText(id, model, text, { reasoning = '', trailingSummary = true } = {}) {
  const frames = [
    {
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }]
    }
  ]
  if (reasoning) {
    frames.push({
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: { reasoning_content: reasoning }, finish_reason: null }]
    })
  }
  const mid = Math.max(1, Math.floor(text.length / 2))
  frames.push(
    {
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: { content: text.slice(0, mid) }, finish_reason: null }]
    },
    {
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: { content: text.slice(mid) }, finish_reason: null }]
    },
    {
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
    }
  )
  if (trailingSummary) {
    frames.push({
      id: `summary-${id}`,
      object: 'chat.completion',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
    })
  }
  return buildSseBody(frames)
}

function chunkToolCalls(
  id,
  model,
  toolCalls,
  { reasoning = '', trailingSummaryFinishReason = 'stop' } = {}
) {
  const frames = [
    {
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }]
    }
  ]
  if (reasoning) {
    frames.push({
      id,
      object: 'chat.completion.chunk',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: { reasoning_content: reasoning }, finish_reason: null }]
    })
  }
  toolCalls.forEach((tc, index) => {
    const argStr = typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments)
    const splitAt = Math.max(1, Math.floor(argStr.length / 2))
    frames.push(
      {
        id,
        object: 'chat.completion.chunk',
        created: 1700000000,
        model,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index,
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.name, arguments: argStr.slice(0, splitAt) }
                }
              ]
            },
            finish_reason: null
          }
        ]
      },
      {
        id,
        object: 'chat.completion.chunk',
        created: 1700000000,
        model,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index,
                  function: { arguments: argStr.slice(splitAt) }
                }
              ]
            },
            finish_reason: null
          }
        ]
      }
    )
  })
  frames.push({
    id,
    object: 'chat.completion.chunk',
    created: 1700000000,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
  })
  // Simulate gateway trailing summary chunk (even with conflicting finish_reason: 'stop')!
  if (trailingSummaryFinishReason) {
    frames.push({
      id: `summary-${id}`,
      object: 'chat.completion',
      created: 1700000000,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: trailingSummaryFinishReason }]
    })
  }
  return buildSseBody(frames)
}

async function mockModels(page, payload = MOCK_MODELS_PAYLOAD, status = 200) {
  const seenHeaders = []
  await page.route(MODELS_URL, async (route) => {
    seenHeaders.push(route.request().headers())
    await route.fulfill({
      status,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(payload)
    })
  })
  return seenHeaders
}

async function sendChatText(page, text) {
  const drawer = page.getByTestId('ai-chat-drawer')
  const editor = drawer.locator('[contenteditable="true"]').first()
  await expect(editor).toBeVisible()
  await editor.click()
  await editor.fill(text)
  await expect(drawer.locator('.tr-sender')).toContainText(`${text.length}/1000`)
  await editor.press('Enter')
}

test('drawer layout, accessibility, layered Escape, nested popovers, and focus restoration at 1440px & 390px', async ({
  page
}, testInfo) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const modelHeaders = await mockModels(page)

  // Desktop 1440px
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  const trigger = page.getByTestId('ai-chat-trigger')
  await expect(trigger).toBeVisible()
  await trigger.click()

  const drawer = page.getByTestId('ai-chat-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer).toHaveAttribute('role', 'complementary')
  await expect(trigger).toBeHidden()
  await expect(page.getByTestId('ai-chat-scene-badge')).toHaveText('表单填充')
  expect(modelHeaders.length).toBeGreaterThanOrEqual(1)
  expect(modelHeaders[0].authorization).toBeUndefined()

  // Desktop independent side-by-side layout: full viewport height (including top nav), non-overlapping, zero outer scrollbar
  const viewportOverflow = await page.evaluate(() => {
    window.scrollTo(0, 200)
    const appEl = document.getElementById('app')
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      appScrollHeight: appEl ? appEl.scrollHeight : 0,
      innerHeight: window.innerHeight,
      windowScrollY: window.scrollY,
      docOverflowY: window.getComputedStyle(document.documentElement).overflowY,
      bodyOverflowY: window.getComputedStyle(document.body).overflowY,
      hasOpenClass: Boolean(document.querySelector('.app-layout.is-chat-open'))
    }
  })
  expect(viewportOverflow.hasOpenClass).toBe(true)
  expect(['hidden', 'clip']).toContain(viewportOverflow.docOverflowY)
  expect(['hidden', 'clip']).toContain(viewportOverflow.bodyOverflowY)
  expect(viewportOverflow.windowScrollY).toBe(0)
  expect(viewportOverflow.scrollWidth).toBeLessThanOrEqual(viewportOverflow.innerWidth + 1)
  expect(viewportOverflow.appScrollHeight).toBeLessThanOrEqual(viewportOverflow.innerHeight + 1)
  const shellBox = await page.locator('.app-shell').boundingBox()
  const headerBox = await page.locator('.app-header').boundingBox()
  const drawerBox = await drawer.boundingBox()
  expect(shellBox.x + shellBox.width).toBeLessThanOrEqual(drawerBox.x + 1)
  expect(headerBox.x + headerBox.width).toBeLessThanOrEqual(drawerBox.x + 1)
  expect(drawerBox.y).toBeLessThanOrEqual(1)
  expect(Math.abs(drawerBox.height - 960)).toBeLessThanOrEqual(2)
  await page.screenshot({ path: testInfo.outputPath('ai-chat-split-1440.png') })

  // Desktop non-modal: left form canvas remains interactive while drawer is open
  const projectInput = page.locator('input[placeholder*="华东金融风控平台"]')
  await projectInput.fill('桌面非模态可编辑')
  expect(await projectInput.inputValue()).toBe('桌面非模态可编辑')

  // Layered Escape #1: open history drawer -> Escape closes history only, drawer stays open
  await page.getByTestId('ai-chat-history-btn').click()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeVisible()

  // Layered Escape #2: open model selector -> verify rendered inside popover host, Escape closes selector only
  const modelTrigger = drawer.locator('.tr-model-selector__trigger').first()
  await expect(modelTrigger).toBeVisible()
  await modelTrigger.click()
  await expect(page.locator('#ai-chat-popover-host')).toContainText('Qwen3.8-Flash')
  // Filtered out functionCalling:false model
  await expect(page.locator('#ai-chat-popover-host')).not.toContainText('No Tools Model')
  await page.keyboard.press('Escape')
  await expect(page.locator('#ai-chat-popover-host')).not.toContainText('Qwen3.8-Flash')
  await expect(drawer).toBeVisible()

  // Layered Escape #3: when TinyDialogBox owner picker is open, Escape closes TinyDialogBox only and NOT AI drawer
  await page.getByRole('button', { name: '选择负责人' }).click()
  await expect(page.getByTestId('owner-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('owner-dialog')).toBeHidden()
  await expect(drawer).toBeVisible()

  // Layered Escape #4: final Escape closes AI drawer and restores focus to trigger
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(trigger).toBeVisible()
  await expect(trigger).toBeFocused()

  // Mobile 390px modal dialog + no overflow + focus trap
  await page.setViewportSize({ width: 390, height: 844 })
  await trigger.click()
  await expect(drawer).toBeVisible()
  await expect(drawer).toHaveAttribute('role', 'dialog')
  await expect(drawer).toHaveAttribute('aria-modal', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true
  )

  // Verify Tab focus stays trapped inside mobile drawer
  await page.keyboard.press('Tab')
  const focusInsideDrawer = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="ai-chat-drawer"]')
    return Boolean(d && d.contains(document.activeElement))
  })
  expect(focusInsideDrawer).toBe(true)

  await page.getByTestId('ai-chat-close').click()
  await expect(drawer).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(errors).toEqual([])
})

test('natural language form fill handles SSE fragmentation, trailing summary frame, model lock, and visual step toggle', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  const requests = []
  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const headers = route.request().headers()
    requests.push({ body, headers })

    const lastMsg = body.messages[body.messages.length - 1]
    if (lastMsg.role === 'user') {
      // Switch model dropdown mid-turn on first request to verify turn model locking!
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls(
          'turn-1',
          body.model,
          [
            {
              id: 'call_act_1',
              name: 'ui_act',
              arguments: {
                scope: 'cloud-order',
                steps: [
                  {
                    op: 'patch',
                    values: {
                      'basic.projectName': 'AI 助手立项项目',
                      'basic.env': 'prod',
                      'basic.ownerEmail': 'ai-ops@example.com'
                    }
                  }
                ]
              }
            }
          ],
          {
            reasoning: '先按用户要求填写项目名称、环境与邮箱。',
            // Explicitly test conflicting trailing summary chunk finish_reason: 'stop'
            trailingSummaryFinishReason: 'stop'
          }
        )
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText(
        'turn-2',
        body.model,
        '已完成填写：项目名称为 **AI 助手立项项目**，部署环境已设为生产环境。',
        { reasoning: '工具调用成功，整理回复。' }
      )
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')
  await page.getByTestId('ai-chat-trigger').click()

  // Observe [data-ai-active="true"] while default visual step demo is ON
  await page.evaluate(() => {
    window.__CHAT_HIGHLIGHTS__ = []
    const obs = new MutationObserver(() => {
      const el = document.querySelector('[data-ai-active="true"]')
      const ref = el?.getAttribute('data-ai-ref')
      if (ref && !window.__CHAT_HIGHLIGHTS__.includes(ref)) {
        window.__CHAT_HIGHLIGHTS__.push(ref)
      }
    })
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-ai-active'] })
    window.__CHAT_OBS__ = obs
  })

  // Select Qwen3.8-Flash before starting turn
  const drawer = page.getByTestId('ai-chat-drawer')
  await drawer.locator('.tr-model-selector__trigger').first().click()
  await page.locator('#ai-chat-popover-host').getByText('Qwen3.8-Flash').click()

  await sendChatText(page, '把项目名填为 AI 助手立项项目，设为生产环境，邮箱填 ai-ops@example.com')

  // Switch model dropdown mid-turn while ui_act visual steps are running -> round 2 must stay locked to Qwen3.8-Flash!
  await expect(page.locator('[data-ai-active="true"]')).toBeVisible()
  await drawer.locator('.tr-model-selector__trigger').first().click()
  await page.locator('#ai-chat-popover-host').getByText('DeepSeek V4.1-Flash').click()

  await expect(drawer).toContainText('已完成填写：项目名称为 AI 助手立项项目')
  const projectInput = page.locator('input[placeholder*="华东金融风控平台"]')
  await expect(projectInput).toHaveValue('AI 助手立项项目')

  // Default visual step demo ON must have highlighted fields
  const highlightsOn = await page.evaluate(() => {
    window.__CHAT_OBS__?.disconnect()
    return [...window.__CHAT_HIGHLIGHTS__]
  })
  expect(highlightsOn).toContain('basic.projectName')

  // Verify request hygiene: no Authorization header, exact scene tools, clean OpenAI message fields, locked model
  expect(requests).toHaveLength(2)
  expect(requests[0].headers.authorization).toBeUndefined()
  expect(requests[0].body.model).toBe('qwen/qwen3.8-flash')
  expect(requests[1].body.model).toBe('qwen/qwen3.8-flash')
  expect(requests[0].body.tools.map((t) => t.function.name).sort()).toEqual([
    'ui_act',
    'ui_query',
    'ui_snapshot'
  ])
  for (const msg of requests[1].body.messages) {
    expect(msg.state).toBeUndefined()
    expect(msg.loading).toBeUndefined()
    expect(msg.renderKey).toBeUndefined()
    expect(msg.streamState).toBeUndefined()
  }
  const assistantToolMsg = requests[1].body.messages.find((m) => m.role === 'assistant')
  expect(assistantToolMsg?.reasoning_content).toContain('先按用户要求填写项目名称')

  // Toggle visual step demo OFF -> next ui_act should NOT inject stepDelayMs (no active highlight)
  await page.getByTestId('ai-chat-visual-step-toggle').uncheck()
  await page.evaluate(() => {
    window.__CHAT_HIGHLIGHTS_OFF__ = []
    const obs = new MutationObserver(() => {
      const el = document.querySelector('[data-ai-active="true"]')
      if (el) window.__CHAT_HIGHLIGHTS_OFF__.push(el.getAttribute('data-ai-ref'))
    })
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-ai-active'] })
    window.__CHAT_OBS_OFF__ = obs
  })

  await sendChatText(page, '再次更新项目名')
  await expect(drawer).toContainText('已完成填写')
  const highlightsOff = await page.evaluate(() => {
    window.__CHAT_OBS_OFF__?.disconnect()
    return [...window.__CHAT_HIGHLIGHTS_OFF__]
  })
  expect(highlightsOff).toEqual([])
  expect(errors).toEqual([])
})

test('grid natural language operation and cross-scene switch aborts/rejects late tool calls', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  let callCount = 0
  let releaseDelayedGridCall = null
  const delayedGridCallPromise = new Promise((resolve) => {
    releaseDelayedGridCall = resolve
  })

  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]
    callCount += 1

    if (callCount === 1 && lastMsg.role === 'user') {
      // Verify ONLY grid tool is exposed on grid scene
      expect(body.tools.map((t) => t.function.name)).toEqual(['demo-grid_grid_component_tools'])
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('grid-1', body.model, [
          {
            id: 'call_grid_insert',
            name: 'demo-grid_grid_component_tools',
            arguments: {
              insertRow: { id: 9, company: 'OpenTiny Cloud', city: '成都', employees: 150 }
            }
          }
        ])
      })
      return
    }

    if (callCount === 2 && lastMsg.role === 'tool') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkText('grid-2', body.model, '已新增公司 OpenTiny Cloud（成都，150 人）。')
      })
      return
    }

    // Second user prompt on Grid: delay response until scene switches to Form
    if (callCount === 3 && lastMsg.role === 'user') {
      await delayedGridCallPromise
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('grid-late', body.model, [
          {
            id: 'call_grid_late_insert',
            name: 'demo-grid_grid_component_tools',
            arguments: {
              insertRow: { id: 99, company: '不该被写入的幽灵公司', city: '拉萨', employees: 1 }
            }
          }
        ])
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('grid-fallback', body.model, '完成。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
  await expect(page.getByRole('heading', { name: '表格工具调用' })).toBeVisible()
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  await page.getByTestId('ai-chat-trigger').click()
  await expect(page.getByTestId('ai-chat-scene-badge')).toHaveText('表格控制')

  await sendChatText(page, '新增 OpenTiny Cloud 成都 150 人')
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('已新增公司 OpenTiny Cloud')
  await expect(page.getByRole('cell', { name: 'OpenTiny Cloud', exact: true })).toBeVisible()

  // Start second Grid request, switch to Form before response resolves, then release response
  await sendChatText(page, '再新增一家幽灵公司')
  await page.waitForTimeout(120)
  await page.getByRole('button', { name: 'TinyForm 表单填充' }).click()
  await expect(page.getByTestId('ai-chat-scene-badge')).toHaveText('表单填充')
  releaseDelayedGridCall()
  await page.waitForTimeout(250)

  // Switch back to Grid and verify hidden Grid was NOT mutated by late call
  await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
  await expect(page.getByRole('cell', { name: '不该被写入的幽灵公司', exact: true })).toHaveCount(0)
  await expect(page.getByRole('cell', { name: 'OpenTiny Cloud', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('parallel tool_calls in one reply execute strictly serially in order', async ({ page }) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]
    if (lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('serial-1', body.model, [
          {
            id: 'call_serial_first',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [{ op: 'patch', values: { 'basic.projectName': '第一步名称' } }]
            }
          },
          {
            id: 'call_serial_second',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [{ op: 'patch', values: { 'basic.projectName': '第二步最终名称' } }]
            }
          }
        ])
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('serial-2', body.model, '已按顺序完成两次写入。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  // Slow down first settle slightly to catch any race condition if tools ran in parallel
  await page.evaluate(() => {
    window.__AI_DEMO_SETTLE_DELAY_MS__ = 120
  })

  await page.getByTestId('ai-chat-trigger').click()
  await sendChatText(page, '连续修改两次项目名称')
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('已按顺序完成两次写入。')

  const projectInput = page.locator('input[placeholder*="华东金融风控平台"]')
  await expect(projectInput).toHaveValue('第二步最终名称')

  await page.evaluate(() => {
    window.__AI_DEMO_SETTLE_DELAY_MS__ = 0
  })
  expect(errors).toEqual([])
})

test('code-level confirmation gate: blocks forged token, executes only single pending step without duplicate addRow, and invalidates on data change', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  let turn = 0
  let toolMsgSentToLlm = ''

  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]
    turn += 1

    // Turn 1: model tries to forge a confirmationToken -> must be rejected by code layer
    if (turn === 1 && lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('forge-1', body.model, [
          {
            id: 'call_forged',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              confirmationToken: 'forged_token_123',
              steps: [{ op: 'submit' }]
            }
          }
        ])
      })
      return
    }

    // Turn 2: verify rejection code in tool result, then issue mixed batch [patch, addRow, submit]
    if (turn === 2 && lastMsg.role === 'tool') {
      expect(lastMsg.content).toContain('confirmation_token_forbidden')
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('mixed-1', body.model, [
          {
            id: 'call_mixed_batch',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [
                {
                  op: 'patch',
                  values: {
                    'basic.projectName': '门禁验证项目',
                    'basic.env': 'staging',
                    'basic.region': 'cn-east-1',
                    'basic.departmentId': 'dept_cn_east_1_01',
                    'basic.launchDate': '2026-12-30',
                    'basic.ownerEmail': 'gate@example.com',
                    'compliance.dataLevel': 'L2'
                  }
                },
                {
                  op: 'addRow',
                  collection: 'resources',
                  value: { role: 'db', cpu: 16, memory: 64, count: 1 }
                },
                { op: 'submit' }
              ]
            }
          }
        ])
      })
      return
    }

    // Turn 3: verify confirmationToken was stripped before returning tool result to LLM
    if (turn === 3 && lastMsg.role === 'tool') {
      toolMsgSentToLlm = lastMsg.content
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkText('mixed-done', body.model, '表单与资源行已填好，请点击下方「确认并执行」完成提交。')
      })
      return
    }

    // Second submit prompt for data-change invalidation check
    if (lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('submit-again', body.model, [
          {
            id: 'call_submit_again',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [{ op: 'submit' }]
            }
          }
        ])
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('submit-again-reply', body.model, '请确认第二次提交。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')
  await page.getByTestId('ai-chat-trigger').click()

  await sendChatText(page, '填写立项并新增数据库行后提交')
  await expect(page.getByTestId('ai-chat-confirm-card')).toBeVisible()
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('确认并执行')

  // Token must NEVER leak to LLM
  expect(toolMsgSentToLlm).not.toContain('confirmationToken')
  expect(toolMsgSentToLlm).toContain('requiresUserClickInUi')

  // Before clicking confirm: 1 initial row + 1 added row = 2 rows, 0 submissions
  await expect(page.locator('[data-testid="resources-table"] tbody tr')).toHaveCount(2)
  await expect(page.getByTestId('submit-history')).toHaveCount(0)

  // Click confirm -> executes ONLY submit step, NO duplicate addRow, 1 submission total!
  await page.getByTestId('ai-chat-confirm-btn').click()
  await expect(page.getByTestId('ai-chat-confirm-card')).toHaveCount(0)
  await expect(page.getByTestId('ai-chat-confirm-notice')).toContainText('已确认并完成提交')
  await expect(page.locator('[data-testid="resources-table"] tbody tr')).toHaveCount(2)
  await expect(page.getByTestId('submit-history')).toContainText('共 1 次提交')

  // Trigger another pending_confirmation, then manually edit form before confirming -> must invalidate!
  await sendChatText(page, '再次提交申请')
  await expect(page.getByTestId('ai-chat-confirm-card')).toBeVisible()

  await page.getByRole('button', { name: '+ 新增资源行' }).click()
  await expect(page.locator('[data-testid="resources-table"] tbody tr')).toHaveCount(3)

  await page.getByTestId('ai-chat-confirm-btn').click()
  await expect(page.getByTestId('ai-chat-confirm-notice')).toContainText('原确认已失效')
  await expect(page.getByTestId('submit-history')).toContainText('共 1 次提交')
  expect(errors).toEqual([])
})

test('history restore does not replay tools, API error recovers cleanly, and WebMCP tool count stays stable', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  let completionCount = 0
  await page.route(COMPLETIONS_URL, async (route) => {
    completionCount += 1
    const body = route.request().postDataJSON()
    if (completionCount === 1) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: { message: 'upstream_temp_error' } })
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('ok-reply', body.model, '恢复成功：这是一条正常保存的历史回复。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  const initialTools = await page.evaluate(async () =>
    (await document.modelContext.getTools()).map((t) => t.name)
  )

  await page.getByTestId('ai-chat-trigger').click()
  // First call fails with HTTP 500
  await sendChatText(page, '触发一次错误')
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('500')

  // Subsequent call recovers cleanly
  await sendChatText(page, '请回复正常消息')
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('恢复成功：这是一条正常保存的历史回复。')

  // Verify persisted under project-specific localStorage key
  await expect
    .poll(async () => page.evaluate((key) => window.localStorage.getItem(key) || '', STORAGE_KEY))
    .toContain('恢复成功')

  // Reload page: history restores for display only, no extra completion calls or confirmation cards
  const countBeforeReload = completionCount
  await page.reload()
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')
  await page.getByTestId('ai-chat-trigger').click()
  await page.getByTestId('ai-chat-history-btn').click()
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('触发一次错误')
  expect(completionCount).toBe(countBeforeReload)
  await expect(page.getByTestId('ai-chat-confirm-card')).toHaveCount(0)

  // WebMCP registered tools remain identical (no duplicates or extra registrations)
  const toolsAfterChat = await page.evaluate(async () =>
    (await document.modelContext.getTools()).map((t) => t.name)
  )
  expect(toolsAfterChat).toEqual(initialTools)
  expect(errors).toEqual([])
})

test('regression F001: aborting via new conversation or conversation switch halts in-flight ui_act and blocks stale confirmation', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  let reqCount = 0
  await page.route(COMPLETIONS_URL, async (route) => {
    reqCount += 1
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]

    if (reqCount === 1 && lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkText('conv-a-reply', body.model, '会话 A 已就绪。')
      })
      return
    }

    if (lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls(`slow-act-${reqCount}`, body.model, [
          {
            id: `call_slow_${reqCount}`,
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 600,
              steps: [
                {
                  op: 'patch',
                  values: {
                    'basic.projectName': '应被中断项目',
                    'basic.ownerEmail': 'must-not-fill@example.com',
                    'delivery.notes': '不应该被写入的备注'
                  }
                },
                { op: 'submit' }
              ]
            }
          }
        ])
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText(`slow-done-${reqCount}`, body.model, '已处理。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')
  await page.getByTestId('ai-chat-trigger').click()

  // Seed Conversation A first
  await sendChatText(page, '初始化会话A')
  await expect(page.getByTestId('ai-chat-drawer')).toContainText('会话 A 已就绪。')

  // Create new conversation (Conversation B) and trigger slow multi-step ui_act + submit
  await page.getByTestId('ai-chat-new-btn').click()
  await sendChatText(page, '逐步填写并提交')

  // Wait until first field highlight starts, then click New Conversation (clears activeConversationId -> null + aborts!)
  await expect(page.locator('[data-ai-active="true"]')).toBeVisible()
  await page.getByTestId('ai-chat-new-btn').click()

  // Wait past original stepDelayMs window to prove remaining fields & confirmation never land
  await page.waitForTimeout(900)
  await expect(page.locator('[data-ai-active="true"]')).toHaveCount(0)
  await expect(page.getByTestId('ai-chat-confirm-card')).toHaveCount(0)
  await expect(page.locator('input[placeholder="name@example.com"]')).toHaveValue('')
  await expect(page.locator('textarea[placeholder*="补充架构"], input[placeholder*="补充架构"]')).toHaveValue('')
  await expect(page.getByTestId('submit-history')).toHaveCount(0)

  // Repeat mid-flight interruption by switching back to Conversation A via history drawer
  await page.getByRole('button', { name: '重置表单' }).click()
  await sendChatText(page, '再次逐步填写并提交')
  await expect(page.locator('[data-ai-active="true"]')).toBeVisible()
  await page.getByTestId('ai-chat-history-btn').click()
  await page.getByTestId('ai-chat-drawer').getByText('初始化会话A').first().click()

  await page.waitForTimeout(900)
  await expect(page.locator('[data-ai-active="true"]')).toHaveCount(0)
  await expect(page.getByTestId('ai-chat-confirm-card')).toHaveCount(0)
  await expect(page.locator('input[placeholder="name@example.com"]')).toHaveValue('')
  expect(errors).toEqual([])
})

test('regression F002: scene switch during async getTools() window blocks executeTool on hidden TinyGrid', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]
    if (lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('f002-grid', body.model, [
          {
            id: 'call_f002_insert',
            name: 'demo-grid_grid_component_tools',
            arguments: {
              insertRow: { id: 77, company: '竞态非法行', city: '海口', employees: 5 }
            }
          }
        ])
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('f002-done', body.model, '结束。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  // Pause the 2nd getTools() call (which happens inside callTool right before executeTool!)
  await page.evaluate(() => {
    const origGetTools = document.modelContext.getTools.bind(document.modelContext)
    const origExecuteTool = document.modelContext.executeTool.bind(document.modelContext)
    let callIdx = 0
    window.__F002_EXEC_COUNT__ = 0
    window.__F002_PAUSED__ = false
    window.__F002_RELEASE__ = null
    document.modelContext.executeTool = async (...args) => {
      window.__F002_EXEC_COUNT__ += 1
      return origExecuteTool(...args)
    }
    document.modelContext.getTools = async (...args) => {
      callIdx += 1
      const res = await origGetTools(...args)
      // callIdx 1 is toolPlugin.getTools(); callIdx 2 is callTool()'s getAllowedRawTools()
      if (callIdx === 2) {
        window.__F002_PAUSED__ = true
        await new Promise((resolve) => {
          window.__F002_RELEASE__ = resolve
        })
      }
      return res
    }
  })

  await page.getByTestId('ai-chat-trigger').click()
  await sendChatText(page, '新增竞态测试行')

  // Wait until callTool is paused right inside getTools() before executeTool
  await page.waitForFunction(() => window.__F002_PAUSED__ === true, null, { timeout: 5000 })

  // Switch scene to Form while callTool is awaiting getTools(), then release getTools()
  await page.getByRole('button', { name: 'TinyForm 表单填充' }).click()
  await page.evaluate(() => window.__F002_RELEASE__?.())
  await page.waitForTimeout(250)

  // executeTool must NEVER have been invoked and Grid must remain untouched!
  expect(await page.evaluate(() => window.__F002_EXEC_COUNT__)).toBe(0)
  await page.getByRole('button', { name: 'TinyGrid 表格控制' }).click()
  await expect(page.getByRole('cell', { name: '竞态非法行', exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('regression F003: mobile modal picker pauses AI drawer Tab focus trap and restores drawer focus cycling after close', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]
    if (lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('f003-picker', body.model, [
          {
            id: 'call_f003_open_picker',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [{ op: 'pickerOpen', picker: 'owners' }]
            }
          }
        ])
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('f003-done', body.model, '已为您打开项目负责人选择弹窗。')
    })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  await page.getByTestId('ai-chat-trigger').click()
  const drawer = page.getByTestId('ai-chat-drawer')
  await expect(drawer).toHaveAttribute('role', 'dialog')

  // AI opens TinyDialogBox owner picker above the mobile AI drawer
  await sendChatText(page, '打开选择负责人弹窗')
  const ownerDialog = page.getByTestId('owner-dialog')
  await expect(ownerDialog).toBeVisible()

  // Focus search input inside owner dialog and press Tab + Shift+Tab -> must NOT jump into AI drawer behind modal!
  const searchInput = ownerDialog.getByLabel('搜索负责人')
  await searchInput.focus()
  await expect(searchInput).toBeFocused()

  await page.keyboard.press('Tab')
  const inDrawerAfterTab = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="ai-chat-drawer"]')
    return Boolean(d && d.contains(document.activeElement))
  })
  expect(inDrawerAfterTab).toBe(false)

  await page.keyboard.press('Shift+Tab')
  const inDrawerAfterShiftTab = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="ai-chat-drawer"]')
    return Boolean(d && d.contains(document.activeElement))
  })
  expect(inDrawerAfterShiftTab).toBe(false)

  // Close owner dialog -> AI drawer remains open and mobile Tab focus trap works again inside drawer
  await page.keyboard.press('Escape')
  await expect(ownerDialog).toBeHidden()
  await expect(drawer).toBeVisible()

  await page.keyboard.press('Tab')
  const inDrawerAfterModalClose = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="ai-chat-drawer"]')
    return Boolean(d && d.contains(document.activeElement))
  })
  expect(inDrawerAfterModalClose).toBe(true)
  expect(errors).toEqual([])
})

test('regression F001-queued & F004: queued chat ui_act and queued/in-flight confirmation submit are aborted cleanly on session reset', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await mockModels(page)

  let turn = 0
  await page.route(COMPLETIONS_URL, async (route) => {
    const body = route.request().postDataJSON()
    const lastMsg = body.messages[body.messages.length - 1]
    turn += 1

    // Case 1 (F001-queued): chat patch enters UiAgentBridge queue behind a slow manual op
    if (turn === 1 && lastMsg.role === 'user') {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('f001-queued', body.model, [
          {
            id: 'call_f001_queued',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [{ op: 'patch', values: { 'basic.projectName': 'STALE_QUEUED_WRITE' } }]
            }
          }
        ])
      })
      return
    }

    // Case 2 (F004): fill valid form and request submit confirmation
    if (lastMsg.role === 'user' && lastMsg.content.includes('触发确认')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunkToolCalls('f004-confirm', body.model, [
          {
            id: 'call_f004_submit',
            name: 'ui_act',
            arguments: {
              scope: 'cloud-order',
              stepDelayMs: 0,
              steps: [
                {
                  op: 'patch',
                  values: {
                    'basic.projectName': '确认取消验证项目',
                    'basic.env': 'staging',
                    'basic.region': 'cn-east-1',
                    'basic.departmentId': 'dept_cn_east_1_01',
                    'basic.launchDate': '2026-12-30',
                    'basic.ownerEmail': 'f004@example.com',
                    'compliance.dataLevel': 'L2'
                  }
                },
                { op: 'submit' }
              ]
            }
          }
        ])
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText(`f004-reply-${turn}`, body.model, '请确认操作。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')
  await page.getByTestId('ai-chat-trigger').click()

  // --- Part 1: F001-queued ---
  // Occupy UiAgentBridge queue with a slow manual patch on delivery.notes (does not touch basic.projectName)
  await page.evaluate(() => {
    window.__MANUAL_ACT_PROMISE__ = document.modelContext.getTools().then((tools) => {
      const actTool = tools.find((t) => t.name === 'ui_act')
      return document.modelContext.executeTool(
        actTool,
        JSON.stringify({
          scope: 'cloud-order',
          stepDelayMs: 700,
          steps: [{ op: 'patch', values: { 'delivery.notes': '手动占队中' } }]
        })
      )
    })
  })

  // Send chat message whose ui_act will wait behind manual patch in enqueueAct
  await sendChatText(page, '排队写入项目名')
  await page.waitForTimeout(200)

  // Abort & clear conversation while chat ui_act is STILL queued
  await page.getByTestId('ai-chat-new-btn').click()

  // Wait for manual op to finish and queue to fully drain
  await page.evaluate(() => window.__MANUAL_ACT_PROMISE__)
  await page.waitForTimeout(250)

  // Queued chat patch MUST have been aborted before start — never wrote STALE_QUEUED_WRITE!
  const projectInput = page.locator('input[placeholder*="华东金融风控平台"]')
  await expect(projectInput).toHaveValue('')

  // --- Part 2: F004 (confirmPendingAction cancellation + ownership) ---
  await sendChatText(page, '请填表并触发确认提交')
  await expect(page.getByTestId('ai-chat-confirm-card')).toBeVisible()

  // Record dataRevision before holding queue, and hold queue via no-op department resolve delay (zero dataRevision change, zero modal)
  const revBeforeHold = await page.evaluate(async () => {
    const snapTool = (await document.modelContext.getTools()).find((t) => t.name === 'ui_snapshot')
    const raw = await document.modelContext.executeTool(snapTool, JSON.stringify({ scope: 'cloud-order' }))
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return JSON.parse(parsed.content[0].text).dataRevision
  })

  await page.evaluate(() => {
    window.__AI_DEMO_RESOLVE_DELAY_MS__ = 650
    window.__MANUAL_HOLD_PROMISE__ = document.modelContext.getTools().then((tools) => {
      const actTool = tools.find((t) => t.name === 'ui_act')
      return document.modelContext.executeTool(
        actTool,
        JSON.stringify({
          scope: 'cloud-order',
          stepDelayMs: 0,
          steps: [{ op: 'patch', values: { 'basic.departmentId': '__nonexistent_hold__' } }]
        })
      )
    })
  })

  // Click confirm button so submit enters queue behind the no-op hold, then immediately reset session
  await page.getByTestId('ai-chat-confirm-btn').click()
  await page.waitForTimeout(150)
  await page.getByTestId('ai-chat-new-btn').click()

  // Wait for manual hold + queue drain
  await page.evaluate(async () => {
    await window.__MANUAL_HOLD_PROMISE__
    window.__AI_DEMO_RESOLVE_DELAY_MS__ = 0
  })
  await page.waitForTimeout(300)

  // Confirm dataRevision stayed unchanged (so only our abortAct prevented submit from executing!)
  const revAfterHold = await page.evaluate(async () => {
    const snapTool = (await document.modelContext.getTools()).find((t) => t.name === 'ui_snapshot')
    const raw = await document.modelContext.executeTool(snapTool, JSON.stringify({ scope: 'cloud-order' }))
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return JSON.parse(parsed.content[0].text).dataRevision
  })
  expect(revAfterHold).toBe(revBeforeHold)

  // Aborted confirmation submit MUST NOT execute submit and MUST NOT write stale success banner to new session!
  await expect(page.getByTestId('submit-history')).toHaveCount(0)
  await expect(page.getByTestId('ai-chat-confirm-notice')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('top bar cleanup, Bearer token caching & header forwarding, transparent FAB, vertical prompts, and prompt click send', async ({
  page
}) => {
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))

  const modelHeaders = await mockModels(page)
  const completionRequests = []
  await page.route(COMPLETIONS_URL, async (route) => {
    completionRequests.push({
      headers: route.request().headers(),
      body: route.request().postDataJSON()
    })
    const body = route.request().postDataJSON()
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: chunkText('prompt-click-reply', body.model, '已收到推荐问题并完成响应。')
    })
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('./')
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')

  // Item 5: top-left brand icon, top-right TinyVue 文档 link, and any page-header token input are absent
  await expect(page.locator('.brand-mark')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'TinyVue 文档' })).toHaveCount(0)
  await expect(page.locator('.app-header input')).toHaveCount(0)
  await expect(page.locator('.brand-title')).toHaveText('TinyVue AI')
  await expect(page.getByRole('link', { name: 'GitHub' })).toBeVisible()

  // Item 4: floating entry button has transparent background
  const trigger = page.getByTestId('ai-chat-trigger')
  await expect(trigger).toBeVisible()
  const fabBg = await trigger.evaluate((el) => window.getComputedStyle(el).backgroundColor)
  expect(fabBg).toBe('rgba(0, 0, 0, 0)')

  // Open drawer -> initial /models request has no Authorization header
  await trigger.click()
  const drawer = page.getByTestId('ai-chat-drawer')
  await expect(drawer).toBeVisible()
  await expect.poll(() => modelHeaders.length).toBeGreaterThanOrEqual(1)
  expect(modelHeaders[modelHeaders.length - 1].authorization).toBeUndefined()

  // Item 1: Bearer token input lives inside the top of the opened AI chat drawer
  const tokenInput = drawer.getByTestId('ai-chat-token-input')
  await expect(tokenInput).toBeVisible()
  const countBeforeToken = modelHeaders.length
  await tokenInput.fill('Bearer sk-demo-token-789')
  const cachedToken = await page.evaluate(() =>
    window.localStorage.getItem('tinyvue-ai-demo:api-token:v1')
  )
  expect(cachedToken).toBe('sk-demo-token-789')

  // Debounced /models refresh carries normalized Authorization: Bearer sk-demo-token-789
  await expect.poll(() => modelHeaders.length).toBeGreaterThan(countBeforeToken)
  expect(modelHeaders[modelHeaders.length - 1].authorization).toBe('Bearer sk-demo-token-789')

  // Item 2: default recommended prompts are vertically stacked with no horizontal overflow
  const promptContainer = drawer.locator('.tr-prompts__list-container').first()
  await expect(promptContainer).toHaveClass(/vertical/)
  const promptMetrics = await promptContainer.evaluate((el) => {
    const items = [...el.children].map((child) => {
      const r = child.getBoundingClientRect()
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width) }
    })
    return {
      hasHorizontalOverflow: el.scrollWidth > el.clientWidth + 1,
      items
    }
  })
  expect(promptMetrics.hasHorizontalOverflow).toBe(false)
  expect(promptMetrics.items.length).toBe(3)
  expect(promptMetrics.items[1].y).toBeGreaterThan(promptMetrics.items[0].y)
  expect(promptMetrics.items[2].y).toBeGreaterThan(promptMetrics.items[1].y)
  expect(Math.abs(promptMetrics.items[1].x - promptMetrics.items[0].x)).toBeLessThanOrEqual(2)

  // Item 3: clicking a recommended prompt item sends it immediately with Authorization header
  await drawer.getByText('新增数据库资源行').click()
  await expect(drawer).toContainText('已收到推荐问题并完成响应。')
  expect(completionRequests).toHaveLength(1)
  expect(completionRequests[0].headers.authorization).toBe('Bearer sk-demo-token-789')
  const sentUserMsg = completionRequests[0].body.messages.find((m) => m.role === 'user')
  expect(sentUserMsg?.content).toContain('新增一行数据库节点')

  // Reload page -> open drawer -> Bearer token persists from localStorage cache and /models carries it immediately
  const countBeforeReload = modelHeaders.length
  await page.reload()
  await expect(page.getByRole('status').first()).toContainText('WebMCP 已就绪')
  await page.getByTestId('ai-chat-trigger').click()
  await expect(drawer.getByTestId('ai-chat-token-input')).toHaveValue('sk-demo-token-789')
  await expect.poll(() => modelHeaders.length).toBeGreaterThan(countBeforeReload)
  expect(modelHeaders[modelHeaders.length - 1].authorization).toBe('Bearer sk-demo-token-789')

  // Clear token inside drawer -> removes cache and refreshes /models without Authorization header
  const countBeforeClear = modelHeaders.length
  await drawer.getByTestId('ai-chat-token-clear').click()
  await expect(drawer.getByTestId('ai-chat-token-input')).toHaveValue('')
  expect(
    await page.evaluate(() => window.localStorage.getItem('tinyvue-ai-demo:api-token:v1'))
  ).toBeNull()

  await expect.poll(() => modelHeaders.length).toBeGreaterThan(countBeforeClear)
  expect(modelHeaders[modelHeaders.length - 1].authorization).toBeUndefined()
  expect(errors).toEqual([])
})
