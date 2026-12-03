<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import TinyButton from '@opentiny/vue-button'
import TinyDialogBox from '@opentiny/vue-dialog-box'
import {
  AiDatePicker,
  AiForm,
  AiFormItem,
  AiInput,
  AiNumeric,
  AiRadioGroup,
  AiSelect,
  AiSwitch,
  BRIDGE_TOOL_NAMES,
  createAiScope,
  defineEntityPicker,
  useAiCollection,
  useAiPicker,
  useChoiceSource
} from '../ai-bridge'
import {
  ALL_DEPARTMENTS,
  ALL_OWNERS,
  APPROVER_OPTIONS,
  DATA_LEVEL_OPTIONS,
  DR_LEVEL_OPTIONS,
  ENV_OPTIONS,
  REGION_OPTIONS,
  ROLE_OPTIONS,
  SLA_OPTIONS,
  calculateMonthlyCost,
  createInitialOrder
} from './formAiData'

const order = reactive(createInitialOrder())
const ready = ref(false)
const busy = ref(false)
const error = ref('')
const statusMessage = ref('')
const tools = shallowRef([])
const request = ref(null)
const result = ref(null)
const activeToolName = ref(BRIDGE_TOOL_NAMES.act)
const copied = ref('')
const submitHistory = ref([])
const pendingConfirmInfo = ref(null)
const comparisonReport = ref(null)
const visualStepDemo = ref(true)
const selectedPromptId = ref('prod-setup')
let copyTimer = null
let nextRowSeq = 2
let nextPickerSessionSeq = 1
let submitIntentSeq = 1
let pendingAsyncCount = 0
const settleWaiters = new Set()

function notifySettledIfIdle() {
  if (pendingAsyncCount === 0) {
    for (const resolve of settleWaiters) resolve()
    settleWaiters.clear()
  }
}

async function waitDelay(ms, signal) {
  if (!ms || ms <= 0) return
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer)
        reject(new DOMException('Aborted', 'AbortError'))
        return
      }
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          reject(new DOMException('Aborted', 'AbortError'))
        },
        { once: true }
      )
    }
  })
}

const rules = computed(() => {
  const base = {
    'basic.projectName': [{ required: true, message: '请输入项目名称', trigger: 'blur' }],
    'basic.env': [{ required: true, message: '请选择部署环境', trigger: 'change' }],
    'basic.region': [{ required: true, message: '请选择可用区', trigger: 'change' }],
    'basic.departmentId': [{ required: true, message: '请选择归属部门', trigger: 'change' }],
    'basic.launchDate': [{ required: true, message: '请选择预计上线日期', trigger: 'change' }],
    'basic.ownerEmail': [
      { required: true, message: '请输入负责人邮箱', trigger: 'blur' },
      {
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        message: '邮箱格式不正确',
        trigger: 'blur'
      }
    ],
    'compliance.dataLevel': [{ required: true, message: '请选择数据分级', trigger: 'change' }]
  }
  if (order.basic.env === 'prod') {
    base['compliance.drLevel'] = [{ required: true, message: '生产环境必须选择容灾等级', trigger: 'change' }]
    base['compliance.sla'] = [{ required: true, message: '生产环境必须指定 SLA 目标', trigger: 'change' }]
    base['compliance.approver'] = [{ required: true, message: '生产环境必须指定变更审批人', trigger: 'change' }]
  }
  if (order.compliance.publicAccess) {
    base['compliance.bandwidthMbps'] = [
      {
        required: true,
        type: 'number',
        min: 1,
        max: 1000,
        message: '公网带宽需在 1~1000 Mbps 之间',
        trigger: 'change'
      }
    ]
    base['compliance.cidrWhitelist'] = [
      { required: true, message: '开启公网访问必须填写 CIDR 白名单', trigger: 'blur' },
      {
        pattern: /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/,
        message: 'CIDR 格式如 10.20.0.0/16',
        trigger: 'blur'
      }
    ]
  }
  return base
})

const estimatedMonthlyCost = computed(() =>
  calculateMonthlyCost(
    order.resources,
    order.compliance.bandwidthMbps,
    order.compliance.publicAccess
  )
)

const scope = createAiScope({
  id: 'cloud-order',
  title: '企业级云资源与项目立项申请单',
  description: '包含基础信息、级联/远程部门、可编辑资源明细、条件合规配置与弹窗选负责人的复杂表单',
  extendSnapshot: () => ({
    estimatedMonthlyCost: estimatedMonthlyCost.value,
    submitCount: submitHistory.value.length
  }),
  // F012: Validate resource collection rows during full form validation / submit
  validateExtra: () => {
    const errors = []
    for (const row of order.resources) {
      const rowErrs = validateResourceRow(row)
      for (const msg of rowErrs) {
        errors.push({ ref: `resources[rowId=${row.rowId}]`, message: msg })
      }
    }
    return errors
  },
  waitUntilSettled: async ({ signal }) => {
    const simulatedDelay = typeof window !== 'undefined' ? Number(window.__AI_DEMO_SETTLE_DELAY_MS__ || 0) : 0
    if (simulatedDelay > 0) {
      await waitDelay(simulatedDelay, signal)
    }
    if (pendingAsyncCount > 0) {
      await new Promise((resolve, reject) => {
        settleWaiters.add(resolve)
        signal?.addEventListener(
          'abort',
          () => {
            settleWaiters.delete(resolve)
            reject(new DOMException('Aborted', 'AbortError'))
          },
          { once: true }
        )
      })
    }
  }
})

// Clear region-dependent department when region changes
watch(
  () => order.basic.region,
  (newRegion) => {
    if (!order.basic.departmentId) return
    const current = ALL_DEPARTMENTS.find((d) => d.value === order.basic.departmentId)
    if (current && current.region !== newRegion) {
      order.basic.departmentId = ''
    }
    scope.bumpSchemaRevision()
  }
)

watch(
  () => [order.basic.env, order.compliance.publicAccess],
  () => {
    scope.bumpSchemaRevision()
  }
)

