import { ref } from 'vue'
import { toolPlugin } from '@opentiny/tiny-robot-kit'
import { uiAgentBridge } from '../ai-bridge'
import { TURN_MODEL_FIELD } from './llmClient'

export const SCENE_TOOL_ALLOWLIST = Object.freeze({
  'form-ai-bridge': Object.freeze(['ui_snapshot', 'ui_act', 'ui_query']),
  'grid-webmcp': Object.freeze(['demo-grid_grid_component_tools'])
})

export const SCENE_CHAT_META = Object.freeze({
  'form-ai-bridge': {
    badge: '表单填充',
    welcomeTitle: 'TinyVue 表单 AI 助手',
    welcomeDescription:
      '可用自然语言读取、填写、校验当前云资源立项表单，支持多级联动显隐、动态可选性约束、远程部门搜索与弹窗选人。',
    prompts: [
      {
        label: '填写生产 L4 合规立项',
        description:
          '帮我把当前表单填成华东生产 L4 核心金融立项：项目名「星河风控平台」，负责人邮箱 ops@example.com，开启公网 200M 带宽、白名单 10.20.0.0/16，并按联动约束补齐双活/加密/WAF/安全评审等全部必填项。'
      },
      {
        label: '新增数据库资源行',
        description: '帮我在资源明细里新增一行数据库节点：16核 CPU、64GB 内存、2 个节点。'
      },
      {
        label: '检查表单必填与联动约束',
        description: '读取当前表单状态并执行校验，告诉我当前被禁用的选项/字段以及还缺少哪些必填字段。'
      }
    ]
  },
  'grid-webmcp': {
    badge: '表格控制',
    welcomeTitle: 'TinyVue 表格 AI 助手',
    welcomeDescription: '可用自然语言读取、选中、新增、修改或删除当前公司信息表格中的真实数据。',
    prompts: [
      {
        label: '查看表格数据',
        description: '读取当前公司信息表格的列和全部数据，并总结各公司员工总数。'
      },
      {
        label: '新增一家公司',
        description: '帮我在表格里新增一行公司数据：公司名称「OpenTiny Cloud」，城市「成都」，员工数 150。'
      },
      {
        label: '修改城市并全选',
        description: '把 TinyRobot 所在行的城市改为「上海」，然后全选表格中的所有行。'
      }
    ]
  }
})

export const DEFAULT_CHAT_STEP_DELAY_MS = 180

const TURN_CONTEXT_KEY = '__tinyvue_turn_context'

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeInputSchema(schema) {
  if (isPlainObject(schema)) {
    try {
      return JSON.parse(JSON.stringify(schema))
    } catch {
      return { type: 'object', properties: {} }
    }
  }
  return { type: 'object', properties: {} }
}

/**
 * Converts a raw WebMCP tool object (which may carry window/DOM refs) into a pure
 * JSON-serializable OpenAI function tool definition.
 */
export function toOpenAiTool(rawTool) {
  return {
    type: 'function',
    function: {
      name: String(rawTool.name || ''),
      description: String(rawTool.description || rawTool.title || ''),
      parameters: normalizeInputSchema(rawTool.inputSchema)
    }
  }
}

/**
 * Detects whether the model attempted to pass a confirmationToken at top-level or step-level.
 */
export function hasConfirmationTokenInArgs(args) {
  if (!isPlainObject(args)) return false
  if (args.confirmationToken !== undefined && args.confirmationToken !== null && args.confirmationToken !== '') {
    return true
  }
  if (Array.isArray(args.steps)) {
    return args.steps.some(
      (step) =>
        isPlainObject(step) &&
        step.confirmationToken !== undefined &&
        step.confirmationToken !== null &&
        step.confirmationToken !== ''
    )
  }
  return false
}

/**
 * Strictly extracts the single step that triggered `pending_confirmation` so manual confirmation
 * never replays already-applied steps or guesses an ambiguous step.
 */
