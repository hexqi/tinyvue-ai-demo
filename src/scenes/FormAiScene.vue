<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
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
  ACCESS_MODE_OPTIONS,
  ALL_DEPARTMENTS,
  ALL_OWNERS,
  APPROVER_OPTIONS,
  DATA_LEVEL_OPTIONS,
  DR_LEVEL_OPTIONS,
  ENCRYPTION_MODE_OPTIONS,
  ENV_OPTIONS,
  NOTIFY_CHANNEL_OPTIONS,
  REGION_OPTIONS,
  ROLE_OPTIONS,
  SLA_OPTIONS,
  WAF_POLICY_OPTIONS,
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
const cascadeNotices = ref([])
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

const showProdCompliance = computed(() => order.basic.env === 'prod')
const showBackupRegion = computed(
  () => showProdCompliance.value && order.compliance.drLevel === 'geo-active'
)
const showCrossBorderFiling = computed(() => order.basic.region === 'ap-southeast-1')
const showEncryptionMode = computed(
  () => order.compliance.dataLevel === 'L3' || order.compliance.dataLevel === 'L4'
)
const showKmsKeyArn = computed(
  () => showEncryptionMode.value && order.compliance.encryptionMode === 'byok-hsm'
)
const showSecurityReviewTicket = computed(() => order.compliance.dataLevel === 'L4')
const showPublicNetwork = computed(() => Boolean(order.compliance.publicAccess))
const showWafPolicy = computed(
  () => showPublicNetwork.value && order.compliance.accessMode === 'alb-waf'
)
const showNotifyChannel = computed(() => Boolean(order.delivery.notifyStakeholders))
const showWebhookUrl = computed(
  () => showNotifyChannel.value && order.delivery.notifyChannel === 'webhook'
)

const publicAccessDisabled = computed(() => order.basic.env === 'dev')
const publicAccessDisabledReason = computed(() =>
  publicAccessDisabled.value ? '开发环境仅限内网调试，禁止开启公网访问' : ''
)

const dataLevelOptions = computed(() =>
  DATA_LEVEL_OPTIONS.map((opt) => {
    if (order.basic.env === 'dev' && (opt.value === 'L3' || opt.value === 'L4')) {
      return {
        ...opt,
        disabled: true,
        disabledReason: '开发环境禁止接入 L3/L4 敏感或核心金融数据'
      }
    }
    return { ...opt }
  })
)

const dataLevelConstraintNote = computed(() => {
  if (order.basic.env === 'dev') return '开发环境仅支持 L1/L2，L3/L4 已禁用'
  if (order.compliance.dataLevel === 'L4') {
    return 'L4 将禁用单可用区、99.9% SLA、平台 KMS、EIP 直连及普通审批，并展开安全评审单号'
  }
  if (order.compliance.dataLevel === 'L3') {
    return 'L3 已展开数据加密方案，且公网访问禁止 EIP 直连'
  }
  return ''
})

const drLevelOptions = computed(() =>
  DR_LEVEL_OPTIONS.map((opt) => {
    if (opt.value === 'single-az' && order.compliance.dataLevel === 'L4') {
      return {
        ...opt,
        disabled: true,
        disabledReason: 'L4 核心金融/隐私数据禁止单可用区部署'
      }
    }
    if (opt.value === 'geo-active' && order.basic.region === 'ap-southeast-1') {
      return {
        ...opt,
        disabled: true,
        disabledReason: '海外可用区暂不支持境内两地三中心双活'
      }
    }
    return { ...opt }
  })
)

const drLevelConstraintNote = computed(() => {
  const notes = []
  if (order.compliance.dataLevel === 'L4') notes.push('L4 禁止单可用区')
  if (order.basic.region === 'ap-southeast-1') notes.push('海外区不支持两地三中心双活')
  if (order.compliance.drLevel === 'geo-active') notes.push('已展开异地容灾备区')
  return notes.join('；')
})

const backupRegionOptions = computed(() =>
  REGION_OPTIONS.map((opt) => {
    if (opt.value === order.basic.region) {
      return {
        ...opt,
        disabled: true,
        disabledReason: '容灾备区不可与主可用区相同'
      }
    }
    if (opt.value === 'ap-southeast-1') {
      return {
        ...opt,
        disabled: true,
        disabledReason: '境内两地三中心双活暂不支持海外备区'
      }
    }
    return { ...opt }
  })
)

const slaOptions = computed(() =>
  SLA_OPTIONS.map((opt) => {
    if (opt.value === '99.9' && order.compliance.dataLevel === 'L4') {
      return {
        ...opt,
        disabled: true,
        disabledReason: 'L4 核心数据要求 SLA 目标不低于 99.95%'
      }
    }
    if (opt.value === '99.99' && order.compliance.drLevel === 'single-az') {
      return {
        ...opt,
        disabled: true,
        disabledReason: '单可用区架构无法承诺 99.99% SLA'
      }
    }
    return { ...opt }
  })
)

const slaConstraintNote = computed(() => {
  const notes = []
  if (order.compliance.dataLevel === 'L4') notes.push('L4 要求 SLA ≥ 99.95%')
  if (order.compliance.drLevel === 'single-az') notes.push('单可用区不可选 99.99%')
  return notes.join('；')
})

const approverOptions = computed(() =>
  APPROVER_OPTIONS.map((opt) => {
    if (opt.value === 'ap_chen' && order.compliance.dataLevel === 'L4') {
      return {
        ...opt,
        disabled: true,
        disabledReason: 'L4 核心数据须由信息安全负责人或云平台 VP 审批'
      }
    }
    return { ...opt }
  })
)

const approverConstraintNote = computed(() =>
  order.compliance.dataLevel === 'L4' ? 'L4 核心数据仅允许信息安全负责人或云平台 VP 审批' : ''
)