// Shared dynamic/remote ChoiceSource for 120 departments
const departments = useChoiceSource({
  context: () => ({ region: order.basic.region }),
  totalCount: (ctx) => ALL_DEPARTMENTS.filter((d) => !ctx.region || d.region === ctx.region).length,
  search: async ({ keyword, page = 1, pageSize = 10, context, signal }) => {
    const delay = typeof window !== 'undefined' ? Number(window.__AI_DEMO_SEARCH_DELAY_MS__ || 0) : 0
    if (delay > 0) await waitDelay(delay, signal)
    const pool = ALL_DEPARTMENTS.filter((d) => !context.region || d.region === context.region)
    const filtered = keyword
      ? pool.filter(
          (d) =>
            d.label.toLowerCase().includes(keyword.toLowerCase()) ||
            d.value.toLowerCase().includes(keyword.toLowerCase())
        )
      : pool
    const start = (page - 1) * pageSize
    const items = filtered.slice(start, start + pageSize).map(({ value, label }) => ({ value, label }))
    return {
      items,
      total: filtered.length,
      page,
      pageSize,
      hasMore: start + items.length < filtered.length
    }
  },
  resolve: async ({ values, context, signal }) => {
    const delay = typeof window !== 'undefined' ? Number(window.__AI_DEMO_RESOLVE_DELAY_MS__ || 0) : 0
    if (delay > 0) await waitDelay(delay, signal)
    const pool = ALL_DEPARTMENTS.filter((d) => !context.region || d.region === context.region)
    return values
      .map((val) => pool.find((d) => d.value === val))
      .filter(Boolean)
      .map(({ value, label }) => ({ value, label }))
  }
})

// Editable resource collection with stable rowId
const resourceColumns = [
  { field: 'role', label: '节点角色', type: 'select', options: ROLE_OPTIONS },
  { field: 'cpu', label: 'CPU (核)', type: 'number', min: 1, max: 128 },
  { field: 'memory', label: '内存 (GB)', type: 'number', min: 1, max: 512 },
  { field: 'count', label: '节点数', type: 'number', min: 1, max: 50 }
]

// F012: Strict finite integer & range validation shared by UI, collection ops, and submit
function validateResourceRow(row) {
  const errs = []
  if (!ROLE_OPTIONS.some((o) => o.value === row.role)) {
    errs.push(`非法节点角色：${row.role}`)
  }
  const checkIntRange = (name, val, min, max) => {
    if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val) || val < min || val > max) {
      errs.push(`${name} 必须为 ${min}~${max} 之间的整数（收到：${val}）`)
    }
  }
  checkIntRange('CPU', row.cpu, 1, 128)
  checkIntRange('内存', row.memory, 1, 512)
  checkIntRange('节点数', row.count, 1, 50)
  return errs
}

function addResourceRow(value = {}, ctx = { source: 'user' }) {
  const row = {
    rowId: `res_${nextRowSeq++}`,
    role: value.role ?? 'api',
    cpu: value.cpu ?? 4,
    memory: value.memory ?? 8,
    count: value.count ?? 1
  }
  const errs = validateResourceRow(row)
  if (errs.length > 0) {
    throw new Error(errs.join('；'))
  }
  order.resources.push(row)
  // F001: Manual UI mutations bump dataRevision & invalidate pending confirmations
  if (ctx?.source !== 'agent') {
    scope.bumpDataRevision({ source: 'user' })
    pendingConfirmInfo.value = null
  }
  return { rowId: row.rowId, row: { ...row } }
}

function updateResourceRow(rowId, patch = {}, ctx = { source: 'user' }) {
  const row = order.resources.find((r) => r.rowId === rowId)
  if (!row) throw new Error(`未找到资源行：${rowId}`)
  const candidate = {
    ...row,
    ...(patch.role !== undefined ? { role: patch.role } : {}),
    ...(patch.cpu !== undefined ? { cpu: patch.cpu } : {}),
    ...(patch.memory !== undefined ? { memory: patch.memory } : {}),
    ...(patch.count !== undefined ? { count: patch.count } : {})
  }
  const errs = validateResourceRow(candidate)
  if (errs.length > 0) {
    throw new Error(errs.join('；'))
  }
  Object.assign(row, candidate)
  if (ctx?.source !== 'agent') {
    scope.bumpDataRevision({ source: 'user' })
    pendingConfirmInfo.value = null
  }
  return { rowId, row: { ...row } }
}

function removeResourceRow(rowId, ctx = { source: 'user' }) {
  const idx = order.resources.findIndex((r) => r.rowId === rowId)
  if (idx === -1) throw new Error(`未找到资源行：${rowId}`)
  const [removed] = order.resources.splice(idx, 1)
  if (ctx?.source !== 'agent') {
    scope.bumpDataRevision({ source: 'user' })
    pendingConfirmInfo.value = null
  }
  return { removedRowId: removed.rowId }
}

function moveResourceRowUp(index) {
  if (index <= 0) return
  const [row] = order.resources.splice(index, 1)
  order.resources.splice(index - 1, 0, row)
  scope.bumpDataRevision({ source: 'user' })
  pendingConfirmInfo.value = null
}

useAiCollection(scope, {
  id: 'resources',
  rows: () => order.resources,
  rowKey: (row) => row.rowId,
  columns: resourceColumns,
  confirmRemove: false,
  add: addResourceRow,
  update: updateResourceRow,
  remove: removeResourceRow
})

// Paginated searchable modal picker for Owners
const ownerDialogVisible = ref(false)
const ownerSessionId = ref(null)
const ownerSearchKeyword = ref('')
const ownerPage = ref(1)
const ownerPageSize = 5
const ownerDraftIds = ref([])

const filteredOwners = computed(() => {
  const kw = ownerSearchKeyword.value.trim().toLowerCase()
  if (!kw) return ALL_OWNERS
  return ALL_OWNERS.filter(
    (u) =>
      u.name.toLowerCase().includes(kw) ||
      u.dept.toLowerCase().includes(kw) ||
      u.role.toLowerCase().includes(kw) ||
      u.id.toLowerCase().includes(kw)
  )
})

const ownerTotalPages = computed(() => Math.max(1, Math.ceil(filteredOwners.value.length / ownerPageSize)))

const pagedOwners = computed(() => {
  const start = (ownerPage.value - 1) * ownerPageSize
  return filteredOwners.value.slice(start, start + ownerPageSize)
})

function toggleOwnerDraft(id) {
  if (ownerDraftIds.value.includes(id)) {
    ownerDraftIds.value = ownerDraftIds.value.filter((item) => item !== id)
  } else {
    ownerDraftIds.value = [...ownerDraftIds.value, id]
  }
}

const ownerPickerCore = defineEntityPicker({
  search: async ({ keyword = '', page = 1, pageSize = 5 }) => {
    const kw = keyword.trim().toLowerCase()
    const list = kw
      ? ALL_OWNERS.filter(
          (u) =>
            u.name.toLowerCase().includes(kw) ||
            u.dept.toLowerCase().includes(kw) ||
            u.role.toLowerCase().includes(kw) ||
            u.id.toLowerCase().includes(kw)
        )
      : ALL_OWNERS
    const start = (page - 1) * pageSize
    const items = list.slice(start, start + pageSize)
    return {
      items,
      total: list.length,
      page,
      pageSize,
      hasMore: start + items.length < list.length
    }
  },
  resolve: async ({ values = [] }) => {
    return values.map((id) => ALL_OWNERS.find((u) => u.id === id)).filter(Boolean)
  },
  applySelection: async (selectedEntities) => {
    order.owners = selectedEntities.map((u) => ({ ...u }))
    return { owners: order.owners }
  }
})