export function extractPendingConfirmationStep(execArgs, payload) {
  if (!isPlainObject(execArgs) || !Array.isArray(execArgs.steps)) return null
  const appliedCount = Array.isArray(payload?.appliedSteps) ? payload.appliedSteps.length : 0
  const skippedCount = Array.isArray(payload?.skippedSteps) ? payload.skippedSteps.length : 0
  const expectedIndex = execArgs.steps.length - 1 - skippedCount
  if (
    appliedCount < 0 ||
    expectedIndex < 0 ||
    expectedIndex >= execArgs.steps.length ||
    appliedCount !== expectedIndex
  ) {
    return null
  }

  const candidate = execArgs.steps[expectedIndex]
  if (!isPlainObject(candidate) || typeof candidate.op !== 'string') return null

  const expectedAction = payload?.action
  if (typeof expectedAction !== 'string' || !expectedAction) return null
  if (candidate.op !== expectedAction) return null

  const sanitized = JSON.parse(JSON.stringify(candidate))
  delete sanitized.confirmationToken
  return sanitized
}

function decodeWebMcpResponse(rawResponse) {
  let decoded = rawResponse
  if (typeof rawResponse === 'string') {
    try {
      decoded = JSON.parse(rawResponse)
    } catch {
      return { text: rawResponse, payload: null, isError: false }
    }
  }

  const isError = Boolean(decoded?.isError)
  const contentText = decoded?.content?.[0]?.text
  if (typeof contentText === 'string') {
    try {
      const payload = JSON.parse(contentText)
      return { text: contentText, payload, isError }
    } catch {
      return { text: contentText, payload: null, isError }
    }
  }

  return {
    text: typeof decoded === 'string' ? decoded : JSON.stringify(decoded),
    payload: isPlainObject(decoded) ? decoded : null,
    isError
  }
}

export function buildSystemPrompt(sceneId) {
  if (sceneId === 'grid-webmcp') {
    return [
      '你是 TinyVue AI 示例站的页面操作助手，当前活跃场景为「TinyGrid 表格控制」。',
      '请通过工具 `demo-grid_grid_component_tools` 真实操作当前页面表格，并严格遵守以下规则：',
      '1. 读取或修改表格前，先调用 `{ "getTableData": true }`（必要时 `{ "getColumns": true }`）了解最新行数据。',
      '2. 更新行（`updateRow`）或删除行（`removeRow`）必须使用 `getTableData` 返回的实际 `_RID`，严禁使用业务字段 `id` 代替 `_RID`。',
      '3. 新增行（`insertRow`）时，请基于当前最大 `id` 递增生成新的数值 `id`，并补全 `company`、`city`、`employees` 字段。',
      '4. 工具返回后请用简洁中文如实汇报已执行的结果；若工具报错，请说明原因不要编造成功结果。',
      '5. 当前仅能操作表格场景，不能切换页面场景。'
    ].join('\n')
  }

  return [
    '你是 TinyVue AI 示例站的页面操作助手，当前活跃场景为「TinyForm 复杂表单填充（scope: cloud-order）」。',
    '请通过 `ui_snapshot`、`ui_query`、`ui_act` 三个 WebMCP 工具真实操作当前页面表单，并严格遵守以下规则：',
    '1. 修改前优先调用 `ui_snapshot` 查看当前可见字段、值、可写性与禁用原因（`writable`/`disabledReason`）、依赖关系（`dependsOn`/`affects`）、枚举选项（含 `disabled`/`disabledReason`）、资源明细（`rowId`）及校验错误。',
    '2. 枚举/单选/下拉字段必须严格使用未被禁用的选项 `value`（如 `prod`、`cn-east-1`、`multi-az`），严禁传入显示文案 `label` 或当前 `disabled: true` 的选项。',
    '3. 大列表远程字段（如 `basic.departmentId`）或弹窗选人（`owners`）必须先调用 `ui_query`（`query: "options"` 或 `query: "pickerSearch"`）检索真实 `value`/`id`，再在 `ui_act` 中写入。',
    '4. 本表单包含多级条件显隐与联动禁用约束（例如：`basic.env = "dev"` 会禁用 `compliance.publicAccess` 与 `L3/L4`；`basic.env = "prod"` 展开容灾/SLA/审批人，选 `geo-active` 后二级展开 `compliance.backupRegion` 且禁用当前主可用区；`compliance.dataLevel = "L3/L4"` 展开加密方案并禁用公网 `eip`，`L4` 额外禁用 `single-az`/`99.9`/`ap_chen`/`platform-kms`/`standard` 并展开 `securityReviewTicket`；`encryptionMode = "byok-hsm"` 二级展开 `kmsKeyArn`；`accessMode = "alb-waf"` 二级展开 `wafPolicy`；海外区 `ap-southeast-1` 展开 `crossBorderFiling` 并禁用 `geo-active`）。请按依赖顺序在连续 `steps` 中先写前置字段再写新展开字段，并依据 `ui_act` 返回的 `appearedFieldSchemas`、`changedFields` 与 `cascadeChanges` 补齐后续字段或调整冲突项。',
    '5. 若 `ui_act` 返回 `field_not_writable` 或 `option_disabled`，请根据 `disabledReason` 与 `allowedValues` 调整前置字段或改选合法选项，不要重复提交被禁用的值；若返回部分成功（`appliedSteps`）后某步失败，不要重复执行已成功的 `addRow` 等写入步骤。',
    '6. 严禁自行构造或传入任何 `confirmationToken`。若提交（`submit`）返回 `pending_confirmation`，请向用户总结表单内容，提示用户在对话框下方的确认卡片中点击「确认并执行」或「取消」。',
    '7. 用简洁中文如实汇报真实执行结果（包含联动清空或约束调整情况），不编造未执行的修改；当前仅能操作表单场景。'
  ].join('\n')
}