const encryptionModeOptions = computed(() =>
  ENCRYPTION_MODE_OPTIONS.map((opt) => {
    if (opt.value === 'platform-kms' && order.compliance.dataLevel === 'L4') {
      return {
        ...opt,
        disabled: true,
        disabledReason: 'L4 核心数据禁止使用共享平台托管 KMS，须选专属 KMS 或自带密钥'
      }
    }
    return { ...opt }
  })
)

const encryptionConstraintNote = computed(() => {
  if (order.compliance.dataLevel === 'L4') {
    return 'L4 禁止平台托管 KMS；选择 BYOK/HSM 将展开自带密钥 Key ID'
  }
  return '选择自带密钥（BYOK / HSM）将展开密钥 Key ID 必填项'
})

const accessModeOptions = computed(() =>
  ACCESS_MODE_OPTIONS.map((opt) => {
    if (
      opt.value === 'eip' &&
      (order.compliance.dataLevel === 'L3' || order.compliance.dataLevel === 'L4')
    ) {
      return {
        ...opt,
        disabled: true,
        disabledReason: 'L3/L4 敏感数据开启公网访问必须经由 ALB + WAF 防护'
      }
    }
    return { ...opt }
  })
)

const accessModeConstraintNote = computed(() =>
  order.compliance.dataLevel === 'L3' || order.compliance.dataLevel === 'L4'
    ? 'L3/L4 敏感数据禁用 EIP 直连，仅支持 ALB + WAF'
    : '选择 ALB + WAF 将展开 WAF 防护等级'
)

const wafPolicyOptions = computed(() =>
  WAF_POLICY_OPTIONS.map((opt) => {
    if (opt.value === 'standard' && order.compliance.dataLevel === 'L4') {
      return {
        ...opt,
        disabled: true,
        disabledReason: 'L4 核心数据公网暴露须启用金融级严格 WAF 防护'
      }
    }
    return { ...opt }
  })
)