function openOwnerDialog() {
  ownerSessionId.value = `owner_dlg_${nextPickerSessionSeq++}`
  ownerDraftIds.value = order.owners.map((u) => u.id)
  ownerSearchKeyword.value = ''
  ownerPage.value = 1
  ownerDialogVisible.value = true
  return { sessionId: ownerSessionId.value, visible: true }
}

function cancelOwnerDialog() {
  ownerDialogVisible.value = false
  ownerSessionId.value = null
  ownerDraftIds.value = []
  return { cancelled: true, visible: false }
}

async function confirmOwnerDialog(ctx = { source: 'user' }) {
  // F008: Capture sessionId & generation before async resolve; re-verify before mutating state
  const expectedSid = ctx?.sessionId || ownerSessionId.value
  const expectedGen = ctx?.generation
  const draftSnapshot = [...ownerDraftIds.value]
  const resolved = await ownerPickerCore.resolve({ values: draftSnapshot, signal: ctx?.signal })

  if (
    ctx?.signal?.aborted ||
    !ownerDialogVisible.value ||
    ownerSessionId.value !== expectedSid ||
    (ctx?.source === 'agent' && !scope.active.value) ||
    (expectedGen !== undefined && scope.currentGeneration !== expectedGen)
  ) {
    throw new Error('弹窗确认回调已因超时、失活或会话变更而失效，已丢弃回写')
  }

  const res = await ownerPickerCore.applySelection(resolved)
  ownerDialogVisible.value = false
  ownerSessionId.value = null
  ownerDraftIds.value = []
  if (ctx?.source !== 'agent') {
    scope.bumpDataRevision({ source: 'user' })
    pendingConfirmInfo.value = null
  }
  return { confirmed: true, ...res }
}

useAiPicker(scope, {
  id: 'owners',
  title: '项目负责人选择弹窗',
  picker: ownerPickerCore,
  visible: () => ownerDialogVisible.value,
  getSessionId: () => ownerSessionId.value,
  getDraftSelection: () => [...ownerDraftIds.value],
  getConfirmedSelection: () => order.owners.map((u) => ({ id: u.id, name: u.name, dept: u.dept })),
  open: openOwnerDialog,
  select: async (ids, ctx = {}) => {
    // F008: Capture sessionId & generation before async resolve; never mutate draft if stale
    const expectedSid = ctx?.sessionId || ownerSessionId.value
    const expectedGen = ctx?.generation
    const resolved = await ownerPickerCore.resolve({ values: ids, signal: ctx?.signal })
    if (
      ctx?.signal?.aborted ||
      !scope.active.value ||
      !ownerDialogVisible.value ||
      ownerSessionId.value !== expectedSid ||
      (expectedGen !== undefined && scope.currentGeneration !== expectedGen)
    ) {
      throw new Error('弹窗选择回调已因超时、失活或会话变更而失效，已丢弃草稿写入')
    }
    if (resolved.length !== ids.length) {
      throw new Error('严格匹配失败：包含无效的负责人 ID')
    }
    ownerDraftIds.value = [...new Set(ids)]
    return { sessionId: ownerSessionId.value, draftSelection: [...ownerDraftIds.value] }
  },
  confirm: confirmOwnerDialog,
  cancel: cancelOwnerDialog
})

// Reset & Submit actions
function resetFormState(ctx = { source: 'user' }) {
  const fresh = createInitialOrder()
  Object.assign(order.basic, fresh.basic)
  order.resources.splice(0, order.resources.length, ...fresh.resources)
  order.owners = []
  Object.assign(order.compliance, fresh.compliance)
  Object.assign(order.delivery, fresh.delivery)
  nextRowSeq = 2
  pendingConfirmInfo.value = null
  if (ctx?.source !== 'agent') {
    scope.aiTouchedFields.clear()
    scope.undoStack.length = 0
    scope.bumpDataRevision({ source: 'user' })
    scope.bumpSchemaRevision()
  }
  statusMessage.value = '表单已重置为初始状态'
}

scope.registerAction('reset', { handler: resetFormState })
scope.registerAction('submit', {
  requiresConfirmation: true,
  idempotent: true,
  handler: async ({ opId }) => {
    const record = {
      orderId: `ORD-${Date.now().toString(36).toUpperCase()}`,
      opId,
      projectName: order.basic.projectName,
      env: order.basic.env,
      monthlyCost: estimatedMonthlyCost.value,
      ownerCount: order.owners.length,
      submittedAt: new Date().toLocaleTimeString('zh-CN')
    }
    submitHistory.value.unshift(record)
    pendingConfirmInfo.value = null
    statusMessage.value = `申请单已提交：${record.orderId}`
    return record
  }
})

// Preset WebMCP JSON payloads (explicitly labeled as deterministic WebMCP presets)
const PRESET_BATCH_FILL = {
  scope: 'cloud-order',
  mode: 'stop_on_error',
  validateAfter: true,
  steps: [
    {
      op: 'patch',
      values: {
        'basic.projectName': '华东金融风控平台',
        'basic.env': 'prod',
        'basic.region': 'cn-east-1',
        'basic.departmentId': 'dept_cn_east_1_01',
        'basic.launchDate': '2026-12-20',
        'basic.ownerEmail': 'risk-platform@example.com',
        'compliance.publicAccess': true,
        'compliance.dataLevel': 'L4',
        'delivery.notes': '核心交易链路，需同城双活与公网白名单隔离'
      }
    },
    {
      op: 'addRow',
      collection: 'resources',
      value: { role: 'api', cpu: 8, memory: 16, count: 3 }
    },
    {
      op: 'addRow',
      collection: 'resources',
      value: { role: 'db', cpu: 16, memory: 64, count: 2 }
    },
    {
      op: 'patch',
      values: {
        'compliance.drLevel': 'multi-az',
        'compliance.sla': '99.99',
        'compliance.approver': 'ap_chen',
        'compliance.bandwidthMbps': 200,
        'compliance.cidrWhitelist': '10.20.0.0/16'
      }
    },
    {
      op: 'pickerApply',
      picker: 'owners',
      ids: ['u_101', 'u_102']
    }
  ]
}