// Module-level shared serial queue guarantees cross-conversation single-writer execution order.
let globalToolQueueTail = Promise.resolve()

function enqueueGlobalSerial(task) {
  const resultPromise = globalToolQueueTail.then(task, task)
  globalToolQueueTail = resultPromise.catch(() => {})
  return resultPromise
}

/**
 * Creates a scene-isolated, serial-queued WebMCP bridge with code-level human confirmation gating.
 */
export function createWebMcpChatBridge({
  activeSceneId,
  sceneGeneration,
  visualStepDemo,
  getActiveConversationId
}) {
  const pendingConfirmation = ref(null)
  const confirmationState = ref('idle') // 'idle' | 'running' | 'success' | 'error'
  const confirmationNotice = ref('')
  let nextConfirmId = 1
  let nextChatActSeq = 1
  let activeConfirmRun = null

  function abortActiveConfirmationRun() {
    if (!activeConfirmRun) return
    const run = activeConfirmRun
    activeConfirmRun = null
    run.controller.abort()
    if (run.opId) {
      uiAgentBridge.abortAct(run.opId)
    }
  }

  function clearPendingConfirmation({ clearNotice = false } = {}) {
    abortActiveConfirmationRun()
    pendingConfirmation.value = null
    if (clearNotice) {
      confirmationState.value = 'idle'
      confirmationNotice.value = ''
    }
  }

  function validateTurnActive(turnCtx, abortSignal) {
    if (abortSignal?.aborted) {
      return { ok: false, code: 'turn_aborted', message: '当前对话请求已中止，未执行工具调用。' }
    }
    if (!turnCtx) {
      return { ok: false, code: 'missing_turn_context', message: '缺少对话回合上下文，拒绝执行工具。' }
    }
    if (
      activeSceneId.value !== turnCtx.sceneId ||
      sceneGeneration.value !== turnCtx.sceneGeneration
    ) {
      return {
        ok: false,
        code: 'scene_changed',
        message: '页面场景已切换，旧场景回合的工具调用已拒绝执行。'
      }
    }
    const currentConvId = getActiveConversationId?.() ?? null
    const boundConvId = turnCtx.conversationId ?? null
    if (currentConvId !== boundConvId) {
      return {
        ok: false,
        code: 'conversation_changed',
        message: '会话已切换或新建，旧会话的工具调用已拒绝执行。'
      }
    }
    return { ok: true }
  }

  function validatePendingConfirmation(pending) {
    const current = pendingConfirmation.value
    if (!current || current.id !== pending.id) {
      return { ok: false, message: '原确认请求已失效，请重新发起。' }
    }
    const currentConvId = getActiveConversationId?.() ?? null
    const boundConvId = current.conversationId ?? null
    if (
      activeSceneId.value !== current.sceneId ||
      sceneGeneration.value !== current.sceneGeneration ||
      currentConvId !== boundConvId
    ) {
      return { ok: false, message: '场景或会话已切换，原确认已失效，请重新发起。' }
    }
    return { ok: true, current }
  }

  async function getAllowedRawTools(sceneId) {
    if (typeof document === 'undefined' || !document.modelContext) return []
    const allowlist = SCENE_TOOL_ALLOWLIST[sceneId] || []
    if (!allowlist.length) return []
    const allTools = await document.modelContext.getTools()
    const seen = new Set()
    const filtered = []
    for (const tool of allTools) {
      if (!tool?.name || !allowlist.includes(tool.name) || seen.has(tool.name)) continue
      seen.add(tool.name)
      filtered.push(tool)
    }
    return filtered
  }

  function createTurnContextPlugin({ getSelectedModelId }) {
    return {
      name: 'tinyvue-turn-context',
      onTurnStart({ setCustomContext }) {
        setCustomContext({
          [TURN_CONTEXT_KEY]: {
            sceneId: activeSceneId.value,
            sceneGeneration: sceneGeneration.value,
            modelId: getSelectedModelId?.() || null,
            conversationId: getActiveConversationId?.() ?? null
          }
        })
      },
      onBeforeRequest({ customContext, requestBody, abortSignal }) {
        const turnCtx = customContext?.[TURN_CONTEXT_KEY]
        const check = validateTurnActive(turnCtx, abortSignal)
        if (!check.ok) {
          throw new Error(check.message)
        }

        if (turnCtx.modelId) {
          requestBody[TURN_MODEL_FIELD] = turnCtx.modelId
        }

        const systemMessage = {
          role: 'system',
          content: buildSystemPrompt(turnCtx.sceneId)
        }
        const existing = Array.isArray(requestBody.messages) ? requestBody.messages : []
        const withoutOldSystem = existing.filter((msg) => msg?.role !== 'system')
        requestBody.messages = [systemMessage, ...withoutOldSystem]
      }
    }
  }

  function createWebMcpToolPlugin() {
    return toolPlugin({
      name: 'tinyvue-webmcp-tools',
      maxToolRounds: 10,
      autoFillMissingToolMessages: true,
      toolCallCancelledContent: '工具调用已取消。',
      toolCallFailedContent: '工具调用失败。',
      getTools: async ({ customContext, abortSignal }) => {
        const turnCtx = customContext?.[TURN_CONTEXT_KEY]
        const check = validateTurnActive(turnCtx, abortSignal)
        if (!check.ok) return []

        const rawTools = await getAllowedRawTools(turnCtx.sceneId)
        return rawTools.map(toOpenAiTool)
      },
      callTool: async (toolCall, { customContext, abortSignal }) => {
        const turnCtx = customContext?.[TURN_CONTEXT_KEY]
        const toolName = String(toolCall?.function?.name || '')
        const rawArgsStr = toolCall?.function?.arguments

        return enqueueGlobalSerial(async () => {
          const check = validateTurnActive(turnCtx, abortSignal)
          if (!check.ok) {
            return JSON.stringify({
              status: 'rejected',
              code: check.code,
              message: check.message
            })
          }

          const allowlist = SCENE_TOOL_ALLOWLIST[turnCtx.sceneId] || []
          if (!allowlist.includes(toolName)) {
            return JSON.stringify({
              status: 'rejected',
              code: 'tool_not_allowed_in_scene',
              tool: toolName,
              activeScene: turnCtx.sceneId,
              message: `当前场景（${turnCtx.sceneId}）不允许调用工具 ${toolName}`
            })
          }

          let parsedArgs = {}
          if (typeof rawArgsStr === 'string' && rawArgsStr.trim()) {
            try {
              parsedArgs = JSON.parse(rawArgsStr)
            } catch (err) {
              return JSON.stringify({
                status: 'error',
                code: 'invalid_json_arguments',
                message: `工具参数不是合法 JSON：${err.message}`
              })
            }
          } else if (isPlainObject(rawArgsStr)) {
            parsedArgs = rawArgsStr
          }

          if (!isPlainObject(parsedArgs)) {
            return JSON.stringify({
              status: 'error',
              code: 'invalid_arguments_type',
              message: '工具参数必须为 JSON 对象'
            })
          }

          if (toolName === 'ui_act') {
            if (hasConfirmationTokenInArgs(parsedArgs)) {
              return JSON.stringify({
                status: 'rejected',
                code: 'confirmation_token_forbidden',
                message:
                  '高危动作确认凭据仅允许用户通过界面确认按钮提交，模型不得自行传入 confirmationToken。'
              })
            }
            // Any new mutating ui_act invalidates stale in-memory confirmation state.
            clearPendingConfirmation({ clearNotice: false })
          }

          const rawTools = await getAllowedRawTools(turnCtx.sceneId)
          // F002: Re-verify turn validity, scene/generation, allowlist, and cancellation immediately before executeTool.
          const preExecCheck = validateTurnActive(turnCtx, abortSignal)
          if (!preExecCheck.ok) {
            return JSON.stringify({
              status: 'rejected',
              code: preExecCheck.code,
              message: preExecCheck.message
            })
          }
          const latestAllowlist = SCENE_TOOL_ALLOWLIST[turnCtx.sceneId] || []
          if (!latestAllowlist.includes(toolName)) {
            return JSON.stringify({
              status: 'rejected',
              code: 'tool_not_allowed_in_scene',
              tool: toolName,
              activeScene: turnCtx.sceneId,
              message: `当前场景（${turnCtx.sceneId}）不允许调用工具 ${toolName}`
            })
          }

          const rawTool = rawTools.find((item) => item.name === toolName)
          if (!rawTool) {
            return JSON.stringify({
              status: 'error',
              code: 'tool_not_registered',
              message: `WebMCP 工具未就绪或未注册：${toolName}`
            })
          }

          const execArgs = { ...parsedArgs }
          if (toolName === 'ui_act') {
            if (!execArgs.opId || typeof execArgs.opId !== 'string') {
              execArgs.opId = `chat_act_${Date.now()}_${nextChatActSeq++}`
            }
            if (visualStepDemo.value && execArgs.stepDelayMs === undefined) {
              execArgs.stepDelayMs = DEFAULT_CHAT_STEP_DELAY_MS
            }
          }

          // F001: Propagate chat abort signal directly to the active UiAgentBridge execution by opId.
          let onAbort = null
          if (toolName === 'ui_act' && abortSignal) {
            onAbort = () => {
              uiAgentBridge.abortAct(execArgs.opId)
            }
            if (abortSignal.aborted) {
              return JSON.stringify({
                status: 'rejected',
                code: 'turn_aborted',
                message: '当前对话请求已中止，未执行工具调用。'
              })
            }
            abortSignal.addEventListener('abort', onAbort, { once: true })
          }

          let rawResponse
          try {
            rawResponse = await document.modelContext.executeTool(
              rawTool,
              JSON.stringify(execArgs)
            )
          } finally {
            if (onAbort && abortSignal) {
              abortSignal.removeEventListener('abort', onAbort)
            }
          }

          const decoded = decodeWebMcpResponse(rawResponse)

          // F001: Re-validate turn state after execution so an aborted/switched turn never writes stale confirmation UI.
          const postExecCheck = validateTurnActive(turnCtx, abortSignal)
          if (!postExecCheck.ok) {
            const sanitizedAborted = isPlainObject(decoded.payload) ? { ...decoded.payload } : {}
            delete sanitizedAborted.confirmationToken
            return JSON.stringify({
              ...sanitizedAborted,
              status: 'aborted',
              code: postExecCheck.code,
              message: postExecCheck.message
            })
          }

          if (
            toolName === 'ui_act' &&
            decoded.payload?.status === 'pending_confirmation' &&
            decoded.payload?.confirmationToken
          ) {
            const payload = decoded.payload
            const pendingStep = extractPendingConfirmationStep(execArgs, payload)
            const sanitizedPayload = { ...payload }
            delete sanitizedPayload.confirmationToken

            if (pendingStep) {
              pendingConfirmation.value = {
                id: `confirm_${nextConfirmId++}`,
                scope: payload.scope || execArgs.scope || 'cloud-order',
                action: payload.action || pendingStep.op,
                opId: payload.opId || execArgs.opId || `chat_confirm_${Date.now()}`,
                argsHash: payload.argsHash || '',
                dataRevision: payload.dataRevision,
                message:
                  payload.message ||
                  '该操作需要人工二次确认，请核对页面信息后点击确认执行。',
                confirmationToken: payload.confirmationToken,
                pendingStep,
                sceneId: turnCtx.sceneId,
                sceneGeneration: turnCtx.sceneGeneration,
                conversationId: turnCtx.conversationId
              }
              confirmationState.value = 'idle'
              confirmationNotice.value = ''

              return JSON.stringify({
                ...sanitizedPayload,
                requiresUserClickInUi: true,
                instruction:
                  '系统已在对话框下方展示确认卡片，请向用户说明待确认内容并等待用户点击「确认并执行」或「取消」，切勿自行重复提交。'
              })
            }

            // Ambiguous step isolation: never guess; strip token and require explicit re-initiation.
            clearPendingConfirmation({ clearNotice: false })
            return JSON.stringify({
              ...sanitizedPayload,
              status: 'rejected',
              code: 'ambiguous_pending_step',
              requiresUserClickInUi: true,
              message:
                '检测到待确认步骤与原请求不明确匹配，已阻止自动绑定。请单独发起仅包含待确认动作（如仅 submit）的调用后再由用户确认。'
            })
          }

          return decoded.text
        })
      }
    })
  }

  /**
   * Executes ONLY the exact pending confirmation step with the in-memory token held by the UI.
   */
  async function confirmPendingAction() {
    const pending = pendingConfirmation.value
    if (!pending) return { ok: false, message: '当前没有待确认的操作。' }

    abortActiveConfirmationRun()
    const runController = new AbortController()
    const runRecord = {
      confirmId: pending.id,
      opId: pending.opId,
      controller: runController
    }
    activeConfirmRun = runRecord
    confirmationState.value = 'running'
    confirmationNotice.value = ''

    const isRunStillOwned = () =>
      !runController.signal.aborted &&
      activeConfirmRun === runRecord &&
      validatePendingConfirmation(pending).ok

    return enqueueGlobalSerial(async () => {
      try {
        if (!isRunStillOwned()) {
          if (pendingConfirmation.value?.id === pending.id) {
            pendingConfirmation.value = null
          }
          if (!runController.signal.aborted) {
            const check = validatePendingConfirmation(pending)
            confirmationState.value = 'error'
            confirmationNotice.value = check.message || '原确认请求已失效，请重新发起。'
          }
          return { ok: false, aborted: runController.signal.aborted, message: '原确认请求已中止或失效。' }
        }

        const current = pendingConfirmation.value
        const rawTools = await getAllowedRawTools(current.sceneId)
        // F002 & F004: Re-check run cancellation, pending ID, scene, generation, and strict conversation ID immediately before executeTool.
        if (!isRunStillOwned()) {
          if (pendingConfirmation.value?.id === pending.id) {
            pendingConfirmation.value = null
          }
          if (!runController.signal.aborted) {
            const check = validatePendingConfirmation(pending)
            confirmationState.value = 'error'
            confirmationNotice.value = check.message || '原确认请求已失效，请重新发起。'
          }
          return { ok: false, aborted: runController.signal.aborted, message: '原确认请求已中止或失效。' }
        }

        const uiActTool = rawTools.find((item) => item.name === 'ui_act')
        if (!uiActTool) {
          pendingConfirmation.value = null
          confirmationState.value = 'error'
          confirmationNotice.value = '表单工具未就绪，无法完成确认提交。'
          return { ok: false, message: confirmationNotice.value }
        }

        const singleStepArgs = {
          scope: current.scope,
          opId: current.opId,
          confirmationToken: current.confirmationToken,
          steps: [current.pendingStep]
        }

        const onConfirmAbort = () => {
          uiAgentBridge.abortAct(current.opId)
        }
        runController.signal.addEventListener('abort', onConfirmAbort, { once: true })

        let rawResponse
        try {
          if (runController.signal.aborted) {
            return { ok: false, aborted: true, message: '原确认请求已中止。' }
          }
          rawResponse = await document.modelContext.executeTool(
            uiActTool,
            JSON.stringify(singleStepArgs)
          )
        } finally {
          runController.signal.removeEventListener('abort', onConfirmAbort)
        }

        // F004: Verify ownership and cancellation after executeTool returns so stale results never pollute a new/switched session.
        if (!isRunStillOwned()) {
          return { ok: false, aborted: true, message: '原确认请求在执行期间已因会话或场景切换中止。' }
        }

        const decoded = decodeWebMcpResponse(rawResponse)
        const payload = decoded.payload

        if (payload?.status === 'aborted') {
          pendingConfirmation.value = null
          confirmationState.value = 'idle'
          confirmationNotice.value = '确认操作已中止。'
          return { ok: false, aborted: true, message: confirmationNotice.value }
        }

        if (payload?.status === 'pending_confirmation') {
          pendingConfirmation.value = null
          confirmationState.value = 'error'
          confirmationNotice.value = '表单数据已变化，原确认已失效，请核对后重新发起提交。'
          return { ok: false, invalidated: true, message: confirmationNotice.value }
        }

        if (decoded.isError || payload?.status === 'failed' || payload?.status === 'error') {
          pendingConfirmation.value = null
          confirmationState.value = 'error'
          confirmationNotice.value =
            payload?.failedStep?.message ||
            payload?.message ||
            '确认执行未通过，请查看表单校验提示。'
          return { ok: false, message: confirmationNotice.value, payload }
        }

        pendingConfirmation.value = null
        confirmationState.value = 'success'
        confirmationNotice.value = '已确认并完成提交。'
        return { ok: true, message: confirmationNotice.value, payload }
      } catch (err) {
        if (!isRunStillOwned()) {
          return { ok: false, aborted: true, message: '原确认请求已中止。' }
        }
        pendingConfirmation.value = null
        confirmationState.value = 'error'
        confirmationNotice.value = `确认执行失败：${err.message}`
        return { ok: false, message: confirmationNotice.value }
      } finally {
        if (activeConfirmRun === runRecord) {
          activeConfirmRun = null
        }
      }
    })
  }

  function cancelPendingAction() {
    clearPendingConfirmation()
    confirmationState.value = 'idle'
    confirmationNotice.value = '已取消待确认操作。'
  }

  return {
    pendingConfirmation,
    confirmationState,
    confirmationNotice,
    clearPendingConfirmation,
    createTurnContextPlugin,
    createWebMcpToolPlugin,
    confirmPendingAction,
    cancelPendingAction
  }
}