const wafPolicyConstraintNote = computed(() =>
  order.compliance.dataLevel === 'L4' ? 'L4 核心数据仅支持金融级严格 WAF 防护' : ''
)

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
  if (showCrossBorderFiling.value) {
    base['compliance.crossBorderFiling'] = [
      { required: true, message: '海外可用区必须填写跨境合规备案号', trigger: 'blur' },
      {
        pattern: /^CBF-\d{6}$/,
        message: '备案号格式如 CBF-202601',
        trigger: 'blur'
      }
    ]
  }
  if (showProdCompliance.value) {
    base['compliance.drLevel'] = [{ required: true, message: '生产环境必须选择容灾等级', trigger: 'change' }]
    base['compliance.sla'] = [{ required: true, message: '生产环境必须指定 SLA 目标', trigger: 'change' }]
    base['compliance.approver'] = [{ required: true, message: '生产环境必须指定变更审批人', trigger: 'change' }]
  }
  if (showBackupRegion.value) {
    base['compliance.backupRegion'] = [
      { required: true, message: '两地三中心双活必须指定异地容灾备区', trigger: 'change' }
    ]
  }
  if (showEncryptionMode.value) {
    base['compliance.encryptionMode'] = [
      { required: true, message: 'L3/L4 敏感数据必须选择数据加密方案', trigger: 'change' }
    ]
  }
  if (showKmsKeyArn.value) {
    base['compliance.kmsKeyArn'] = [
      { required: true, message: 'BYOK 模式必须填写自带密钥 Key ID', trigger: 'blur' },
      {
        pattern: /^kms:[a-z0-9-]+:[a-z0-9-]+$/i,
        message: '密钥格式如 kms:cn-east-1:fin-key-01',
        trigger: 'blur'
      }
    ]
  }
  if (showSecurityReviewTicket.value) {
    base['compliance.securityReviewTicket'] = [
      { required: true, message: 'L4 核心数据必须关联安全评审单号', trigger: 'blur' },
      {
        pattern: /^SEC-\d{6}$/,
        message: '安全评审单号格式如 SEC-202601',
        trigger: 'blur'
      }
    ]
  }
  if (showPublicNetwork.value) {
    base['compliance.accessMode'] = [
      { required: true, message: '开启公网访问必须选择公网接入方式', trigger: 'change' }
    ]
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
  if (showWafPolicy.value) {
    base['compliance.wafPolicy'] = [
      { required: true, message: 'ALB + WAF 模式必须选择 WAF 防护等级', trigger: 'change' }
    ]
  }
  if (showNotifyChannel.value) {
    base['delivery.notifyChannel'] = [
      { required: true, message: '开启通知时必须选择通知渠道', trigger: 'change' }
    ]
  }
  if (showWebhookUrl.value) {
    base['delivery.webhookUrl'] = [
      { required: true, message: '自定义 Webhook 模式必须填写回调地址', trigger: 'blur' },
      {
        pattern: /^https:\/\/.+/,
        message: 'Webhook 地址必须以 https:// 开头',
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
    order.compliance.publicAccess,
    {
      drLevel: showProdCompliance.value ? order.compliance.drLevel : '',
      accessMode: showPublicNetwork.value ? order.compliance.accessMode : '',
      wafPolicy: showWafPolicy.value ? order.compliance.wafPolicy : '',
      encryptionMode: showEncryptionMode.value ? order.compliance.encryptionMode : ''
    }
  )
)

function readOrderFieldValue(refPath) {
  if (!refPath || typeof refPath !== 'string') return undefined
  const parts = refPath.split('.')
  let cur = order
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return cur
}

function writeOrderFieldValue(refPath, val) {
  if (!refPath || typeof refPath !== 'string') return false
  const parts = refPath.split('.')
  if (parts.length < 2) return false
  let cur = order
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return false
    cur = cur[parts[i]]
  }
  const leaf = parts[parts.length - 1]
  if (cur && typeof cur === 'object' && leaf in cur) {
    cur[leaf] = val
    return true
  }
  return false
}

function snapshotOrderFields() {
  return {
    basic: { ...order.basic },
    compliance: { ...order.compliance },
    delivery: { ...order.delivery }
  }
}

function applyOrderFieldsSnapshot(snap) {
  if (!snap) return
  Object.assign(order.basic, snap.basic)
  Object.assign(order.compliance, snap.compliance)
  Object.assign(order.delivery, snap.delivery)
}

const scope = createAiScope({
  id: 'cloud-order',
  title: '企业级云资源与项目立项申请单',
  description: '包含基础信息、级联/远程部门、可编辑资源明细、条件合规配置与弹窗选负责人的复杂表单',
  readModelValue: readOrderFieldValue,
  writeModelValue: writeOrderFieldValue,
  snapshotModel: snapshotOrderFields,
  applyModelSnapshot: applyOrderFieldsSnapshot,
  reconcileAfterUndo: () => reconcileDependencies('undo', { silent: true }),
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

// Unified deterministic dependency reconciliation for option disabling, cascade clears, and hidden field cleanup
const DEPENDENCY_DRIVERS = [
  { ref: 'basic.env', get: () => order.basic.env },
  { ref: 'basic.region', get: () => order.basic.region },
  { ref: 'compliance.dataLevel', get: () => order.compliance.dataLevel },
  { ref: 'compliance.drLevel', get: () => order.compliance.drLevel },
  { ref: 'compliance.publicAccess', get: () => order.compliance.publicAccess },
  { ref: 'compliance.accessMode', get: () => order.compliance.accessMode },
  { ref: 'compliance.encryptionMode', get: () => order.compliance.encryptionMode },
  { ref: 'delivery.notifyStakeholders', get: () => order.delivery.notifyStakeholders },
  { ref: 'delivery.notifyChannel', get: () => order.delivery.notifyChannel }
]

function findDisabledOption(options, value) {
  if (value === '' || value === null || value === undefined) return null
  const found = options.find((opt) => opt.value === value)
  return found && found.disabled ? found : null
}

function reconcileDependencies(triggeredBy, { silent = false } = {}) {
  const localEvents = []
  const applyCascade = (refPath, currentVal, setter, nextVal, reason) => {
    if (Object.is(currentVal, nextVal)) return
    setter(nextVal)
    scope.clearFieldTouched(refPath)
    scope.fields.get(refPath)?.setError?.('')
    if (!silent) {
      scope.recordCascadeChange({
        ref: refPath,
        from: currentVal,
        to: nextVal,
        reason,
        triggeredBy
      })
      localEvents.push({ ref: refPath, reason })
    }
  }

  // 1. Region -> Department compatibility
  if (order.basic.departmentId) {
    const dept = ALL_DEPARTMENTS.find((d) => d.value === order.basic.departmentId)
    if (dept && dept.region !== order.basic.region) {
      applyCascade(
        'basic.departmentId',
        order.basic.departmentId,
        (v) => (order.basic.departmentId = v),
        '',
        '可用区已变更，原归属部门不在新可用区范围内，已自动清空'
      )
    }
  }

  // 2. Env === 'dev' -> disables publicAccess & L3/L4 dataLevel
  if (order.basic.env === 'dev') {
    if (order.compliance.publicAccess) {
      applyCascade(
        'compliance.publicAccess',
        order.compliance.publicAccess,
        (v) => (order.compliance.publicAccess = v),
        false,
        '开发环境仅限内网调试，已自动关闭公网访问'
      )
    }
    const disabledDataLevel = findDisabledOption(dataLevelOptions.value, order.compliance.dataLevel)
    if (disabledDataLevel) {
      applyCascade(
        'compliance.dataLevel',
        order.compliance.dataLevel,
        (v) => (order.compliance.dataLevel = v),
        '',
        `${disabledDataLevel.disabledReason}，已自动清空原数据分级`
      )
    }
  }

  // 3. Overseas cross-border filing
  if (!showCrossBorderFiling.value && order.compliance.crossBorderFiling) {
    applyCascade(
      'compliance.crossBorderFiling',
      order.compliance.crossBorderFiling,
      (v) => (order.compliance.crossBorderFiling = v),
      '',
      '已切回境内可用区，自动隐藏并清空跨境合规备案号'
    )
  }

  // 4. Production compliance chain (drLevel -> backupRegion, sla, approver)
  if (!showProdCompliance.value) {
    if (order.compliance.drLevel) {
      applyCascade(
        'compliance.drLevel',
        order.compliance.drLevel,
        (v) => (order.compliance.drLevel = v),
        '',
        '非生产环境自动隐藏并清空容灾等级'
      )
    }
    if (order.compliance.backupRegion) {
      applyCascade(
        'compliance.backupRegion',
        order.compliance.backupRegion,
        (v) => (order.compliance.backupRegion = v),
        '',
        '非生产环境自动隐藏并清空异地容灾备区'
      )
    }
    if (order.compliance.sla) {
      applyCascade(
        'compliance.sla',
        order.compliance.sla,
        (v) => (order.compliance.sla = v),
        '',
        '非生产环境自动隐藏并清空 SLA 目标'
      )
    }
    if (order.compliance.approver) {
      applyCascade(
        'compliance.approver',
        order.compliance.approver,
        (v) => (order.compliance.approver = v),
        '',
        '非生产环境自动隐藏并清空变更审批人'
      )
    }
  } else {
    const disabledDr = findDisabledOption(drLevelOptions.value, order.compliance.drLevel)
    if (disabledDr) {
      applyCascade(
        'compliance.drLevel',
        order.compliance.drLevel,
        (v) => (order.compliance.drLevel = v),
        '',
        `${disabledDr.disabledReason}，已自动清空容灾等级`
      )
    }
    if (!showBackupRegion.value && order.compliance.backupRegion) {
      applyCascade(
        'compliance.backupRegion',
        order.compliance.backupRegion,
        (v) => (order.compliance.backupRegion = v),
        '',
        '容灾等级不再为两地三中心双活，已自动清空异地容灾备区'
      )
    } else if (showBackupRegion.value) {
      const disabledBackup = findDisabledOption(
        backupRegionOptions.value,
        order.compliance.backupRegion
      )
      if (disabledBackup) {
        applyCascade(
          'compliance.backupRegion',
          order.compliance.backupRegion,
          (v) => (order.compliance.backupRegion = v),
          '',
          `${disabledBackup.disabledReason}，已自动清空异地容灾备区`
        )
      }
    }
    const disabledSla = findDisabledOption(slaOptions.value, order.compliance.sla)
    if (disabledSla) {
      applyCascade(
        'compliance.sla',
        order.compliance.sla,
        (v) => (order.compliance.sla = v),
        '',
        `${disabledSla.disabledReason}，已自动清空原 SLA 目标`
      )
    }
    const disabledApprover = findDisabledOption(approverOptions.value, order.compliance.approver)
    if (disabledApprover) {
      applyCascade(
        'compliance.approver',
        order.compliance.approver,
        (v) => (order.compliance.approver = v),
        '',
        `${disabledApprover.disabledReason}，已自动清空原审批人`
      )
    }
  }

  // 5. Data level -> encryptionMode -> kmsKeyArn & securityReviewTicket
  if (!showEncryptionMode.value) {
    if (order.compliance.encryptionMode) {
      applyCascade(
        'compliance.encryptionMode',
        order.compliance.encryptionMode,
        (v) => (order.compliance.encryptionMode = v),
        '',
        '数据分级无需强制加密配置，已自动清空数据加密方案'
      )
    }
    if (order.compliance.kmsKeyArn) {
      applyCascade(
        'compliance.kmsKeyArn',
        order.compliance.kmsKeyArn,
        (v) => (order.compliance.kmsKeyArn = v),
        '',
        '已自动清空自带密钥 Key ID'
      )
    }
  } else {
    const disabledEnc = findDisabledOption(
      encryptionModeOptions.value,
      order.compliance.encryptionMode
    )
    if (disabledEnc) {
      applyCascade(
        'compliance.encryptionMode',
        order.compliance.encryptionMode,
        (v) => (order.compliance.encryptionMode = v),
        '',
        `${disabledEnc.disabledReason}，已自动清空原加密方案`
      )
    }
    if (!showKmsKeyArn.value && order.compliance.kmsKeyArn) {
      applyCascade(
        'compliance.kmsKeyArn',
        order.compliance.kmsKeyArn,
        (v) => (order.compliance.kmsKeyArn = v),
        '',
        '加密方案不再为 BYOK/HSM，已自动清空自带密钥 Key ID'
      )
    }
  }

  if (!showSecurityReviewTicket.value && order.compliance.securityReviewTicket) {
    applyCascade(
      'compliance.securityReviewTicket',
      order.compliance.securityReviewTicket,
      (v) => (order.compliance.securityReviewTicket = v),
      '',
      '数据分级不再为 L4，已自动清空安全评审单号'
    )
  }

  // 6. Public access -> accessMode -> wafPolicy & cidrWhitelist
  if (!showPublicNetwork.value) {
    if (order.compliance.accessMode) {
      applyCascade(
        'compliance.accessMode',
        order.compliance.accessMode,
        (v) => (order.compliance.accessMode = v),
        '',
        '已关闭公网访问，自动清空公网接入方式'
      )
    }
    if (order.compliance.wafPolicy) {
      applyCascade(
        'compliance.wafPolicy',
        order.compliance.wafPolicy,
        (v) => (order.compliance.wafPolicy = v),
        '',
        '已关闭公网访问，自动清空 WAF 防护等级'
      )
    }
    if (order.compliance.cidrWhitelist) {
      applyCascade(
        'compliance.cidrWhitelist',
        order.compliance.cidrWhitelist,
        (v) => (order.compliance.cidrWhitelist = v),
        '',
        '已关闭公网访问，自动清空 CIDR 白名单'
      )
    }
  } else {
    const disabledAccess = findDisabledOption(accessModeOptions.value, order.compliance.accessMode)
    if (disabledAccess) {
      applyCascade(
        'compliance.accessMode',
        order.compliance.accessMode,
        (v) => (order.compliance.accessMode = v),
        '',
        `${disabledAccess.disabledReason}，已自动清空原公网接入方式`
      )
    }
    if (!showWafPolicy.value && order.compliance.wafPolicy) {
      applyCascade(
        'compliance.wafPolicy',
        order.compliance.wafPolicy,
        (v) => (order.compliance.wafPolicy = v),
        '',
        '公网接入方式不再为 ALB + WAF，已自动清空 WAF 防护等级'
      )
    } else if (showWafPolicy.value) {
      const disabledWaf = findDisabledOption(wafPolicyOptions.value, order.compliance.wafPolicy)
      if (disabledWaf) {
        applyCascade(
          'compliance.wafPolicy',
          order.compliance.wafPolicy,
          (v) => (order.compliance.wafPolicy = v),
          '',
          `${disabledWaf.disabledReason}，已自动清空原 WAF 防护等级`
        )
      }
    }
  }

  // 7. Delivery notifications -> notifyChannel -> webhookUrl
  if (!showNotifyChannel.value) {
    if (order.delivery.webhookUrl) {
      applyCascade(
        'delivery.webhookUrl',
        order.delivery.webhookUrl,
        (v) => (order.delivery.webhookUrl = v),
        '',
        '已关闭干系人通知，自动清空 Webhook 回调地址'
      )
    }
  } else if (!showWebhookUrl.value && order.delivery.webhookUrl) {
    applyCascade(
      'delivery.webhookUrl',
      order.delivery.webhookUrl,
      (v) => (order.delivery.webhookUrl = v),
      '',
      '通知渠道不再为自定义 Webhook，已自动清空回调地址'
    )
  }

  if (localEvents.length > 0) {
    cascadeNotices.value = localEvents
    pendingConfirmInfo.value = null
    const cascadedRefs = localEvents.map((item) => item.ref)
    nextTick(() => scope.clearValidate(cascadedRefs))
  }
}

watch(
  () => DEPENDENCY_DRIVERS.map((d) => d.get()),
  (nextVals, prevVals) => {
    const changed = DEPENDENCY_DRIVERS.filter((_, idx) => !Object.is(nextVals[idx], prevVals[idx])).map(
      (d) => d.ref
    )
    if (!changed.length) return
    reconcileDependencies(changed.join(', '))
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
  cascadeNotices.value = []
  scope.clearValidate()
  nextTick(() => scope.clearValidate())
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
        'compliance.dataLevel': 'L4',
        'compliance.publicAccess': true,
        'delivery.notes': '核心交易链路，需同城双活、专属加密与 ALB+WAF 白名单隔离'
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
        'compliance.approver': 'ap_lin',
        'compliance.encryptionMode': 'dedicated-kms',
        'compliance.securityReviewTicket': 'SEC-202601',
        'compliance.accessMode': 'alb-waf',
        'compliance.bandwidthMbps': 200,
        'compliance.cidrWhitelist': '10.20.0.0/16'
      }
    },
    {
      op: 'patch',
      values: {
        'compliance.wafPolicy': 'strict'
      }
    },
    {
      op: 'pickerApply',
      picker: 'owners',
      ids: ['u_101', 'u_102']
    }
  ]
}

const PRESET_MULTI_LEVEL_CASCADE = {
  scope: 'cloud-order',
  mode: 'stop_on_error',
  validateAfter: true,
  steps: [
    {
      op: 'patch',
      values: {
        'basic.projectName': '核心清算两地三中心升级',
        'basic.env': 'prod',
        'basic.region': 'cn-east-1',
        'basic.departmentId': 'dept_cn_east_1_25',
        'basic.launchDate': '2026-12-28',
        'basic.ownerEmail': 'clearing-sre@example.com',
        'compliance.dataLevel': 'L4',
        'compliance.publicAccess': false,
        'delivery.notifyStakeholders': true,
        'delivery.notifyChannel': 'webhook',
        'delivery.notes': '两地三中心双活 + BYOK 自带密钥 + Webhook 变更通知'
      }
    },
    {
      op: 'patch',
      values: {
        'compliance.drLevel': 'geo-active',
        'compliance.sla': '99.99',
        'compliance.approver': 'ap_zhao',
        'compliance.encryptionMode': 'byok-hsm',
        'compliance.securityReviewTicket': 'SEC-202609',
        'delivery.webhookUrl': 'https://hooks.example.com/ops/cloud-order'
      }
    },
    {
      op: 'patch',
      values: {
        'compliance.backupRegion': 'cn-north-1',
        'compliance.kmsKeyArn': 'kms:cn-east-1:clearing-hsm-01'
      }
    },
    {
      op: 'pickerApply',
      picker: 'owners',
      ids: ['u_102', 'u_108']
    }
  ]
}

const PROMPT_TASKS = [
  {
    id: 'prod-setup',
    label: '生产 L4 全量配置',
    prompt:
      '将项目设为「华东金融风控平台」，切到生产环境与 L4 核心数据并开启公网访问（联动禁用单可用区、99.9% SLA、EIP 与普通审批），补齐专属 KMS、安全评审单、ALB+严格 WAF、CIDR 及资源行并指派负责人',
    run: (stepDelayMs) =>
      invokeTool(BRIDGE_TOOL_NAMES.act, {
        ...PRESET_BATCH_FILL,
        stepDelayMs
      })
  },
  {
    id: 'geo-byok-cascade',
    label: '多级联动（双活+BYOK）',
    prompt:
      '配置生产 L4 两地三中心双活（二级展开异地备区并自动禁用当前主区）、BYOK 自带密钥（二级展开密钥 Key ID）与自定义 Webhook 通知（二级展开回调 URL）',
    run: (stepDelayMs) =>
      invokeTool(BRIDGE_TOOL_NAMES.act, {
        ...PRESET_MULTI_LEVEL_CASCADE,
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
    cascadeNotices.value = []
    pendingConfirmInfo.value = null
    nextTick(() => scope.clearValidate())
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
    await nextTick()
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
    await nextTick()
    const seqStart = performance.now()
    let seqCalls = 0
    let seqBytes = 0
    const seqSteps = []
    for (const step of PRESET_BATCH_FILL.steps) {
      if (step.op === 'patch' && step.values) {
        for (const [k, v] of Object.entries(step.values)) {
          seqSteps.push({ op: 'patch', values: { [k]: v } })
        }
      } else {
        seqSteps.push(step)
      }
    }
    seqSteps.push({ op: 'validate' })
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
      <h1 id="scene-title">复杂表单 AI 填充</h1>
      <p class="runtime-status" :class="{ 'is-connected': ready }" role="status">
        <span class="status-dot" aria-hidden="true"></span>
        {{ ready ? 'WebMCP 已就绪' : '等待工具注册…' }}
      </p>
    </div>

    <div class="scene-split">
      <section class="panel canvas-panel" aria-labelledby="canvas-title">
        <div class="panel-heading form-panel-heading">
          <h2 id="canvas-title">云资源与项目立项申请单</h2>
          <div class="form-canvas-toolbar">
            <span class="cost-text" data-testid="monthly-cost"
              >预估月费 ¥{{ estimatedMonthlyCost.toLocaleString() }}</span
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
          <div
            v-if="cascadeNotices.length"
            class="cascade-banner"
            data-testid="cascade-banner"
            role="status"
          >
            <div class="cascade-banner-content">
              <strong>表单联动更新：</strong>
              <span>{{ cascadeNotices.map((item) => item.reason).join('；') }}</span>
            </div>
            <button type="button" class="text-button" @click="cascadeNotices = []">知道了</button>
          </div>

          <AiForm :ai-scope="scope" :model="order" :rules="rules" label-position="top">
            <div class="form-section">
              <h3 class="form-section-title">基础信息</h3>
              <div class="form-grid-2">
                <AiFormItem prop="basic.projectName" label="项目名称" ai-hint="立项业务名称">
                  <AiInput v-model="order.basic.projectName" placeholder="例如：华东金融风控平台" />
                </AiFormItem>
                <AiFormItem
                  prop="basic.env"
                  label="部署环境"
                  ai-hint="dev 会禁用公网访问和 L3/L4 数据分级；prod 会展开容灾、SLA 与审批人"
                  :affects="[
                    'compliance.publicAccess',
                    'compliance.dataLevel',
                    'compliance.drLevel',
                    'compliance.sla',
                    'compliance.approver'
                  ]"
                >
                  <AiRadioGroup v-model="order.basic.env" :options="ENV_OPTIONS" />
                </AiFormItem>
                <AiFormItem
                  prop="basic.region"
                  label="可用区"
                  ai-hint="切换可用区会联动部门范围与双活备区可选性；选择海外区会展开跨境备案并禁用两地三中心双活"
                  :affects="[
                    'basic.departmentId',
                    'compliance.drLevel',
                    'compliance.backupRegion',
                    'compliance.crossBorderFiling'
                  ]"
                >
                  <AiSelect v-model="order.basic.region" :options="REGION_OPTIONS" />
                </AiFormItem>
                <AiFormItem
                  prop="basic.departmentId"
                  label="归属部门"
                  ai-hint="随可用区动态过滤，请先用 ui_query(options) 检索"
                  :depends-on="['basic.region']"
                >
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
                  <span class="picker-label">项目负责人</span>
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
                  选择负责人
                </button>
              </div>
            </div>

            <div class="form-section">
              <div class="form-section-head">
                <h3 class="form-section-title">资源规格明细</h3>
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
                      <th>ID</th>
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

            <div class="form-section">
              <h3 class="form-section-title">网络与合规</h3>
              <div class="form-grid-2">
                <AiFormItem
                  prop="compliance.dataLevel"
                  label="数据安全分级"
                  ai-hint="L3/L4 会展开加密方案并限制公网接入方式；L4 额外展开安全评审单并禁用单可用区、99.9% SLA、平台 KMS 及普通审批"
                  :constraint-note="dataLevelConstraintNote"
                  :depends-on="['basic.env']"
                  :affects="[
                    'compliance.drLevel',
                    'compliance.sla',
                    'compliance.approver',
                    'compliance.encryptionMode',
                    'compliance.securityReviewTicket',
                    'compliance.accessMode',
                    'compliance.wafPolicy'
                  ]"
                >
                  <AiSelect v-model="order.compliance.dataLevel" :options="dataLevelOptions" />
                </AiFormItem>
                <AiFormItem
                  prop="compliance.publicAccess"
                  label="公网访问"
                  ai-hint="开启后展开公网接入方式、带宽与 CIDR 白名单；开发环境禁用"
                  :disabled-reason="publicAccessDisabledReason"
                  :depends-on="['basic.env']"
                  :affects="[
                    'compliance.accessMode',
                    'compliance.wafPolicy',
                    'compliance.bandwidthMbps',
                    'compliance.cidrWhitelist'
                  ]"
                >
                  <AiSwitch
                    v-model="order.compliance.publicAccess"
                    :disabled="publicAccessDisabled"
                  />
                </AiFormItem>

                <template v-if="showCrossBorderFiling">
                  <AiFormItem
                    prop="compliance.crossBorderFiling"
                    label="跨境合规备案号"
                    ai-hint="亚太海外可用区必填，格式如 CBF-202601"
                    :depends-on="['basic.region']"
                  >
                    <AiInput
                      v-model="order.compliance.crossBorderFiling"
                      placeholder="例如：CBF-202601"
                    />
                  </AiFormItem>
                </template>

                <template v-if="showProdCompliance">
                  <AiFormItem
                    prop="compliance.drLevel"
                    label="容灾等级"
                    ai-hint="选择 geo-active 将展开异地容灾备区；L4 禁用 single-az，海外区禁用 geo-active"
                    :constraint-note="drLevelConstraintNote"
                    :depends-on="['basic.env', 'basic.region', 'compliance.dataLevel']"
                    :affects="['compliance.backupRegion', 'compliance.sla']"
                  >
                    <AiSelect v-model="order.compliance.drLevel" :options="drLevelOptions" />
                  </AiFormItem>
                  <template v-if="showBackupRegion">
                    <AiFormItem
                      prop="compliance.backupRegion"
                      label="异地容灾备区"
                      ai-hint="两地三中心双活二级联动字段，不可与主可用区相同"
                      constraint-note="备区不可与当前主可用区相同，且仅支持境内可用区"
                      :depends-on="['basic.region', 'compliance.drLevel']"
                    >
                      <AiSelect
                        v-model="order.compliance.backupRegion"
                        :options="backupRegionOptions"
                      />
                    </AiFormItem>
                  </template>
                  <AiFormItem
                    prop="compliance.sla"
                    label="SLA 目标"
                    ai-hint="L4 禁用 99.9%；单可用区禁用 99.99%"
                    :constraint-note="slaConstraintNote"
                    :depends-on="['basic.env', 'compliance.dataLevel', 'compliance.drLevel']"
                  >
                    <AiRadioGroup v-model="order.compliance.sla" :options="slaOptions" />
                  </AiFormItem>
                  <AiFormItem
                    prop="compliance.approver"
                    label="变更审批人"
                    ai-hint="L4 核心数据仅允许信息安全负责人或云平台 VP 审批"
                    :constraint-note="approverConstraintNote"
                    :depends-on="['basic.env', 'compliance.dataLevel']"
                  >
                    <AiSelect v-model="order.compliance.approver" :options="approverOptions" />
                  </AiFormItem>
                </template>

                <template v-if="showEncryptionMode">
                  <AiFormItem
                    prop="compliance.encryptionMode"
                    label="数据加密方案"
                    ai-hint="L3/L4 必填；L4 禁用 platform-kms；选择 byok-hsm 将二级展开自带密钥 Key ID"
                    :constraint-note="encryptionConstraintNote"
                    :depends-on="['compliance.dataLevel']"
                    :affects="['compliance.kmsKeyArn']"
                  >
                    <AiSelect
                      v-model="order.compliance.encryptionMode"
                      :options="encryptionModeOptions"
                    />
                  </AiFormItem>
                  <template v-if="showKmsKeyArn">
                    <AiFormItem
                      prop="compliance.kmsKeyArn"
                      label="自带密钥 Key ID"
                      ai-hint="BYOK/HSM 二级联动字段，格式如 kms:cn-east-1:fin-key-01"
                      :depends-on="['compliance.encryptionMode']"
                    >
                      <AiInput
                        v-model="order.compliance.kmsKeyArn"
                        placeholder="例如：kms:cn-east-1:fin-key-01"
                      />
                    </AiFormItem>
                  </template>
                </template>

                <template v-if="showSecurityReviewTicket">
                  <AiFormItem
                    prop="compliance.securityReviewTicket"
                    label="安全评审单号"
                    ai-hint="L4 核心数据必填，格式如 SEC-202601"
                    :depends-on="['compliance.dataLevel']"
                  >
                    <AiInput
                      v-model="order.compliance.securityReviewTicket"
                      placeholder="例如：SEC-202601"
                    />
                  </AiFormItem>
                </template>

                <template v-if="showPublicNetwork">
                  <AiFormItem
                    prop="compliance.accessMode"
                    label="公网接入方式"
                    ai-hint="L3/L4 禁用 eip 直连；选择 alb-waf 将二级展开 WAF 防护等级"
                    :constraint-note="accessModeConstraintNote"
                    :depends-on="['compliance.publicAccess', 'compliance.dataLevel']"
                    :affects="['compliance.wafPolicy']"
                  >
                    <AiSelect v-model="order.compliance.accessMode" :options="accessModeOptions" />
                  </AiFormItem>
                  <template v-if="showWafPolicy">
                    <AiFormItem
                      prop="compliance.wafPolicy"
                      label="WAF 防护等级"
                      ai-hint="ALB + WAF 二级联动字段；L4 仅允许金融级严格防护（strict）"
                      :constraint-note="wafPolicyConstraintNote"
                      :depends-on="['compliance.accessMode', 'compliance.dataLevel']"
                    >
                      <AiRadioGroup
                        v-model="order.compliance.wafPolicy"
                        :options="wafPolicyOptions"
                      />
                    </AiFormItem>
                  </template>
                  <AiFormItem
                    prop="compliance.bandwidthMbps"
                    label="公网带宽 (Mbps)"
                    :depends-on="['compliance.publicAccess']"
                  >
                    <AiNumeric
                      v-model="order.compliance.bandwidthMbps"
                      :min="1"
                      :max="1000"
                      :step="10"
                    />
                  </AiFormItem>
                  <AiFormItem
                    prop="compliance.cidrWhitelist"
                    label="CIDR 白名单"
                    :depends-on="['compliance.publicAccess']"
                  >
                    <AiInput
                      v-model="order.compliance.cidrWhitelist"
                      placeholder="例如：10.20.0.0/16"
                    />
                  </AiFormItem>
                </template>
              </div>
            </div>

            <div class="form-section">
              <h3 class="form-section-title">交付说明</h3>
              <div class="form-grid-2">
                <AiFormItem prop="delivery.notes" label="业务备注">
                  <AiInput
                    v-model="order.delivery.notes"
                    type="textarea"
                    :rows="2"
                    placeholder="补充架构或上线窗口说明"
                  />
                </AiFormItem>
                <AiFormItem
                  prop="delivery.notifyStakeholders"
                  label="同步通知干系人"
                  ai-hint="开启后展开通知渠道，选择 webhook 将二级展开回调地址"
                  :affects="['delivery.notifyChannel', 'delivery.webhookUrl']"
                >
                  <AiSwitch v-model="order.delivery.notifyStakeholders" />
                </AiFormItem>
                <template v-if="showNotifyChannel">
                  <AiFormItem
                    prop="delivery.notifyChannel"
                    label="通知渠道"
                    ai-hint="选择 webhook 将展开 Webhook 回调地址必填项"
                    :depends-on="['delivery.notifyStakeholders']"
                    :affects="['delivery.webhookUrl']"
                  >
                    <AiSelect
                      v-model="order.delivery.notifyChannel"
                      :options="NOTIFY_CHANNEL_OPTIONS"
                    />
                  </AiFormItem>
                  <template v-if="showWebhookUrl">
                    <AiFormItem
                      prop="delivery.webhookUrl"
                      label="Webhook 回调地址"
                      ai-hint="必须以 https:// 开头"
                      :depends-on="['delivery.notifyChannel']"
                    >
                      <AiInput
                        v-model="order.delivery.webhookUrl"
                        placeholder="https://hooks.example.com/ops/cloud-order"
                      />
                    </AiFormItem>
                  </template>
                </template>
              </div>
            </div>
          </AiForm>

          <div v-if="pendingConfirmInfo" class="confirm-banner" data-testid="confirm-banner">
            <div>
              <strong>待确认提交：</strong><code>{{ pendingConfirmInfo.action }}</code>
              （rev {{ pendingConfirmInfo.dataRevision }}）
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
            已提交 <code>{{ submitHistory[0].orderId }}</code> · {{ submitHistory[0].projectName }}
            （共 {{ submitHistory.length }} 次提交）
          </div>
        </div>
      </section>

      <section class="panel mcp-panel" aria-labelledby="command-title" :aria-busy="busy">
        <div class="panel-heading">
          <h2 id="command-title">WebMCP 工具</h2>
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
                <span>逐步演示</span>
              </label>
            </div>
            <div class="ai-prompt-input-row">
              <div class="ai-prompt-preview" data-testid="prompt-preview">
                {{ currentPromptTask.prompt }}
              </div>
              <button
                type="button"
                class="primary-button send-button"
                data-testid="prompt-send-btn"
                :disabled="!ready || busy"
                @click="handleSendPromptTask"
              >
                {{ busy ? '执行中…' : 'Send' }}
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
                执行第
                <strong>{{ scope.activeTarget.value.current }}/{{ scope.activeTarget.value.total }}</strong>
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
                检索部门
              </button>
              <button
                type="button"
                class="action-button"
                @click="invokeTool(BRIDGE_TOOL_NAMES.act, PRESET_BATCH_FILL)"
              >
                一键批量填充生产立项
              </button>
              <button type="button" class="action-button" @click="runModalPickerWorkflow">
                弹窗选负责人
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
                严格匹配测试
              </button>
              <button
                type="button"
                class="action-button"
                @click="
                  invokeTool(BRIDGE_TOOL_NAMES.act, {
                    scope: 'cloud-order',
                    mode: 'stop_on_error',
                    steps: [
                      {
                        op: 'patch',
                        values: {
                          'basic.env': 'prod',
                          'compliance.dataLevel': 'L4'
                        }
                      },
                      {
                        op: 'patch',
                        values: {
                          'compliance.drLevel': 'single-az'
                        }
                      }
                    ]
                  })
                "
              >
                联动约束测试
              </button>
              <button type="button" class="action-button" @click="startNewSubmitIntent">
                提交申请（确认门禁）
              </button>
              <button type="button" class="action-button" @click="runControlledComparison">
                运行 Layer 1 受控对照
              </button>
            </div>

            <div class="editor-heading">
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
              <button type="button" class="primary-button" @click="invokeTool(activeToolName)">
                调用工具
              </button>
            </div>
            <label for="arguments" class="sr-only">工具参数</label>
            <textarea
              id="arguments"
              v-model="argumentsText"
              class="argument-editor"
              rows="6"
              spellcheck="false"
            ></textarea>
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
            </div>
            <pre data-testid="request">{{
              request ? JSON.stringify(request, null, 2) : '// 暂无请求'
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
                {{ copied || '复制' }}
              </button>
            </div>
            <pre data-testid="result">{{
              result ? JSON.stringify(result, null, 2) : '// 暂无返回'
            }}</pre>
          </div>
        </div>
      </section>
    </div>

    <section v-if="comparisonReport" class="panel comparison-panel" data-testid="comparison-report">
      <div class="panel-heading">
        <h2>Layer 1 效率对照</h2>
      </div>
      <div class="comparison-body">
        <div class="comparison-grid">
          <div class="metric-card">
            <span class="metric-label">Bridge 工具 / 文档总工具</span>
            <strong>{{ comparisonReport.bridgeToolCount }} / {{ comparisonReport.totalRegisteredToolsInDoc }}</strong>
            <span class="metric-sub">Schema {{ comparisonReport.bridgeSchemaBytes }} B</span>
          </div>
          <div class="metric-card is-highlight">
            <span class="metric-label">区域批量模式</span>
            <strong>{{ comparisonReport.batchCalls }} 次调用 · {{ comparisonReport.batchDurationMs }} ms</strong>
            <span class="metric-sub">载荷 {{ comparisonReport.batchPayloadBytes }} B</span>
          </div>
          <div class="metric-card">
            <span class="metric-label">逐字段顺序模式</span>
            <strong>{{ comparisonReport.sequentialCalls }} 次调用 · {{ comparisonReport.sequentialDurationMs }} ms</strong>
            <span class="metric-sub">载荷 {{ comparisonReport.sequentialPayloadBytes }} B</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Paginated searchable modal picker dialog -->
    <TinyDialogBox
      v-model:visible="ownerDialogVisible"
      title="选择项目负责人"
      width="600px"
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
          <span class="muted-meta">已选 {{ ownerDraftIds.length }} 人</span>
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
          <span class="muted-meta">{{ ownerPage }} / {{ ownerTotalPages }}（共 {{ filteredOwners.length }} 人）</span>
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
  </section>
</template>