const PROMPT_TASKS = [
  {
    id: 'prod-setup',
    label: '生产立项全量配置',
    prompt:
      '将项目设为「华东金融风控平台」，切到生产环境并开启公网访问，新增计算与数据库资源行，补齐容灾/SLA/审批人与 CIDR，并指派张明远、李思琪为负责人',
    run: (stepDelayMs) =>
      invokeTool(BRIDGE_TOOL_NAMES.act, {
        ...PRESET_BATCH_FILL,
        stepDelayMs
      })
  },
  {
    id: 'benchmark-update',
    label: '多步骤项目设置变更（对标 ui-sdk）',
    prompt:
      '修改项目名称为「acme/web-prod」，上调 res_1 的 CPU 到 8 核，关闭同步通知干系人开关，并将负责人更新为王浩然',
    run: (stepDelayMs) =>
      invokeTool(BRIDGE_TOOL_NAMES.act, {
        scope: 'cloud-order',
        mode: 'stop_on_error',
        stepDelayMs,
        steps: [
          {
            op: 'patch',
            values: {
              'basic.projectName': 'acme/web-prod',
              'basic.ownerEmail': 'web-platform@acme.dev',
              'delivery.notifyStakeholders': false,
              'delivery.notes': '已完成 benchmark 多步骤设置更新'
            }
          },
          {
            op: 'updateRow',
            collection: 'resources',
            rowId: 'res_1',
            value: { cpu: 8, memory: 16 }
          },
          {
            op: 'pickerApply',
            picker: 'owners',
            ids: ['u_103']
          }
        ]
      })
  },
  {
    id: 'modal-picker',
    label: '弹窗表格交互选人',
    prompt: '打开项目负责人分页弹窗，跨项勾选王浩然与赵若曦，并点击确认回填到主表单',
    run: (stepDelayMs) => runModalPickerWorkflow(stepDelayMs)
  }
]

const currentPromptTask = computed(
  () => PROMPT_TASKS.find((t) => t.id === selectedPromptId.value) || PROMPT_TASKS[0]
)

async function handleSendPromptTask() {
  const delay = visualStepDemo.value ? 280 : 0
  await currentPromptTask.value.run(delay)
}

const argumentsText = ref(JSON.stringify(PRESET_BATCH_FILL, null, 2))

async function listTools() {
  tools.value = await document.modelContext.getTools()
  return {
    tools: tools.value.map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema
    }))
  }
}

async function onToolChange() {
  try {
    await listTools()
    ready.value = Object.values(BRIDGE_TOOL_NAMES).every((name) =>
      tools.value.some((tool) => tool.name === name)
    )
  } catch (err) {
    error.value = err.message
  }
}

onMounted(async () => {
  try {
    if (!document.modelContext) throw new Error('WebMCP 不可用，请检查浏览器或 Polyfill 初始化')
    document.modelContext.addEventListener('toolchange', onToolChange)
    result.value = await listTools()
    ready.value = Object.values(BRIDGE_TOOL_NAMES).every((name) =>
      tools.value.some((tool) => tool.name === name)
    )
  } catch (err) {
    error.value = err.message
  }
})

onBeforeUnmount(() => {
  document.modelContext?.removeEventListener('toolchange', onToolChange)
  clearTimeout(copyTimer)
})

async function invokeTool(toolName, argsObj) {
  busy.value = true
  error.value = ''
  statusMessage.value = ''
  try {
    activeToolName.value = toolName
    const parsed = argsObj ?? JSON.parse(argumentsText.value)
    argumentsText.value = JSON.stringify(parsed, null, 2)
    const tool = (await document.modelContext.getTools()).find((item) => item.name === toolName)
    if (!tool) throw new Error(`工具未注册：${toolName}`)
    const input = JSON.stringify(parsed)
    request.value = {
      method: 'document.modelContext.executeTool',
      tool: tool.name,
      input
    }
    const response = await document.modelContext.executeTool(tool, input)
    let decoded = response
    if (typeof response === 'string') {
      try {
        decoded = JSON.parse(response)
      } catch {
        decoded = response
      }
    }
    // Also parse inner text JSON for readable display
    let innerPayload = null
    if (decoded?.content?.[0]?.text) {
      try {
        innerPayload = JSON.parse(decoded.content[0].text)
      } catch {
        innerPayload = null
      }
    }
    result.value = innerPayload || decoded
    if (innerPayload?.status === 'pending_confirmation') {
      pendingConfirmInfo.value = {
        opId: innerPayload.opId,
        action: innerPayload.action,
        confirmationToken: innerPayload.confirmationToken,
        dataRevision: innerPayload.dataRevision
      }
      statusMessage.value = `等待人工确认敏感动作：${innerPayload.action}（dataRevision=${innerPayload.dataRevision}）`
    } else if (decoded?.isError || innerPayload?.status === 'failed' || innerPayload?.status === 'aborted') {
      error.value =
        innerPayload?.message ||
        innerPayload?.failedStep?.message ||
        innerPayload?.failedStep?.failedFields?.[0]?.message ||
        'WebMCP 工具执行未通过，请查看返回明细'
    }
    return innerPayload || decoded
  } catch (err) {
    error.value = err.message
    return null
  } finally {
    busy.value = false
  }
}

async function refreshTools() {
  busy.value = true
  error.value = ''
  try {
    request.value = { method: 'document.modelContext.getTools' }
    result.value = await listTools()
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

async function runModalPickerWorkflow(stepDelayMs = 0) {
  const openRes = await invokeTool(BRIDGE_TOOL_NAMES.act, {
    scope: 'cloud-order',
    stepDelayMs,
    steps: [{ op: 'pickerOpen', picker: 'owners' }]
  })
  const sid = openRes?.appliedSteps?.[0]?.result?.sessionId
  if (!sid) return
  await invokeTool(BRIDGE_TOOL_NAMES.act, {
    scope: 'cloud-order',
    stepDelayMs,
    steps: [
      { op: 'pickerSelect', picker: 'owners', sessionId: sid, ids: ['u_103', 'u_107'] },
      { op: 'pickerConfirm', picker: 'owners', sessionId: sid }
    ]
  })
}

function startNewSubmitIntent() {
  // F013: Generate a fresh opId for every new submit intent; only reused during its own confirmation/retry
  const opId = `op_submit_${Date.now().toString(36)}_${submitIntentSeq++}`
  return invokeTool(BRIDGE_TOOL_NAMES.act, {
    scope: 'cloud-order',
    opId,
    steps: [{ op: 'submit' }]
  })
}

async function confirmPendingSubmit() {
  if (!pendingConfirmInfo.value) return
  await invokeTool(BRIDGE_TOOL_NAMES.act, {
    scope: 'cloud-order',
    opId: pendingConfirmInfo.value.opId,
    confirmationToken: pendingConfirmInfo.value.confirmationToken,
    steps: [{ op: 'submit' }]
  })
}

function handleUndoLastBatch() {
  const report = scope.undoLastBatch()
  if (report.restored.length || report.skippedUserModified.length) {
    statusMessage.value = `已撤销 ${report.restored.length} 个 AI 填充字段` +
      (report.skippedUserModified.length
        ? `（跳过 ${report.skippedUserModified.length} 个已被手动修改的字段）`
        : '')
  } else {
    statusMessage.value = '当前没有可撤销的 AI 填充批次'
  }
}

// Layer 1 controlled deterministic comparison: single-field sequential vs region batch
async function runControlledComparison() {
  busy.value = true
  error.value = ''
  try {
    const allTools = await document.modelContext.getTools()
    const bridgeTools = allTools.filter((t) => Object.values(BRIDGE_TOOL_NAMES).includes(t.name))
    const bridgeSchemaBytes = new TextEncoder().encode(
      JSON.stringify(bridgeTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))
    ).length

    const actTool = allTools.find((t) => t.name === BRIDGE_TOOL_NAMES.act)
    const snapTool = allTools.find((t) => t.name === BRIDGE_TOOL_NAMES.snapshot)

    // 1. Run aggregated batch mode (1 snapshot + 1 multi-step act)
    resetFormState()
    const batchStart = performance.now()
    const snapIn = JSON.stringify({ scope: 'cloud-order' })
    const snapOut = await document.modelContext.executeTool(snapTool, snapIn)
    const actIn = JSON.stringify(PRESET_BATCH_FILL)
    const actOut = await document.modelContext.executeTool(actTool, actIn)
    const batchDurationMs = Math.round((performance.now() - batchStart) * 100) / 100
    const batchPayloadBytes = new TextEncoder().encode(
      snapIn + JSON.stringify(snapOut) + actIn + JSON.stringify(actOut)
    ).length

    // 2. Run controlled per-field sequential mode using the exact same effective writer & target state
    resetFormState()
    const seqStart = performance.now()
    let seqCalls = 0
    let seqBytes = 0
    const seqSteps = [
      ...Object.entries(PRESET_BATCH_FILL.steps[0].values).map(([k, v]) => ({
        op: 'patch',
        values: { [k]: v }
      })),
      PRESET_BATCH_FILL.steps[1],
      PRESET_BATCH_FILL.steps[2],
      ...Object.entries(PRESET_BATCH_FILL.steps[3].values).map(([k, v]) => ({
        op: 'patch',
        values: { [k]: v }
      })),
      PRESET_BATCH_FILL.steps[4],
      { op: 'validate' }
    ]
    for (const singleStep of seqSteps) {
      const inp = JSON.stringify({ scope: 'cloud-order', steps: [singleStep] })
      const out = await document.modelContext.executeTool(actTool, inp)
      seqCalls += 1
      seqBytes += new TextEncoder().encode(inp + JSON.stringify(out)).length
    }
    const seqDurationMs = Math.round((performance.now() - seqStart) * 100) / 100

    comparisonReport.value = {
      bridgeToolCount: bridgeTools.length,
      totalRegisteredToolsInDoc: allTools.length,
      bridgeSchemaBytes,
      batchCalls: 2,
      batchDurationMs,
      batchPayloadBytes,
      sequentialCalls: seqCalls,
      sequentialDurationMs: seqDurationMs,
      sequentialPayloadBytes: seqBytes
    }
    statusMessage.value = '已完成 Layer 1 纯前端确定性受控对照（相同初始态、目标态与有效写入器）'
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

async function copyResult() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(result.value, null, 2))
    copied.value = '已复制'
  } catch {
    copied.value = '复制失败，请手动选择'
  }
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => (copied.value = ''), 2000)
}
</script>

<template>
  <section class="scene-page" aria-labelledby="scene-title">
    <div class="scene-heading">
      <div>
        <div class="eyebrow">组件能力 / 数据录入 · 页面级 UI Agent Bridge</div>
        <h1 id="scene-title">复杂表单 AI 填充<span class="scene-tag">3 Tools · WebMCP</span></h1>
        <p class="scene-description">
          对标 ui-sdk.dev 范式：将 18+ 表单控件、120+ 远程部门选项、动态资源明细行与分页弹窗选人聚合为固定 3 个页面级 WebMCP 原语工具（<code>ui_snapshot</code> / <code>ui_act</code> / <code>ui_query</code>）。
        </p>
      </div>
      <p class="runtime-status" :class="{ 'is-connected': ready }" role="status">
        <span class="status-dot" aria-hidden="true"></span>
        {{
          ready
            ? `WebMCP 已就绪，文档共 ${tools.length} 个工具（含 3 个 Bridge 原语）`
            : '等待 Bridge 工具注册…'
        }}
      </p>
    </div>

    <div class="scene-split">
      <section class="panel canvas-panel" aria-labelledby="canvas-title">
        <div class="panel-heading form-panel-heading">
          <div class="panel-title-group">
            <span class="panel-icon" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none">
                <rect
                  x="3.25"
                  y="3.25"
                  width="13.5"
                  height="13.5"
                  rx="2"
                  stroke="currentColor"
                  stroke-width="1.5"
                />
                <path
                  d="M6.5 7.5h7M6.5 10.5h7M6.5 13.5h4.5"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                />
              </svg>
            </span>
            <div>
              <h2 id="canvas-title">企业级云资源与项目立项申请单</h2>
              <span class="subtle-label"
                >cloud-order · dataRev {{ scope.dataRevision.value }} · schemaRev
                {{ scope.schemaRevision.value }}</span
              >
            </div>
          </div>
          <div class="form-canvas-toolbar">
            <span class="cost-pill" data-testid="monthly-cost"
              >预估月费：¥{{ estimatedMonthlyCost.toLocaleString() }}</span
            >
            <button
              type="button"
              class="action-button"
              :disabled="scope.undoStack.length === 0"
              @click="handleUndoLastBatch"
            >
              撤销上轮 AI 填充
            </button>
            <button type="button" class="action-button" @click="resetFormState">重置表单</button>
          </div>
        </div>

        <div class="form-canvas-body">
          <AiForm :ai-scope="scope" :model="order" :rules="rules" label-position="top">
            <div class="form-section-block">
              <h3 class="form-section-title">
                <span class="section-step">01</span>基础信息（自动登记 + 120 部门远程/级联选项）
              </h3>
              <div class="form-grid-2">
                <AiFormItem prop="basic.projectName" label="项目名称" ai-hint="立项业务名称">
                  <AiInput v-model="order.basic.projectName" placeholder="例如：华东金融风控平台" />
                </AiFormItem>
                <AiFormItem prop="basic.env" label="部署环境" ai-hint="选择 prod 将展开生产合规必填项">
                  <AiRadioGroup v-model="order.basic.env" :options="ENV_OPTIONS" />
                </AiFormItem>
                <AiFormItem prop="basic.region" label="可用区" ai-hint="切换可用区会联动更新可选部门范围">
                  <AiSelect v-model="order.basic.region" :options="REGION_OPTIONS" />
                </AiFormItem>
                <AiFormItem prop="basic.departmentId" label="归属部门（120+ 选项）" ai-hint="请先用 ui_query(options) 检索">
                  <AiSelect
                    v-model="order.basic.departmentId"
                    :options-source="departments"
                    placeholder="输入关键词检索部门"
                    clearable
                  />
                </AiFormItem>
                <AiFormItem prop="basic.launchDate" label="预计上线日期">
                  <AiDatePicker v-model="order.basic.launchDate" />
                </AiFormItem>
                <AiFormItem prop="basic.ownerEmail" label="负责人邮箱">
                  <AiInput v-model="order.basic.ownerEmail" placeholder="name@example.com" />
                </AiFormItem>
              </div>

              <div
                class="picker-bar"
                :class="{ 'is-ai-active': scope.activeTarget.value?.ref === 'picker:owners' }"
                data-ai-ref="picker:owners"
                :data-ai-active="scope.activeTarget.value?.ref === 'picker:owners' ? 'true' : undefined"
              >
                <div class="picker-summary">
                  <span class="picker-label">项目负责人（分页弹窗表格）：</span>
                  <span v-if="!order.owners.length" class="picker-empty" data-testid="selected-owners"
                    >暂未选择</span
                  >
                  <span v-else class="owner-chip-list" data-testid="selected-owners">
                    <span v-for="owner in order.owners" :key="owner.id" class="owner-chip">
                      {{ owner.name }}（{{ owner.dept }}）
                    </span>
                  </span>
                </div>
                <button type="button" class="action-button" @click="openOwnerDialog">
                  打开负责人选择弹窗
                </button>
              </div>
            </div>

            <div class="form-section-block">
              <div class="form-section-head">
                <h3 class="form-section-title">
                  <span class="section-step">02</span>资源规格明细（可编辑集合 · 稳定 rowId 寻址）
                </h3>
                <button type="button" class="action-button" @click="addResourceRow()">
                  + 新增资源行
                </button>
              </div>
              <div
                class="resource-table-wrap"
                :class="{ 'is-ai-active': scope.activeTarget.value?.ref === 'collection:resources' }"
                :data-ai-active="
                  scope.activeTarget.value?.ref === 'collection:resources' ? 'true' : undefined
                "
              >
                <table class="resource-table" data-testid="resources-table">
                  <thead>
                    <tr>
                      <th>rowId</th>
                      <th>节点角色</th>
                      <th>CPU (核)</th>
                      <th>内存 (GB)</th>
                      <th>节点数</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="(row, idx) in order.resources"
                      :key="row.rowId"
                      :data-rowid="row.rowId"
                      :data-ai-ref="`resources:${row.rowId}`"
                      :class="{
                        'is-ai-active': scope.activeTarget.value?.ref === `resources:${row.rowId}`
                      }"
                      :data-ai-active="
                        scope.activeTarget.value?.ref === `resources:${row.rowId}`
                          ? 'true'
                          : undefined
                      "
                    >
                      <td>
                        <code>{{ row.rowId }}</code>
                      </td>
                      <td>
                        <select
                          v-model="row.role"
                          class="native-compact-select"
                          aria-label="节点角色"
                          @change="scope.bumpDataRevision({ source: 'user' }); pendingConfirmInfo = null"
                        >
                          <option v-for="opt in ROLE_OPTIONS" :key="opt.value" :value="opt.value">
                            {{ opt.label }}
                          </option>
                        </select>
                      </td>
                      <td>
                        <input
                          v-model.number="row.cpu"
                          type="number"
                          min="1"
                          max="128"
                          class="native-compact-input"
                          aria-label="CPU"
                          @input="scope.bumpDataRevision({ source: 'user' }); pendingConfirmInfo = null"
                        />
                      </td>
                      <td>
                        <input
                          v-model.number="row.memory"
                          type="number"
                          min="1"
                          max="512"
                          class="native-compact-input"
                          aria-label="内存"
                          @input="scope.bumpDataRevision({ source: 'user' }); pendingConfirmInfo = null"
                        />
                      </td>
                      <td>
                        <input
                          v-model.number="row.count"
                          type="number"
                          min="1"
                          max="50"
                          class="native-compact-input"
                          aria-label="节点数"
                          @input="scope.bumpDataRevision({ source: 'user' }); pendingConfirmInfo = null"
                        />
                      </td>
                      <td class="resource-row-actions">
                        <button
                          type="button"
                          class="text-button"
                          :disabled="idx === 0"
                          @click="moveResourceRowUp(idx)"
                        >
                          上移
                        </button>
                        <button
                          type="button"
                          class="text-button danger-text"
                          @click="removeResourceRow(row.rowId)"
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="form-section-block">
              <h3 class="form-section-title">
                <span class="section-step">03</span>网络与合规配置（条件显隐动态联动）
              </h3>
              <div class="form-grid-2">
                <AiFormItem prop="compliance.dataLevel" label="数据安全分级">
                  <AiSelect v-model="order.compliance.dataLevel" :options="DATA_LEVEL_OPTIONS" />
                </AiFormItem>
                <AiFormItem
                  prop="compliance.publicAccess"
                  label="是否需要公网访问"
                  ai-hint="开启后展开公网带宽与 CIDR 白名单"
                >
                  <AiSwitch v-model="order.compliance.publicAccess" />
                </AiFormItem>

                <template v-if="order.basic.env === 'prod'">
                  <AiFormItem prop="compliance.drLevel" label="容灾等级（生产必填）">
                    <AiSelect v-model="order.compliance.drLevel" :options="DR_LEVEL_OPTIONS" />
                  </AiFormItem>
                  <AiFormItem prop="compliance.sla" label="SLA 目标（生产必填）">
                    <AiRadioGroup v-model="order.compliance.sla" :options="SLA_OPTIONS" />
                  </AiFormItem>
                  <AiFormItem prop="compliance.approver" label="变更审批人（生产必填）">
                    <AiSelect v-model="order.compliance.approver" :options="APPROVER_OPTIONS" />
                  </AiFormItem>
                </template>

                <template v-if="order.compliance.publicAccess">
                  <AiFormItem prop="compliance.bandwidthMbps" label="公网带宽 Mbps（公网必填）">
                    <AiNumeric
                      v-model="order.compliance.bandwidthMbps"
                      :min="1"
                      :max="1000"
                      :step="10"
                    />
                  </AiFormItem>
                  <AiFormItem prop="compliance.cidrWhitelist" label="允许访问网段 CIDR（公网必填）">
                    <AiInput
                      v-model="order.compliance.cidrWhitelist"
                      placeholder="例如：10.20.0.0/16"
                    />
                  </AiFormItem>
                </template>
              </div>
            </div>

            <div class="form-section-block">
              <h3 class="form-section-title">
                <span class="section-step">04</span>交付说明与高危提交门禁
              </h3>
              <div class="form-grid-2">
                <AiFormItem prop="delivery.notes" label="业务备注">
                  <AiInput
                    v-model="order.delivery.notes"
                    type="textarea"
                    :rows="2"
                    placeholder="补充架构或上线窗口说明"
                  />
                </AiFormItem>
                <AiFormItem prop="delivery.notifyStakeholders" label="同步通知干系人">
                  <AiSwitch v-model="order.delivery.notifyStakeholders" />
                </AiFormItem>
              </div>
            </div>
          </AiForm>

          <div v-if="pendingConfirmInfo" class="confirm-banner" data-testid="confirm-banner">
            <div>
              <strong>人工确认门禁已拦截：</strong>动作 <code>{{ pendingConfirmInfo.action }}</code>
              （绑定 <code>dataRevision={{ pendingConfirmInfo.dataRevision }}</code>，<code>opId={{ pendingConfirmInfo.opId }}</code>）
            </div>
            <div class="confirm-actions">
              <button type="button" class="primary-button" @click="confirmPendingSubmit">
                确认并执行提交
              </button>
              <button type="button" class="action-button" @click="pendingConfirmInfo = null">
                取消
              </button>
            </div>
          </div>

          <div v-if="submitHistory.length" class="submit-history" data-testid="submit-history">
            最近提交记录：<code>{{ submitHistory[0].orderId }}</code> ·
            {{ submitHistory[0].projectName }} （{{ submitHistory[0].env }}，预估月费 ¥{{
              submitHistory[0].monthlyCost
            }}，共 {{ submitHistory.length }} 次提交）
          </div>
        </div>

        <div class="canvas-footer">
          <span class="canvas-label">Bridge 原语工具</span>
          <code>ui_snapshot</code> <code>ui_act</code> <code>ui_query</code>
        </div>
      </section>

      <section class="panel mcp-panel" aria-labelledby="command-title" :aria-busy="busy">
        <div class="panel-heading">
          <div class="panel-title-group">
            <span class="panel-icon" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none">
                <path
                  d="M6.5 7l-3 3 3 3M13.5 7l3 3-3 3M11.2 4.5l-2.4 11"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <div>
              <h2 id="command-title">WebMCP 工具操作与展示</h2>
              <p class="panel-description">
                选择快捷指令或编辑 <code>ui_snapshot / ui_act / ui_query</code> 参数，实时观测反馈。
              </p>
            </div>
          </div>
          <span
            class="feedback-state"
            :class="{
              'is-busy': busy,
              'is-error': !busy && Boolean(error),
              'is-success': !busy && !error && Boolean(request)
            }"
          >
            {{ busy ? '执行中' : error ? '调用异常' : request ? '已完成' : '等待调用' }}
          </span>
        </div>

        <div class="mcp-controls">
          <div class="ai-prompt-bar" data-testid="ai-prompt-bar">
            <div class="ai-prompt-presets" role="group" aria-label="快捷演示任务">
              <button
                v-for="task in PROMPT_TASKS"
                :key="task.id"
                type="button"
                class="prompt-chip"
                :class="{ 'is-active': selectedPromptId === task.id }"
                :disabled="busy"
                @click="selectedPromptId = task.id"
              >
                {{ task.label }}
              </button>
              <label class="demo-speed-toggle">
                <input v-model="visualStepDemo" type="checkbox" :disabled="busy" />
                <span>逐步演示（红框依次高亮）</span>
              </label>
            </div>
            <div class="ai-prompt-input-row">
              <div class="ai-prompt-preview" data-testid="prompt-preview">
                <span class="prompt-tag">预设指令</span>
                <span>{{ currentPromptTask.prompt }}</span>
              </div>
              <button
                type="button"
                class="primary-button send-button"
                data-testid="prompt-send-btn"
                :disabled="!ready || busy"
                @click="handleSendPromptTask"
              >
                {{ busy ? '执行中…' : 'Send 发送执行' }}
              </button>
            </div>
            <div
              v-if="scope.activeTarget.value"
              class="ai-live-trace"
              data-testid="active-step-banner"
              aria-live="polite"
            >
              <span class="live-red-dot" aria-hidden="true"></span>
              <span>
                正在执行第
                <strong>{{ scope.activeTarget.value.current }} / {{ scope.activeTarget.value.total }}</strong>
                项：<code>{{ scope.activeTarget.value.label }}</code>
              </span>
            </div>
          </div>

          <fieldset class="command-fieldset" :disabled="!ready || busy">
            <legend class="sr-only">通过 WebMCP 调用页面级表单 Bridge</legend>
            <div class="quick-actions">
              <button type="button" class="action-button" @click="refreshTools">列出工具</button>
              <button
                type="button"
                class="action-button"
                @click="invokeTool(BRIDGE_TOOL_NAMES.snapshot, { scope: 'cloud-order' })"
              >
                读取快照
              </button>
              <button
                type="button"
                class="action-button"
                @click="
                  invokeTool(BRIDGE_TOOL_NAMES.query, {
                    scope: 'cloud-order',
                    query: 'options',
                    ref: 'basic.departmentId',
                    keyword: '金融',
                    page: 1,
                    pageSize: 5
                  })
                "
              >
                检索部门 (ui_query)
              </button>
              <button
                type="button"
                class="action-button"
                @click="invokeTool(BRIDGE_TOOL_NAMES.act, PRESET_BATCH_FILL)"
              >
                一键批量填充生产立项
              </button>
              <button type="button" class="action-button" @click="runModalPickerWorkflow">
                弹窗交互选负责人
              </button>
              <button
                type="button"
                class="action-button"
                @click="
                  invokeTool(BRIDGE_TOOL_NAMES.act, {
                    scope: 'cloud-order',
                    mode: 'stop_on_error',
                    steps: [
                      { op: 'patch', values: { 'basic.region': '华东一区（上海）' } },
                      { op: 'submit' }
                    ]
                  })
                "
              >
                测试严格匹配拒绝
              </button>
              <button type="button" class="action-button" @click="startNewSubmitIntent">
                提交申请（确认门禁）
              </button>
              <button type="button" class="action-button" @click="runControlledComparison">
                运行 Layer 1 受控对照
              </button>
            </div>

            <div class="editor-heading">
              <label for="arguments">工具参数（<code>{{ activeToolName }}</code>）</label>
              <div class="tool-selector">
                <button
                  v-for="name in Object.values(BRIDGE_TOOL_NAMES)"
                  :key="name"
                  type="button"
                  class="mini-tab"
                  :class="{ 'is-active': activeToolName === name }"
                  @click="activeToolName = name"
                >
                  {{ name }}
                </button>
              </div>
            </div>
            <textarea
              id="arguments"
              v-model="argumentsText"
              class="argument-editor"
              rows="6"
              spellcheck="false"
              aria-describedby="argument-help"
            ></textarea>
            <div class="editor-footer">
              <span id="argument-help">支持直接编辑 JSON 调试 <code>ui_snapshot / ui_act / ui_query</code>。</span>
              <button type="button" class="primary-button" @click="invokeTool(activeToolName)">
                调用工具
              </button>
            </div>
          </fieldset>
          <p v-if="statusMessage" class="info-message" data-testid="form-status">
            {{ statusMessage }}
          </p>
          <p v-if="error" class="error-message" role="alert">{{ error }}</p>
        </div>

        <div class="mcp-inspector" aria-labelledby="feedback-title">
          <h3 id="feedback-title" class="sr-only">调用反馈</h3>
          <div class="inspector-section request-section">
            <div class="inspector-label">
              <h4>请求</h4>
              <span class="code-label">REQUEST</span>
            </div>
            <pre data-testid="request">{{
              request ? JSON.stringify(request, null, 2) : '// 点击上方预设剧本或编辑参数后调用'
            }}</pre>
          </div>
          <div class="inspector-section response-section">
            <div class="inspector-label">
              <h4>返回结果</h4>
              <button
                type="button"
                class="text-button"
                :disabled="result === null"
                @click="copyResult"
              >
                {{ copied || '复制结果' }}
              </button>
            </div>
            <pre data-testid="result">{{
              result ? JSON.stringify(result, null, 2) : '// 工具返回结果将在这里显示'
            }}</pre>
          </div>
        </div>
      </section>
    </div>

    <section v-if="comparisonReport" class="panel comparison-panel" data-testid="comparison-report">
      <div class="panel-heading">
        <div>
          <h2>Layer 1 实测效率对照（纯前端确定性受控回放）</h2>
          <p class="panel-description">
            相同初始状态、目标状态与同一套有效写入器下实测；仅反映前端 WebMCP 协议调用效率，不代表真实 LLM 理解率或总 Token。
          </p>
        </div>
      </div>
      <div class="comparison-body">
        <div class="comparison-grid">
          <div class="metric-card">
            <span class="metric-label">Bridge 工具数 / 文档总工具数</span>
            <strong>{{ comparisonReport.bridgeToolCount }} / {{ comparisonReport.totalRegisteredToolsInDoc }}</strong>
            <span class="metric-sub">Bridge Schema 总字节：{{ comparisonReport.bridgeSchemaBytes }} B</span>
          </div>
          <div class="metric-card is-highlight">
            <span class="metric-label">区域聚合批量模式</span>
            <strong>{{ comparisonReport.batchCalls }} 次调用 · {{ comparisonReport.batchDurationMs }} ms</strong>
            <span class="metric-sub">请求+返回总字节：{{ comparisonReport.batchPayloadBytes }} B</span>
          </div>
          <div class="metric-card">
            <span class="metric-label">逐字段顺序模式（受控基线）</span>
            <strong>{{ comparisonReport.sequentialCalls }} 次调用 · {{ comparisonReport.sequentialDurationMs }} ms</strong>
            <span class="metric-sub">请求+返回总字节：{{ comparisonReport.sequentialPayloadBytes }} B</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Paginated searchable modal picker dialog -->
    <TinyDialogBox
      v-model:visible="ownerDialogVisible"
      title="选择项目负责人（分页检索表格）"
      width="620px"
      :close-on-click-modal="false"
      @close="cancelOwnerDialog"
    >
      <div class="owner-dialog-body" data-testid="owner-dialog">
        <div class="owner-dialog-search">
          <input
            v-model="ownerSearchKeyword"
            type="text"
            class="native-compact-input"
            placeholder="按姓名、部门或角色搜索…"
            aria-label="搜索负责人"
            @input="ownerPage = 1"
          />
          <span class="subtle-label">会话：<code>{{ ownerSessionId }}</code> · 草稿已选 {{ ownerDraftIds.length }} 人</span>
        </div>
        <div
          class="owner-dialog-table-wrap"
          :class="{ 'is-ai-active': scope.activeTarget.value?.ref === 'picker-dialog:owners:table' }"
          :data-ai-ref="'picker-dialog:owners:table'"
          :data-ai-active="scope.activeTarget.value?.ref === 'picker-dialog:owners:table' ? 'true' : undefined"
        >
          <table class="resource-table">
            <thead>
              <tr>
                <th>选择</th>
                <th>ID</th>
                <th>姓名</th>
                <th>部门</th>
                <th>角色</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="u in pagedOwners" :key="u.id">
                <td>
                  <input
                    type="checkbox"
                    :checked="ownerDraftIds.includes(u.id)"
                    :aria-label="`选择 ${u.name}`"
                    @change="toggleOwnerDraft(u.id)"
                  />
                </td>
                <td><code>{{ u.id }}</code></td>
                <td>{{ u.name }}</td>
                <td>{{ u.dept }}</td>
                <td>{{ u.role }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="owner-dialog-pager">
          <button type="button" class="action-button" :disabled="ownerPage <= 1" @click="ownerPage -= 1">上一页</button>
          <span class="subtle-label">第 {{ ownerPage }} / {{ ownerTotalPages }} 页（共 {{ filteredOwners.length }} 人）</span>
          <button type="button" class="action-button" :disabled="ownerPage >= ownerTotalPages" @click="ownerPage += 1">下一页</button>
        </div>
      </div>
      <template #footer>
        <span
          class="dialog-action-wrap"
          :class="{ 'is-ai-active': scope.activeTarget.value?.ref === 'picker-dialog:owners:cancel' }"
          :data-ai-ref="'picker-dialog:owners:cancel'"
          :data-ai-active="scope.activeTarget.value?.ref === 'picker-dialog:owners:cancel' ? 'true' : undefined"
        >
          <TinyButton @click="cancelOwnerDialog">取消</TinyButton>
        </span>
        <span
          class="dialog-action-wrap"
          :class="{ 'is-ai-active': scope.activeTarget.value?.ref === 'picker-dialog:owners:confirm' }"
          :data-ai-ref="'picker-dialog:owners:confirm'"
          :data-ai-active="scope.activeTarget.value?.ref === 'picker-dialog:owners:confirm' ? 'true' : undefined"
        >
          <TinyButton type="primary" @click="confirmOwnerDialog">确认回填</TinyButton>
        </span>
      </template>
    </TinyDialogBox>

    <footer class="scene-footer">
      由 TinyVue 组件与页面级 UI Agent Bridge 驱动<span>纯浏览器端确定性 WebMCP 演示，无需大模型、API Key 或后端；旧 Grid 工具不在一期统一治理保证内</span>
    </footer>
  </section>
</template>
