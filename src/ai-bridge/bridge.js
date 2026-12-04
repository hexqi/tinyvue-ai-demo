import { nextTick } from 'vue'

export const AI_SCOPE_KEY = Symbol('tinyvue-ai-scope')
export const AI_FIELD_META_KEY = Symbol('tinyvue-ai-field-meta')

export const BRIDGE_TOOL_NAMES = Object.freeze({
  snapshot: 'ui_snapshot',
  act: 'ui_act',
  query: 'ui_query'
})

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  return stableStringify(a) === stableStringify(b)
}

function cloneSafe(val) {
  if (val === undefined) return undefined
  if (val === null || typeof val !== 'object') return val
  try {
    return JSON.parse(JSON.stringify(val))
  } catch {
    return val
  }
}

function makeTextResponse(payload, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text: JSON.stringify(payload) }]
  }
}

function serializeOption(o) {
  return {
    value: o.value,
    label: o.label,
    ...(o.disabled ? { disabled: true } : {}),
    ...(o.disabled && o.disabledReason ? { disabledReason: o.disabledReason } : {})
  }
}

function serializeFieldEntry(field, includeOptionsLimit = 12) {
  const value = field.getValue()
  const errorMsg = field.getError?.() || ''
  const writable = Boolean(field.isWritable())
  const hint = field.getHint?.() || field.aiHint || ''
  const disabledReason = !writable ? field.getDisabledReason?.() || '' : ''
  const dependsOn = field.getDependsOn?.() || []
  const affects = field.getAffects?.() || []

  const entry = {
    ref: field.ref,
    type: field.type,
    label: field.label,
    value: cloneSafe(value),
    writable,
    required: Boolean(field.isRequired?.()),
    ...(disabledReason ? { disabledReason } : {}),
    ...(errorMsg ? { error: errorMsg } : {}),
    ...(hint ? { hint } : {}),
    ...(dependsOn.length ? { dependsOn: [...dependsOn] } : {}),
    ...(affects.length ? { affects: [...affects] } : {})
  }

  if (field.choiceSource) {
    const meta = field.choiceSource.getMeta()
    entry.searchable = true
    entry.optionCount = meta.total
    entry.optionsVersion = meta.optionsVersion
    entry.context = meta.context
    entry.queries = ['options']
  } else if (field.getOptions) {
    const opts = field.getOptions() || []
    if (opts.length <= includeOptionsLimit) {
      entry.options = opts.map(serializeOption)
    } else {
      entry.optionCount = opts.length
      entry.searchable = true
      entry.queries = ['options']
    }
  }

  return entry
}

function computeFieldConstraintSignature(field) {
  const writable = Boolean(field.isWritable())
  const sig = {
    writable,
    required: Boolean(field.isRequired?.()),
    disabledReason: !writable ? field.getDisabledReason?.() || '' : ''
  }
  if (field.choiceSource) {
    const meta = field.choiceSource.getMeta()
    sig.choiceMeta = {
      context: meta.context,
      optionsVersion: meta.optionsVersion,
      total: meta.total
    }
  } else if (field.getOptions) {
    const opts = field.getOptions() || []
    sig.options = opts.map(serializeOption)
  }
  return stableStringify(sig)
}

function hashArgs(args) {
  const str = stableStringify(args)
  let h = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `h_${(h >>> 0).toString(16)}`
}

function pauseForVisualStep(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function raceTimeout(promise, timeoutMs, code = 'OP_TIMEOUT') {
  let timer = null
  try {
    const value = await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(code)
          err.isTimeout = true
          err.timeoutCode = code
          reject(err)
        }, timeoutMs)
      })
    ])
    return { timedOut: false, value }
  } catch (err) {
    if (err?.isTimeout) return { timedOut: true, value: undefined }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

class UiAgentBridge {
  constructor() {
    this.scopes = new Map()
    this.registered = false
    this.controllers = []
    this.queueTail = Promise.resolve()
    this.nextInstanceSeq = 1
    this.nextOpSeq = 1
    this.queuedActs = new Map()
    this.activeActs = new Map()
    this.abortedOpIds = new Set()
  }

  recordAbortedOpId(opId) {
    if (!opId) return
    this.abortedOpIds.add(opId)
    if (this.abortedOpIds.size > 200) {
      const oldest = this.abortedOpIds.values().next().value
      if (oldest) this.abortedOpIds.delete(oldest)
    }
  }

  abortAct(opId) {
    if (!opId) return false
    this.recordAbortedOpId(opId)
    let hit = false
    const queued = this.queuedActs.get(opId)
    if (queued) {
      queued.aborted = true
      hit = true
    }
    const active = this.activeActs.get(opId)
    if (active) {
      active.controller.abort()
      if (active.scope.currentGeneration === active.gen) {
        active.scope.currentGeneration += 1
      }
      hit = true
    }
    return hit
  }

  allocateInstanceId(scopeId) {
    return `${scopeId}#${this.nextInstanceSeq++}`
  }

  registerScope(scope) {
    this.scopes.set(scope.id, scope)
    this.ensureToolsRegistered()
    return () => {
      const current = this.scopes.get(scope.id)
      if (current && current.instanceId === scope.instanceId) {
        scope.currentGeneration += 1
        this.scopes.delete(scope.id)
      }
    }
  }

  getActiveScopes() {
    return [...this.scopes.values()].filter((s) => s.active.value)
  }

  resolveScope(scopeId) {
    if (scopeId) return this.scopes.get(scopeId) || null
    const active = this.getActiveScopes()
    return active.length === 1 ? active[0] : active[0] || null
  }

  ensureToolsRegistered() {
    if (this.registered) return
    if (typeof document === 'undefined' || !document.modelContext) return

    const tools = [
      {
        name: BRIDGE_TOOL_NAMES.snapshot,
        title: BRIDGE_TOOL_NAMES.snapshot,
        description:
          '读取当前活跃页面或指定业务区域的紧凑语义快照（字段、可写性与禁用原因、依赖关系 dependsOn/affects、当前值、小枚举选项及不可选原因、集合明细、弹窗状态、版本号与校验错误）。',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            scope: { type: 'string', description: '业务区域 ID，省略时默认读取当前活跃区域' },
            detail: {
              type: 'string',
              enum: ['compact', 'full'],
              description: '快照详细程度，默认 compact'
            },
            onlyInvalid: { type: 'boolean', description: '仅返回存在校验错误的字段' },
            includeOptionsLimit: {
              type: 'integer',
              minimum: 0,
              maximum: 50,
              description: '内联返回选项的最大数量，默认 12'
            },
            includeInactiveSummary: {
              type: 'boolean',
              description: '是否附带非活跃缓存区域的只读摘要'
            }
          }
        },
        execute: async (args = {}) => this.handleSnapshot(args)
      },
      {
        name: BRIDGE_TOOL_NAMES.act,
        title: BRIDGE_TOOL_NAMES.act,
        description:
          '按序执行批量字段补丁、动态集合行操作、弹窗选择与表单校验/提交动作。默认失败即停（stop_on_error），内置异步稳定态等待、代次隔离与字段级明细返回；返回内容含动态新增字段结构（appearedFieldSchemas）、约束变化（changedFields）及联动清空记录（cascadeChanges）。',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['steps'],
          properties: {
            scope: { type: 'string', description: '业务区域 ID，省略时使用当前活跃区域' },
            opId: { type: 'string', description: '操作唯一标识，用于日志追踪与提交幂等去重' },
            expectedDataRevision: {
              type: 'integer',
              description: '乐观锁：期望的业务数据版本号'
            },
            expectedSchemaRevision: {
              type: 'integer',
              description: '乐观锁：期望的结构/条件版本号'
            },
            mode: {
              type: 'string',
              enum: ['stop_on_error', 'continue_independent'],
              description: '失败控制模式：默认 stop_on_error（有序失败即停）'
            },
            timeoutMs: {
              type: 'integer',
              minimum: 20,
              maximum: 30000,
              description: '单步异步等待超时毫秒数，默认 5000'
            },
            stepDelayMs: {
              type: 'integer',
              minimum: 0,
              maximum: 2000,
              description: '可视化逐步演示间隔（毫秒），默认 0 为极速批量执行'
            },
            validateAfter: { type: 'boolean', description: '执行完成后是否自动触发整表校验' },
            confirmationToken: { type: 'string', description: '高危动作二次确认凭据' },
            steps: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                required: ['op'],
                properties: {
                  op: {
                    type: 'string',
                    enum: [
                      'patch',
                      'addRow',
                      'updateRow',
                      'removeRow',
                      'validate',
                      'reset',
                      'submit',
                      'pickerOpen',
                      'pickerSelect',
                      'pickerConfirm',
                      'pickerCancel',
                      'pickerApply'
                    ]
                  },
                  values: { type: 'object', description: 'patch 动作的字段键值对（仅限当前可见独立字段）' },
                  optionsVersions: {
                    type: 'object',
                    description: '可选：按字段传入期望的 optionsVersion 进行版本核验'
                  },
                  collection: { type: 'string', description: '集合 ID，如 resources' },
                  rowId: { type: 'string', description: '集合行稳定 rowId' },
                  value: { type: 'object', description: 'addRow / updateRow 的行数据' },
                  picker: { type: 'string', description: '弹窗选择器 ID，如 owners' },
                  sessionId: { type: 'string', description: '弹窗打开会话 ID（select/confirm/cancel 必填）' },
                  ids: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'pickerSelect / pickerApply 的目标实体 ID 列表'
                  },
                  refs: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'validate 指定校验的字段路径列表'
                  },
                  confirmationToken: { type: 'string', description: '步骤级高危确认凭据' }
                }
              }
            }
          }
        },
        execute: async (args = {}) => this.enqueueAct(args)
      },
      {
        name: BRIDGE_TOOL_NAMES.query,
        title: BRIDGE_TOOL_NAMES.query,
        description:
          '按需执行受限命名查询：options（检索大列表/远程/级联选项）、pickerSearch（分页检索弹窗实体表格）、fieldDetails（获取字段声明式规则与说明）。',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['query'],
          properties: {
            scope: { type: 'string', description: '业务区域 ID，省略时使用当前活跃区域' },
            query: {
              type: 'string',
              enum: ['options', 'pickerSearch', 'fieldDetails'],
              description: '受限查询类型'
            },
            ref: { type: 'string', description: '字段路径（options / fieldDetails 必填）' },
            picker: { type: 'string', description: '弹窗选择器 ID（pickerSearch 必填）' },
            keyword: { type: 'string', description: '搜索关键词' },
            page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
            pageSize: { type: 'integer', minimum: 1, maximum: 50, description: '每页条数，默认 10' }
          }
        },
        execute: async (args = {}) => this.handleQuery(args)
      }
    ]

    for (const tool of tools) {
      const controller = new AbortController()
      this.controllers.push(controller)
      const registration = document.modelContext.registerTool(tool, { signal: controller.signal })
      Promise.resolve(registration).catch((err) => {
        if (!controller.signal.aborted) {
          console.error(`[TinyVue AI Bridge] Failed to register ${tool.name}`, err)
        }
      })
    }
    this.registered = true
  }

  enqueueAct(args) {
    const safeArgs = args && typeof args === 'object' ? args : {}
    const opId = safeArgs.opId || `op_${this.nextOpSeq++}`
    const normalizedArgs = { ...safeArgs, opId }
    const preAborted = this.abortedOpIds.has(opId)
    const queueEntry = { aborted: preAborted }
    this.queuedActs.set(opId, queueEntry)

    const makeAbortedBeforeStart = () => {
      this.abortedOpIds.delete(opId)
      const steps = Array.isArray(normalizedArgs.steps) ? normalizedArgs.steps : []
      return makeTextResponse(
        {
          status: 'aborted',
          abortedReason: 'aborted_before_start',
          scope: normalizedArgs.scope || null,
          opId,
          appliedSteps: [],
          skippedSteps: steps.map((step, idx) => ({
            stepIndex: idx,
            op: step?.op || 'unknown',
            reason: 'aborted_before_start'
          }))
        },
        true
      )
    }

    const run = () => {
      this.queuedActs.delete(opId)
      if (queueEntry.aborted || this.abortedOpIds.has(opId)) {
        return makeAbortedBeforeStart()
      }
      return this.handleAct(normalizedArgs)
    }
    const resultPromise = this.queueTail.then(run, run)
    this.queueTail = resultPromise.catch(() => {})
    return resultPromise
  }

  async handleSnapshot(args = {}) {
    const includeOptionsLimit =
      typeof args.includeOptionsLimit === 'number' ? args.includeOptionsLimit : 12
    const onlyInvalid = Boolean(args.onlyInvalid)
    const includeInactiveSummary = Boolean(args.includeInactiveSummary)

    const scope = this.resolveScope(args.scope)
    if (!scope) {
      return makeTextResponse(
        {
          status: 'error',
          code: 'scope_not_found',
          message: args.scope ? `未找到业务区域：${args.scope}` : '当前没有活跃的业务区域'
        },
        true
      )
    }

    if (!scope.active.value) {
      return makeTextResponse(
        {
          status: 'error',
          code: 'scope_inactive',
          scope: scope.id,
          message: `业务区域 ${scope.id} 当前处于非活跃（缓存）状态，无法读取可写快照`
        },
        true
      )
    }

    const fields = []
    let filledCount = 0
    let invalidCount = 0

    for (const field of scope.fields.values()) {
      const value = field.getValue()
      const hasValue =
        value !== '' &&
        value !== null &&
        value !== undefined &&
        (!Array.isArray(value) || value.length > 0)
      if (hasValue) filledCount += 1

      const errorMsg = field.getError?.() || ''
      if (errorMsg) invalidCount += 1
      if (onlyInvalid && !errorMsg) continue

      fields.push(serializeFieldEntry(field, includeOptionsLimit))
    }

    const collections = {}
    for (const [colId, col] of scope.collections.entries()) {
      const rows = col.rows() || []
      collections[colId] = {
        rowCount: rows.length,
        columns: col.columns.map((c) => ({
          field: c.field,
          label: c.label,
          type: c.type,
          ...(c.options ? { options: c.options } : {}),
          ...(c.min !== undefined ? { min: c.min } : {}),
          ...(c.max !== undefined ? { max: c.max } : {})
        })),
        rows: rows.map((r) => ({
          rowId: col.rowKey(r),
          ...cloneSafe(r)
        }))
      }
    }

    const pickers = {}
    for (const [pickerId, p] of scope.pickers.entries()) {
      pickers[pickerId] = {
        title: p.title,
        visible: Boolean(p.visible()),
        sessionId: p.getSessionId(),
        confirmedSelection: cloneSafe(p.getConfirmedSelection()),
        ...(p.visible() ? { draftSelection: cloneSafe(p.getDraftSelection()) } : {}),
        queries: ['pickerSearch'],
        actions: p.visible()
          ? ['pickerSelect', 'pickerConfirm', 'pickerCancel']
          : ['pickerOpen', 'pickerApply']
      }
    }

    const extra = scope.extendSnapshot ? scope.extendSnapshot() : {}

    const payload = {
      status: 'ok',
      scope: scope.id,
      title: scope.title,
      active: true,
      instanceId: scope.instanceId,
      dataRevision: scope.dataRevision.value,
      schemaRevision: scope.schemaRevision.value,
      summary: {
        totalFields: scope.fields.size,
        filledFields: filledCount,
        invalidFields: invalidCount,
        collectionCount: scope.collections.size,
        pickerCount: scope.pickers.size
      },
      fields,
      collections,
      pickers,
      ...extra,
      actions: [
        'patch',
        ...(scope.collections.size ? ['addRow', 'updateRow', 'removeRow'] : []),
        ...(scope.pickers.size
          ? ['pickerOpen', 'pickerSelect', 'pickerConfirm', 'pickerCancel', 'pickerApply']
          : []),
        'validate',
        'reset',
        ...(scope.actions.has('submit') ? ['submit'] : [])
      ]
    }

    if (includeInactiveSummary) {
      payload.inactiveScopes = [...this.scopes.values()]
        .filter((s) => !s.active.value)
        .map((s) => ({ scope: s.id, title: s.title, active: false }))
    }

    return makeTextResponse(payload)
  }

  async handleQuery(args = {}) {
    const scope = this.resolveScope(args.scope)
    if (!scope) {
      return makeTextResponse(
        { status: 'error', code: 'scope_not_found', message: '未找到可用业务区域' },
        true
      )
    }
    if (!scope.active.value) {
      return makeTextResponse(
        {
          status: 'error',
          code: 'scope_inactive',
          scope: scope.id,
          message: `业务区域 ${scope.id} 当前处于非活跃（缓存）状态`
        },
        true
      )
    }

    const page = typeof args.page === 'number' && args.page >= 1 ? args.page : 1
    const pageSize =
      typeof args.pageSize === 'number' && args.pageSize >= 1 ? Math.min(args.pageSize, 50) : 10
    const keyword = typeof args.keyword === 'string' ? args.keyword.trim() : ''

    if (args.query === 'options') {
      if (!args.ref) {
        return makeTextResponse(
          { status: 'error', code: 'invalid_args', message: 'options 查询必须提供 ref 字段路径' },
          true
        )
      }
      const field = scope.fields.get(args.ref)
      if (!field) {
        return makeTextResponse(
          { status: 'error', code: 'field_not_found', ref: args.ref, message: `字段不存在或当前未可见：${args.ref}` },
          true
        )
      }
      if (field.choiceSource) {
        const res = await field.choiceSource.search({ keyword, page, pageSize })
        if (!scope.active.value) {
          return makeTextResponse(
            { status: 'error', code: 'scope_inactive', scope: scope.id, message: '查询期间场景已切换为非活跃态' },
            true
          )
        }
        return makeTextResponse({
          status: 'ok',
          scope: scope.id,
          ref: args.ref,
          ...res
        })
      }
      if (field.getOptions) {
        const all = field.getOptions() || []
        const filtered = keyword
          ? all.filter(
              (o) =>
                String(o.label).toLowerCase().includes(keyword.toLowerCase()) ||
                String(o.value).toLowerCase().includes(keyword.toLowerCase())
            )
          : all
        const start = (page - 1) * pageSize
        const items = filtered.slice(start, start + pageSize).map(serializeOption)
        return makeTextResponse({
          status: 'ok',
          scope: scope.id,
          ref: args.ref,
          items,
          total: filtered.length,
          page,
          pageSize,
          hasMore: start + items.length < filtered.length
        })
      }
      return makeTextResponse(
        { status: 'error', code: 'no_options', ref: args.ref, message: `字段 ${args.ref} 不包含选项列表` },
        true
      )
    }

    if (args.query === 'pickerSearch') {
      if (!args.picker) {
        return makeTextResponse(
          { status: 'error', code: 'invalid_args', message: 'pickerSearch 必须提供 picker ID' },
          true
        )
      }
      const p = scope.pickers.get(args.picker)
      if (!p) {
        return makeTextResponse(
          { status: 'error', code: 'picker_not_found', picker: args.picker, message: `未找到选择器：${args.picker}` },
          true
        )
      }
      const res = await p.picker.search({ keyword, page, pageSize })
      if (!scope.active.value) {
        return makeTextResponse(
          { status: 'error', code: 'scope_inactive', scope: scope.id, message: '查询期间场景已切换为非活跃态' },
          true
        )
      }
      return makeTextResponse({
        status: 'ok',
        scope: scope.id,
        picker: args.picker,
        visible: Boolean(p.visible()),
        sessionId: p.getSessionId(),
        ...res
      })
    }

    if (args.query === 'fieldDetails') {
      if (!args.ref) {
        return makeTextResponse(
          { status: 'error', code: 'invalid_args', message: 'fieldDetails 必须提供 ref 字段路径' },
          true
        )
      }
      const field = scope.fields.get(args.ref)
      if (!field) {
        return makeTextResponse(
          { status: 'error', code: 'field_not_found', ref: args.ref, message: `字段不存在或当前未可见：${args.ref}` },
          true
        )
      }
      const rawRules = field.getRules?.() || []
      const declarativeRules = []
      let hasOpaqueValidator = Boolean(field.hasOpaqueValidator)
      for (const r of rawRules) {
        if (typeof r.validator === 'function') {
          hasOpaqueValidator = true
          declarativeRules.push({
            type: 'custom',
            description: r.aiDescription || r.message || '包含自定义校验逻辑（不可静态反推）'
          })
        } else {
          const { validator, ...rest } = r
          declarativeRules.push(cloneSafe(rest))
        }
      }
      const writable = Boolean(field.isWritable())
      const disabledReason = !writable ? field.getDisabledReason?.() || '' : ''
      const dependsOn = field.getDependsOn?.() || []
      const affects = field.getAffects?.() || []
      const rawOptions = !field.choiceSource && field.getOptions ? field.getOptions() || [] : null
      return makeTextResponse({
        status: 'ok',
        scope: scope.id,
        ref: field.ref,
        label: field.label,
        type: field.type,
        writable,
        ...(disabledReason ? { disabledReason } : {}),
        required: Boolean(field.isRequired?.()),
        hint: field.getHint?.() || field.aiHint || '',
        ...(dependsOn.length ? { dependsOn: [...dependsOn] } : {}),
        ...(affects.length ? { affects: [...affects] } : {}),
        ...(rawOptions && rawOptions.length <= 50 ? { options: rawOptions.map(serializeOption) } : {}),
        declarativeRules,
        hasOpaqueValidator
      })
    }

    return makeTextResponse(
      { status: 'error', code: 'unknown_query', message: `不支持的查询类型：${args.query}` },
      true
    )
  }

  async waitWithTimeout(scope, timeoutMs, signal) {
    const waitPromise = (async () => {
      await nextTick()
      if (scope.waitUntilSettled) {
        await scope.waitUntilSettled({ timeoutMs, signal })
      }
      await nextTick()
    })()
    const res = await raceTimeout(waitPromise, timeoutMs, 'SETTLE_TIMEOUT')
    return { settled: !res.timedOut, timedOut: res.timedOut }
  }

  checkActiveCheckpoint(scope, instanceId, gen) {
    if (!scope.active.value || scope.instanceId !== instanceId) {
      scope.currentGeneration += 1
      return { ok: false, reason: 'scope_inactive' }
    }
    if (scope.currentGeneration !== gen) {
      return { ok: false, reason: 'generation_superseded' }
    }
    return { ok: true }
  }

  async handleAct(args = {}) {
    const startTime = performance.now()
    const scope = this.resolveScope(args.scope)
    if (!scope) {
      return makeTextResponse(
        { status: 'error', code: 'scope_not_found', message: '未找到可用业务区域' },
        true
      )
    }

    // Checkpoint 1: on dequeue
    if (!scope.active.value) {
      return makeTextResponse(
        {
          status: 'aborted',
          abortedReason: 'scope_inactive',
          scope: scope.id,
          message: `业务区域 ${scope.id} 当前处于非活跃（缓存）状态，拒绝执行`
        },
        true
      )
    }

    if (!Array.isArray(args.steps) || args.steps.length === 0) {
      return makeTextResponse(
        { status: 'error', code: 'invalid_args', message: 'steps 必须为非空数组' },
        true
      )
    }

    const opId = args.opId || `op_${Date.now()}_${this.nextOpSeq++}`
    const mode = args.mode === 'continue_independent' ? 'continue_independent' : 'stop_on_error'
    const timeoutMs = typeof args.timeoutMs === 'number' ? args.timeoutMs : 5000
    const stepDelayMs =
      typeof args.stepDelayMs === 'number' && args.stepDelayMs > 0
        ? Math.min(args.stepDelayMs, 2000)
        : 0
    const totalVisualOps = args.steps.reduce((sum, s) => {
      if (s.op === 'patch' && s.values && typeof s.values === 'object') {
        return sum + Object.keys(s.values).length
      }
      if (
        s.op === 'addRow' ||
        s.op === 'updateRow' ||
        s.op === 'removeRow' ||
        s.op === 'pickerOpen' ||
        s.op === 'pickerSelect' ||
        s.op === 'pickerConfirm' ||
        s.op === 'pickerCancel' ||
        s.op === 'pickerApply'
      ) {
        return sum + 1
      }
      return sum
    }, 0)
    let visualCursor = 0

    // Entry optimistic lock
    if (
      typeof args.expectedDataRevision === 'number' &&
      args.expectedDataRevision !== scope.dataRevision.value
    ) {
      return makeTextResponse(
        {
          status: 'conflict',
          code: 'data_revision_mismatch',
          scope: scope.id,
          opId,
          expectedDataRevision: args.expectedDataRevision,
          actualDataRevision: scope.dataRevision.value,
          message: '表单数据版本号已变化，请先重新获取 ui_snapshot 后再写入'
        },
        true
      )
    }
    if (
      typeof args.expectedSchemaRevision === 'number' &&
      args.expectedSchemaRevision !== scope.schemaRevision.value
    ) {
      return makeTextResponse(
        {
          status: 'conflict',
          code: 'schema_revision_mismatch',
          scope: scope.id,
          opId,
          expectedSchemaRevision: args.expectedSchemaRevision,
          actualSchemaRevision: scope.schemaRevision.value,
          message: '表单结构或条件可见性版本已变化，请先重新获取 ui_snapshot'
        },
        true
      )
    }

    const instanceId = scope.instanceId
    const gen = ++scope.currentGeneration
    const controller = new AbortController()
    this.activeActs.set(opId, { scope, gen, controller })
    if (this.abortedOpIds.has(opId)) {
      this.abortedOpIds.delete(opId)
      controller.abort()
      if (scope.currentGeneration === gen) scope.currentGeneration += 1
      this.activeActs.delete(opId)
      return makeTextResponse(
        {
          status: 'aborted',
          abortedReason: 'aborted_before_start',
          scope: scope.id,
          opId,
          appliedSteps: [],
          skippedSteps: args.steps.map((step, idx) => ({
            stepIndex: idx,
            op: step?.op || 'unknown',
            reason: 'aborted_before_start'
          }))
        },
        true
      )
    }
    const initialVisibleRefs = new Set(scope.fields.keys())
    const initialFieldSignatures = new Map()
    for (const field of scope.fields.values()) {
      initialFieldSignatures.set(field.ref, computeFieldConstraintSignature(field))
    }
    const cascadeLog = scope.beginCascadeCapture?.() || []
    let flushedCascadeCursor = 0
    const userSeqAtStart = scope.userMutationSeq.value
    const appliedSteps = []
    const skippedSteps = []
    const batchUndoEntries = []
    const touchedRefs = []
    let undoFlushed = false

    const syncCascadeUndoEntries = () => {
      while (flushedCascadeCursor < cascadeLog.length) {
        const c = cascadeLog[flushedCascadeCursor]
        flushedCascadeCursor += 1
        batchUndoEntries.push({
          ref: c.ref,
          beforeValue: cloneSafe(c.from),
          afterValue: cloneSafe(c.to)
        })
      }
    }

    // F009 & F010: Unified idempotent flush in finally so EVERY exit path preserves direct & cascade undo entries
    const flushUndoBatch = () => {
      if (undoFlushed) return
      undoFlushed = true
      syncCascadeUndoEntries()
      if (batchUndoEntries.length > 0) {
        scope.pushUndoBatch(opId, batchUndoEntries)
      }
    }

    const buildDelta = () => {
      const currentRefs = new Set(scope.fields.keys())
      const appearedFields = [...currentRefs].filter((r) => !initialVisibleRefs.has(r))
      const disappearedFields = [...initialVisibleRefs].filter((r) => !currentRefs.has(r))
      const appearedFieldSchemas = appearedFields
        .map((r) => scope.fields.get(r))
        .filter(Boolean)
        .map((f) => serializeFieldEntry(f, 12))
      const changedFields = []
      for (const [r, prevSig] of initialFieldSignatures.entries()) {
        if (!currentRefs.has(r)) continue
        const f = scope.fields.get(r)
        if (!f) continue
        if (computeFieldConstraintSignature(f) !== prevSig) {
          changedFields.push(serializeFieldEntry(f, 12))
        }
      }
      return {
        appearedFields,
        disappearedFields,
        ...(appearedFieldSchemas.length ? { appearedFieldSchemas } : {}),
        ...(changedFields.length ? { changedFields } : {}),
        ...(cascadeLog.length ? { cascadeChanges: cloneSafe(cascadeLog) } : {})
      }
    }

    // Unified response builder so EVERY post-start exit (including pending_confirmation & errors) carries delta + revisions
    const makeActResponse = (payload, isError = false) =>
      makeTextResponse(
        {
          ...payload,
          scope: scope.id,
          opId,
          dataRevision: scope.dataRevision.value,
          schemaRevision: scope.schemaRevision.value,
          ...buildDelta(),
          durationMs: Math.round((performance.now() - startTime) * 100) / 100
        },
        isError
      )

    const skipRemaining = (fromIndex, reason) => {
      for (let j = fromIndex; j < args.steps.length; j += 1) {
        skippedSteps.push({ stepIndex: j, op: args.steps[j].op, reason })
      }
    }

    const finalizeAborted = (reason, nextIndex) => {
      controller.abort()
      if (scope.currentGeneration === gen) scope.currentGeneration += 1
      skipRemaining(nextIndex, reason)
      return makeActResponse(
        {
          status: 'aborted',
          abortedReason: reason,
          appliedSteps,
          skippedSteps
        },
        true
      )
    }

    const finalizePending = (stepIndex, op, pendingDetail, code = 'settle_timeout', extra = {}) => {
      controller.abort()
      if (scope.currentGeneration === gen) scope.currentGeneration += 1
      skipRemaining(stepIndex + 1, 'previous_step_pending_timeout')
      return makeActResponse(
        {
          status: 'pending',
          code,
          appliedSteps,
          pendingStep: { stepIndex, op, ...pendingDetail },
          skippedSteps,
          ...extra,
          message:
            extra.message ||
            `步骤 ${stepIndex}（${op}）异步等待超时（>${timeoutMs}ms），已中止后续步骤并递增代次隔离旧回调`
        },
        true
      )
    }

    // F004: Detect concurrent user edits that occurred after this ui_act began
    const finalizeConcurrentConflict = (stepIndex, op, targetRef, currentValue) => {
      skipRemaining(stepIndex + 1, 'concurrent_modification')
      return makeActResponse(
        {
          status: 'conflict',
          code: 'concurrent_modification',
          ref: targetRef,
          currentValue: cloneSafe(currentValue),
          appliedSteps,
          failedStep: {
            stepIndex,
            op,
            code: 'concurrent_modification',
            ref: targetRef,
            message: `异步执行期间检测到用户手动修改${targetRef ? `（${targetRef}）` : ''}，已停止覆盖`
          },
          skippedSteps
        },
        true
      )
    }

    let currentStepIndex = 0
    let currentStepOp = args.steps[0]?.op || 'unknown'
    let currentPatchProgress = null

    try {
      for (let i = 0; i < args.steps.length; i += 1) {
        const step = args.steps[i]
        currentStepIndex = i
        currentStepOp = step?.op || 'unknown'
        currentPatchProgress = null
        const cpBeforeStep = this.checkActiveCheckpoint(scope, instanceId, gen)
        if (!cpBeforeStep.ok) return finalizeAborted(cpBeforeStep.reason, i)

        // F004: Check if user mutated data during a previous step's async wait
        if (scope.userMutationSeq.value !== userSeqAtStart) {
          return finalizeConcurrentConflict(i, step.op, null, null)
        }

        if (step.op === 'patch') {
          const values = step.values
          if (!values || typeof values !== 'object' || Array.isArray(values)) {
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: 'patch', code: 'invalid_args', message: 'patch.values 必须为对象' },
                skippedSteps
              },
              true
            )
          }

          const appliedFields = []
          const failedFields = []
          const skippedFields = []
          const entries = Object.entries(values)
          currentPatchProgress = {
            stepIndex: i,
            entries,
            fieldIndex: -1,
            appliedFields,
            failedFields,
            skippedFields
          }

          for (let k = 0; k < entries.length; k += 1) {
            currentPatchProgress.fieldIndex = k
            const [ref, nextVal] = entries[k]
            // Checkpoint 3: before every field write
            const cpWrite = this.checkActiveCheckpoint(scope, instanceId, gen)
            if (!cpWrite.ok) {
              if (appliedFields.length) {
                appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
              }
              return finalizeAborted(cpWrite.reason, i + 1)
            }

            // F004: Check concurrent user edit before writing this field
            if (scope.userMutationSeq.value !== userSeqAtStart) {
              if (appliedFields.length) {
                appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
              }
              const cur = scope.fields.get(ref)?.getValue?.()
              return finalizeConcurrentConflict(i, 'patch', ref, cur)
            }

            const field = scope.fields.get(ref)
            if (!field) {
              failedFields.push({
                ref,
                code: 'field_not_visible',
                message: `字段 ${ref} 不存在或当前未可见（涉及条件显隐请拆分为前置步骤）`
              })
              if (mode === 'stop_on_error') {
                for (let m = k + 1; m < entries.length; m += 1) {
                  skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                }
                break
              }
              continue
            }

            if (!field.isWritable()) {
              const disabledReason = field.getDisabledReason?.() || ''
              failedFields.push({
                ref,
                code: 'field_not_writable',
                ...(disabledReason ? { disabledReason } : {}),
                message: disabledReason
                  ? `字段 ${ref} 当前不可编辑：${disabledReason}`
                  : `字段 ${ref} 当前只读或禁用`
              })
              if (mode === 'stop_on_error') {
                for (let m = k + 1; m < entries.length; m += 1) {
                  skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                }
                break
              }
              continue
            }

            const beforeVal = cloneSafe(field.getValue())
            const beforeDataRev = scope.dataRevision.value
            const beforeSchemaRev = scope.schemaRevision.value

            if (field.choiceSource) {
              const expectedOptVer = step.optionsVersions?.[ref]
              const currentMeta = field.choiceSource.getMeta()
              if (expectedOptVer !== undefined && expectedOptVer !== currentMeta.optionsVersion) {
                failedFields.push({
                  ref,
                  code: 'options_version_stale',
                  expectedOptionsVersion: expectedOptVer,
                  actualOptionsVersion: currentMeta.optionsVersion,
                  message: `字段 ${ref} 选项版本已过期，请重新查询`
                })
                if (mode === 'stop_on_error') {
                  for (let m = k + 1; m < entries.length; m += 1) {
                    skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                  }
                  break
                }
                continue
              }

              if (nextVal !== '' && nextVal !== null && nextVal !== undefined) {
                // F005: Wrap choiceSource.resolve with timeoutMs!
                const resolveRace = await raceTimeout(
                  field.choiceSource.resolve({ values: [nextVal], signal: controller.signal }),
                  timeoutMs,
                  'RESOLVE_TIMEOUT'
                )
                if (resolveRace.timedOut) {
                  return finalizePending(
                    i,
                    'patch',
                    { ref, appliedFields, failedFields, skippedFields },
                    'resolve_timeout',
                    { message: `字段 ${ref} 选项核验超时（>${timeoutMs}ms），已中止后续步骤并递增代次` }
                  )
                }

                const cpAfterResolve = this.checkActiveCheckpoint(scope, instanceId, gen)
                if (!cpAfterResolve.ok) {
                  if (appliedFields.length) {
                    appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
                  }
                  return finalizeAborted(cpAfterResolve.reason, i + 1)
                }

                if (
                  scope.userMutationSeq.value !== userSeqAtStart ||
                  scope.dataRevision.value !== beforeDataRev ||
                  scope.schemaRevision.value !== beforeSchemaRev ||
                  !deepEqual(field.getValue(), beforeVal)
                ) {
                  if (appliedFields.length) {
                    appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
                  }
                  return finalizeConcurrentConflict(i, 'patch', ref, field.getValue())
                }

                const resolved = resolveRace.value || []
                const exact = resolved.find((item) => item.value === nextVal)
                if (exact && exact.disabled) {
                  failedFields.push({
                    ref,
                    code: 'option_disabled',
                    value: nextVal,
                    ...(exact.disabledReason ? { disabledReason: exact.disabledReason } : {}),
                    message: `选项 ${JSON.stringify(nextVal)} 当前不可选${exact.disabledReason ? `：${exact.disabledReason}` : ''}`
                  })
                  if (mode === 'stop_on_error') {
                    for (let m = k + 1; m < entries.length; m += 1) {
                      skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                    }
                    break
                  }
                  continue
                }
                if (!exact) {
                  failedFields.push({
                    ref,
                    code: 'invalid_option_value',
                    value: nextVal,
                    message: `严格匹配失败：值 ${JSON.stringify(nextVal)} 不在当前有效选项中`
                  })
                  if (mode === 'stop_on_error') {
                    for (let m = k + 1; m < entries.length; m += 1) {
                      skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                    }
                    break
                  }
                  continue
                }
              }
            } else if (field.getOptions && nextVal !== '' && nextVal !== null && nextVal !== undefined) {
              const opts = field.getOptions() || []
              const exact = opts.find((o) => o.value === nextVal)
              if (exact && exact.disabled) {
                failedFields.push({
                  ref,
                  code: 'option_disabled',
                  value: nextVal,
                  ...(exact.disabledReason ? { disabledReason: exact.disabledReason } : {}),
                  allowedValues: opts.filter((o) => !o.disabled).map((o) => o.value),
                  message: `选项 ${JSON.stringify(nextVal)} 当前不可选${exact.disabledReason ? `：${exact.disabledReason}` : ''}`
                })
                if (mode === 'stop_on_error') {
                  for (let m = k + 1; m < entries.length; m += 1) {
                    skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                  }
                  break
                }
                continue
              }
              if (!exact) {
                failedFields.push({
                  ref,
                  code: 'invalid_option_value',
                  value: nextVal,
                  allowedValues: opts.filter((o) => !o.disabled).map((o) => o.value),
                  message: `严格匹配失败：值 ${JSON.stringify(nextVal)} 不在合法选项列表中`
                })
                if (mode === 'stop_on_error') {
                  for (let m = k + 1; m < entries.length; m += 1) {
                    skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
                  }
                  break
                }
                continue
              }
            }

            if (stepDelayMs > 0) {
              visualCursor += 1
              scope.setActiveTarget({
                ref,
                label: field.label || ref,
                op: 'patch',
                current: visualCursor,
                total: totalVisualOps
              })
              await pauseForVisualStep(Math.round(stepDelayMs * 0.45), controller.signal)
              const cpAfterPause = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpAfterPause.ok) {
                if (appliedFields.length) {
                  appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
                }
                return finalizeAborted(cpAfterPause.reason, i + 1)
              }
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                if (appliedFields.length) {
                  appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
                }
                return finalizeConcurrentConflict(i, 'patch', ref, field.getValue())
              }
            }

            field.setValue(nextVal, { source: 'agent', opId })
            await nextTick()
            await nextTick()

            const actualVal = cloneSafe(field.getValue())
            if (!deepEqual(actualVal, nextVal)) {
              failedFields.push({
                ref,
                code: 'post_write_mismatch',
                expected: nextVal,
                actual: actualVal,
                message: `写入后状态断言失败：期望 ${JSON.stringify(nextVal)}，实际 ${JSON.stringify(actualVal)}`
              })
              if (mode === 'stop_on_error') {
                for (let m = k + 1; m < entries.length; m += 1) {
                  skippedFields.push({ ref: entries[m][0], reason: 'post_write_mismatch' })
                }
                break
              }
              continue
            }

            scope.bumpDataRevision({ source: 'agent' })
            scope.markFieldTouched(ref)
            touchedRefs.push(ref)
            batchUndoEntries.push({ ref, beforeValue: beforeVal, afterValue: actualVal })
            syncCascadeUndoEntries()
            appliedFields.push({ ref, value: actualVal })
            if (stepDelayMs > 0) {
              await pauseForVisualStep(Math.round(stepDelayMs * 0.55), controller.signal)
              // F002: Recheck active/generation AND concurrent user edit after trailing visual pause
              const cpAfterTailPause = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpAfterTailPause.ok) {
                appliedSteps.push({ stepIndex: i, op: 'patch', partial: k < entries.length - 1, appliedFields, failedFields, skippedFields })
                return finalizeAborted(cpAfterTailPause.reason, i + 1)
              }
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                appliedSteps.push({ stepIndex: i, op: 'patch', partial: k < entries.length - 1, appliedFields, failedFields, skippedFields })
                return finalizeConcurrentConflict(i, 'patch', ref, field.getValue())
              }
            }
          }

          currentPatchProgress.fieldIndex = -1
          const settle = await this.waitWithTimeout(scope, timeoutMs, controller.signal)
          if (settle.timedOut) {
            return finalizePending(i, 'patch', { appliedFields, failedFields, skippedFields })
          }

          const cpAfterSettle = this.checkActiveCheckpoint(scope, instanceId, gen)
          if (!cpAfterSettle.ok) {
            if (appliedFields.length) {
              appliedSteps.push({ stepIndex: i, op: 'patch', appliedFields, failedFields, skippedFields })
            }
            return finalizeAborted(cpAfterSettle.reason, i + 1)
          }

          if (failedFields.length > 0) {
            if (appliedFields.length > 0) {
              appliedSteps.push({ stepIndex: i, op: 'patch', partial: true, appliedFields, failedFields, skippedFields })
            }
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: 'patch', appliedFields, failedFields, skippedFields },
                skippedSteps
              },
              true
            )
          }

          currentPatchProgress = null
          appliedSteps.push({ stepIndex: i, op: 'patch', appliedFields })
        } else if (step.op === 'addRow' || step.op === 'updateRow' || step.op === 'removeRow') {
          const col = scope.collections.get(step.collection)
          if (!col) {
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: step.op, code: 'collection_not_found', message: `未找到集合：${step.collection}` },
                skippedSteps
              },
              true
            )
          }

          if (step.op === 'removeRow' && col.confirmRemove) {
            const cpSensitive = this.checkActiveCheckpoint(scope, instanceId, gen)
            if (!cpSensitive.ok) return finalizeAborted(cpSensitive.reason, i)
            const token = step.confirmationToken || args.confirmationToken
            // F001: Verify without consuming before visual pause
            const preCheck = this.verifyConfirmation(scope, 'removeRow', { collection: step.collection, rowId: step.rowId }, token, { consume: false })
            if (!preCheck.ok) {
              skipRemaining(i + 1, 'pending_confirmation')
              return makeActResponse({
                status: 'pending_confirmation',
                action: 'removeRow',
                confirmationToken: preCheck.token,
                argsHash: preCheck.argsHash,
                appliedSteps,
                skippedSteps,
                message: preCheck.message
              })
            }
          }

          try {
            if (stepDelayMs > 0) {
              visualCursor += 1
              scope.setActiveTarget({
                ref: step.rowId ? `${step.collection}:${step.rowId}` : `collection:${step.collection}`,
                label:
                  step.op === 'addRow'
                    ? `新增资源行 (${step.collection})`
                    : step.op === 'updateRow'
                      ? `修改资源行 (${step.rowId})`
                      : `删除资源行 (${step.rowId})`,
                op: step.op,
                current: visualCursor,
                total: totalVisualOps
              })
              await pauseForVisualStep(Math.round(stepDelayMs * 0.45), controller.signal)
              const cpColPause = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpColPause.ok) return finalizeAborted(cpColPause.reason, i)
              // F001: Recheck concurrent user mutation after leading visual pause
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                return finalizeConcurrentConflict(i, step.op, step.rowId || step.collection, null)
              }
            }

            // F001: Consume confirmation token ONLY after visual pause & conflict checks pass
            if (step.op === 'removeRow' && col.confirmRemove) {
              const token = step.confirmationToken || args.confirmationToken
              const finalCheck = this.verifyConfirmation(scope, 'removeRow', { collection: step.collection, rowId: step.rowId }, token, { consume: true })
              if (!finalCheck.ok) {
                skipRemaining(i + 1, 'pending_confirmation')
                return makeActResponse({
                  status: 'pending_confirmation',
                  action: 'removeRow',
                  confirmationToken: finalCheck.token,
                  argsHash: finalCheck.argsHash,
                  appliedSteps,
                  skippedSteps,
                  message: finalCheck.message
                })
              }
            }
            let opPromise = null
            if (step.op === 'addRow') {
              opPromise = col.add(step.value || {}, { source: 'agent', opId, signal: controller.signal })
            } else if (step.op === 'updateRow') {
              opPromise = col.update(step.rowId, step.value || {}, { source: 'agent', opId, signal: controller.signal })
            } else {
              opPromise = col.remove(step.rowId, { source: 'agent', opId, signal: controller.signal })
            }
            // F005: Guard collection handler execution itself with timeoutMs
            const colRace = await raceTimeout(opPromise, timeoutMs, 'COLLECTION_TIMEOUT')
            if (colRace.timedOut) {
              return finalizePending(i, step.op, { collection: step.collection }, 'collection_timeout')
            }
            const stepResult = colRace.value
            const cpAfterOp = this.checkActiveCheckpoint(scope, instanceId, gen)
            if (!cpAfterOp.ok) return finalizeAborted(cpAfterOp.reason, i + 1)

            scope.bumpDataRevision({ source: 'agent' })

            // F006: Never ignore settle timeout in collection branch!
            const settle = await this.waitWithTimeout(scope, timeoutMs, controller.signal)
            if (settle.timedOut) {
              return finalizePending(i, step.op, { collection: step.collection, result: cloneSafe(stepResult) })
            }

            const cpAfter = this.checkActiveCheckpoint(scope, instanceId, gen)
            if (!cpAfter.ok) return finalizeAborted(cpAfter.reason, i + 1)
            if (stepDelayMs > 0) {
              if (step.op === 'addRow' && stepResult?.rowId) {
                scope.setActiveTarget({
                  ref: `${step.collection}:${stepResult.rowId}`,
                  label: `已新增资源行 (${stepResult.rowId})`,
                  op: step.op,
                  current: visualCursor,
                  total: totalVisualOps
                })
              }
              await pauseForVisualStep(Math.round(stepDelayMs * 0.55), controller.signal)
              // F002: Recheck active/generation AND concurrent user edit after trailing pause
              const cpAfterTail = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpAfterTail.ok) {
                appliedSteps.push({ stepIndex: i, op: step.op, collection: step.collection, result: cloneSafe(stepResult) })
                return finalizeAborted(cpAfterTail.reason, i + 1)
              }
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                appliedSteps.push({ stepIndex: i, op: step.op, collection: step.collection, result: cloneSafe(stepResult) })
                return finalizeConcurrentConflict(i, step.op, step.rowId || step.collection, null)
              }
            }
            appliedSteps.push({ stepIndex: i, op: step.op, collection: step.collection, result: cloneSafe(stepResult) })
          } catch (err) {
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: step.op, code: 'collection_op_failed', message: err.message },
                skippedSteps
              },
              true
            )
          }
        } else if (
          step.op === 'pickerOpen' ||
          step.op === 'pickerSelect' ||
          step.op === 'pickerConfirm' ||
          step.op === 'pickerCancel' ||
          step.op === 'pickerApply'
        ) {
          const p = scope.pickers.get(step.picker)
          if (!p) {
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: step.op, code: 'picker_not_found', message: `未找到选择器：${step.picker}` },
                skippedSteps
              },
              true
            )
          }

          try {
            if (stepDelayMs > 0) {
              visualCursor += 1
              // F003: Target dialog table/confirm button when picker dialog is open
              const pickerTargetRef =
                step.op === 'pickerSelect'
                  ? `picker-dialog:${step.picker}:table`
                  : step.op === 'pickerConfirm'
                    ? `picker-dialog:${step.picker}:confirm`
                    : step.op === 'pickerCancel'
                      ? `picker-dialog:${step.picker}:cancel`
                      : `picker:${step.picker}`
              const pickerLabelMap = {
                pickerOpen: '打开负责人选择弹窗',
                pickerSelect: '在弹窗表格勾选负责人',
                pickerConfirm: '点击弹窗确认回填负责人',
                pickerCancel: '取消关闭负责人弹窗',
                pickerApply: '直接选定并回填负责人'
              }
              scope.setActiveTarget({
                ref: pickerTargetRef,
                label: pickerLabelMap[step.op] || `负责人选择器 (${step.op})`,
                op: step.op,
                current: visualCursor,
                total: totalVisualOps
              })
              await pauseForVisualStep(Math.round(stepDelayMs * 0.45), controller.signal)
              const cpPickPause = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpPickPause.ok) return finalizeAborted(cpPickPause.reason, i)
              // F001: Recheck concurrent user mutation after leading visual pause
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                return finalizeConcurrentConflict(i, step.op, step.picker, null)
              }
            }
            let stepResult = null
            if (step.op === 'pickerOpen') {
              const openRace = await raceTimeout(p.open({ signal: controller.signal }), timeoutMs, 'PICKER_TIMEOUT')
              if (openRace.timedOut) return finalizePending(i, 'pickerOpen', { picker: step.picker }, 'picker_timeout')
              stepResult = openRace.value
              scope.bumpSchemaRevision()
            } else if (step.op === 'pickerCancel') {
              // F008: Require & verify sessionId on cancel
              if (!p.visible()) throw new Error('弹窗未打开，无法执行 pickerCancel')
              if (!step.sessionId || step.sessionId !== p.getSessionId()) {
                throw new Error(`弹窗 sessionId 缺失或已失效（期望 ${p.getSessionId()}，收到 ${step.sessionId || '空'}）`)
              }
              const cancelRace = await raceTimeout(p.cancel(step.sessionId), timeoutMs, 'PICKER_TIMEOUT')
              if (cancelRace.timedOut) return finalizePending(i, 'pickerCancel', { picker: step.picker }, 'picker_timeout')
              stepResult = cancelRace.value
              scope.bumpSchemaRevision()
            } else if (step.op === 'pickerSelect') {
              // F008: Require & verify sessionId on select
              if (!p.visible()) throw new Error('弹窗未打开，无法执行 pickerSelect')
              if (!step.sessionId || step.sessionId !== p.getSessionId()) {
                throw new Error(`弹窗 sessionId 缺失或已失效（期望 ${p.getSessionId()}，收到 ${step.sessionId || '空'}）`)
              }
              // F005 & F008: Pass signal, sessionId, generation so scene guards before mutating draft
              const selRace = await raceTimeout(
                p.select(step.ids || [], {
                  signal: controller.signal,
                  sessionId: step.sessionId,
                  generation: gen
                }),
                timeoutMs,
                'PICKER_TIMEOUT'
              )
              if (selRace.timedOut) {
                return finalizePending(i, 'pickerSelect', { picker: step.picker }, 'picker_timeout')
              }
              const cpPostSel = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpPostSel.ok) return finalizeAborted(cpPostSel.reason, i + 1)
              if (!p.visible() || p.getSessionId() !== step.sessionId) {
                throw new Error('弹窗会话在异步选择期间已变化或关闭')
              }
              stepResult = selRace.value
            } else if (step.op === 'pickerConfirm') {
              const cpSensitive = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpSensitive.ok) return finalizeAborted(cpSensitive.reason, i)
              // F008: Require & verify sessionId on confirm
              if (!p.visible()) throw new Error('弹窗未打开，无法执行 pickerConfirm')
              if (!step.sessionId || step.sessionId !== p.getSessionId()) {
                throw new Error(`弹窗 sessionId 缺失或已失效（期望 ${p.getSessionId()}，收到 ${step.sessionId || '空'}）`)
              }
              const confRace = await raceTimeout(
                p.confirm({
                  source: 'agent',
                  opId,
                  signal: controller.signal,
                  sessionId: step.sessionId,
                  generation: gen
                }),
                timeoutMs,
                'PICKER_TIMEOUT'
              )
              if (confRace.timedOut) {
                return finalizePending(i, 'pickerConfirm', { picker: step.picker }, 'picker_timeout')
              }
              const cpPostConf = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpPostConf.ok) return finalizeAborted(cpPostConf.reason, i + 1)
              stepResult = confRace.value
              scope.bumpDataRevision({ source: 'agent' })
              scope.bumpSchemaRevision()
            } else if (step.op === 'pickerApply') {
              const resolveRace = await raceTimeout(
                p.picker.resolve({ values: step.ids || [], signal: controller.signal }),
                timeoutMs,
                'RESOLVE_TIMEOUT'
              )
              if (resolveRace.timedOut) {
                return finalizePending(i, 'pickerApply', { picker: step.picker }, 'resolve_timeout')
              }
              const cpAfterResolve = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpAfterResolve.ok) return finalizeAborted(cpAfterResolve.reason, i)
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                return finalizeConcurrentConflict(i, 'pickerApply', step.picker, null)
              }
              const resolved = resolveRace.value || []
              if (resolved.length !== (step.ids || []).length) {
                throw new Error('严格匹配失败：部分实体 ID 无效或不可选')
              }
              // F005: Guard applySelection itself with timeoutMs
              const applyRace = await raceTimeout(
                p.picker.applySelection(resolved, { source: 'agent', opId, signal: controller.signal }),
                timeoutMs,
                'PICKER_TIMEOUT'
              )
              if (applyRace.timedOut) {
                return finalizePending(i, 'pickerApply', { picker: step.picker }, 'picker_timeout')
              }
              const cpPostApply = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpPostApply.ok) return finalizeAborted(cpPostApply.reason, i + 1)
              stepResult = applyRace.value
              scope.bumpDataRevision({ source: 'agent' })
            }

            // F006: Never ignore settle timeout in picker branch!
            const settle = await this.waitWithTimeout(scope, timeoutMs, controller.signal)
            if (settle.timedOut) {
              return finalizePending(i, step.op, { picker: step.picker, result: cloneSafe(stepResult) })
            }

            const cpAfter = this.checkActiveCheckpoint(scope, instanceId, gen)
            if (!cpAfter.ok) return finalizeAborted(cpAfter.reason, i + 1)
            if (stepDelayMs > 0) {
              if (step.op === 'pickerConfirm') {
                // F003: After dialog closes & applies, briefly highlight main form owner bar
                scope.setActiveTarget({
                  ref: `picker:${step.picker}`,
                  label: '已回填项目负责人',
                  op: step.op,
                  current: visualCursor,
                  total: totalVisualOps
                })
              }
              await pauseForVisualStep(Math.round(stepDelayMs * 0.55), controller.signal)
              // F002: Recheck active/generation AND concurrent user edit after trailing pause
              const cpAfterTail = this.checkActiveCheckpoint(scope, instanceId, gen)
              if (!cpAfterTail.ok) {
                appliedSteps.push({ stepIndex: i, op: step.op, picker: step.picker, result: cloneSafe(stepResult) })
                return finalizeAborted(cpAfterTail.reason, i + 1)
              }
              if (scope.userMutationSeq.value !== userSeqAtStart) {
                appliedSteps.push({ stepIndex: i, op: step.op, picker: step.picker, result: cloneSafe(stepResult) })
                return finalizeConcurrentConflict(i, step.op, step.picker, null)
              }
            }
            appliedSteps.push({ stepIndex: i, op: step.op, picker: step.picker, result: cloneSafe(stepResult) })
          } catch (err) {
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: step.op, code: 'picker_op_failed', message: err.message },
                skippedSteps
              },
              true
            )
          }
        } else if (step.op === 'validate') {
          // F004: Clear previous field highlight before non-field lifecycle steps
          scope.clearActiveTarget?.()
          // F005 & F007: Timeout guard on validation
          const valRace = await raceTimeout(scope.runValidate(step.refs), timeoutMs, 'VALIDATE_TIMEOUT')
          if (valRace.timedOut) {
            return finalizePending(i, 'validate', { refs: step.refs }, 'validate_timeout')
          }
          const validation = valRace.value
          appliedSteps.push({ stepIndex: i, op: 'validate', ...validation })
          if (!validation.valid && mode === 'stop_on_error') {
            skipRemaining(i + 1, 'validation_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: 'validate', code: 'validation_failed', errors: validation.errors },
                skippedSteps,
                validationErrors: validation.errors
              },
              true
            )
          }
        } else if (step.op === 'reset') {
          scope.clearActiveTarget?.()
          if (scope.actions.has('reset')) {
            // F005: Guard reset.handler with timeoutMs
            const resetRace = await raceTimeout(
              scope.actions.get('reset').handler({ source: 'agent', opId, signal: controller.signal }),
              timeoutMs,
              'RESET_TIMEOUT'
            )
            if (resetRace.timedOut) {
              return finalizePending(i, 'reset', {}, 'reset_timeout')
            }
          }
          const cpAfterResetOp = this.checkActiveCheckpoint(scope, instanceId, gen)
          if (!cpAfterResetOp.ok) return finalizeAborted(cpAfterResetOp.reason, i + 1)
          scope.aiTouchedFields.clear()
          scope.undoStack.length = 0
          batchUndoEntries.length = 0
          cascadeLog.length = 0
          flushedCascadeCursor = 0
          scope.clearValidate?.()
          scope.bumpDataRevision({ source: 'agent' })
          scope.bumpSchemaRevision()
          // F006: Never ignore settle timeout in reset branch!
          const settle = await this.waitWithTimeout(scope, timeoutMs, controller.signal)
          if (settle.timedOut) {
            return finalizePending(i, 'reset', {})
          }
          const cpAfter = this.checkActiveCheckpoint(scope, instanceId, gen)
          if (!cpAfter.ok) return finalizeAborted(cpAfter.reason, i + 1)
          appliedSteps.push({ stepIndex: i, op: 'reset' })
        } else if (step.op === 'submit') {
          scope.clearActiveTarget?.()
          // Checkpoint 4 (entry): before submit
          const cpSubmitEntry = this.checkActiveCheckpoint(scope, instanceId, gen)
          if (!cpSubmitEntry.ok) return finalizeAborted(cpSubmitEntry.reason, i)

          // F003: Check existing idempotency record (succeeded, in_flight, AND failed — never re-invoke handler for same opId!)
          if (scope.idempotencyStore.has(opId)) {
            const record = scope.idempotencyStore.get(opId)
            if (record.status === 'succeeded') {
              appliedSteps.push({ stepIndex: i, op: 'submit', idempotentReplay: true, result: record.result })
              continue
            }
            if (record.status === 'failed') {
              skipRemaining(i + 1, 'previous_step_failed')
              return makeActResponse(
                {
                  status: 'failed',
                  idempotentReplay: true,
                  appliedSteps,
                  failedStep: {
                    stepIndex: i,
                    op: 'submit',
                    code: 'submit_previously_failed',
                    message: `原提交（opId=${opId}）已失败（${record.error || '未知错误'}），禁止复用同一 opId 重试，请使用新 opId`
                  },
                  skippedSteps
                },
                true
              )
            }
            if (record.status === 'in_flight') {
              const joinRace = await raceTimeout(record.promise, timeoutMs, 'SUBMIT_TIMEOUT')
              if (joinRace.timedOut) {
                return finalizePending(i, 'submit', { outcome: 'indeterminate' }, 'submit_timeout', {
                  outcome: 'indeterminate',
                  message: `关联原提交（opId=${opId}）仍在进行中，未重复发起提交`
                })
              }
              if (record.status === 'succeeded') {
                appliedSteps.push({ stepIndex: i, op: 'submit', idempotentReplay: true, result: record.result })
                continue
              }
              skipRemaining(i + 1, 'previous_step_failed')
              return makeActResponse(
                {
                  status: 'failed',
                  idempotentReplay: true,
                  appliedSteps,
                  failedStep: {
                    stepIndex: i,
                    op: 'submit',
                    code: 'submit_previously_failed',
                    message: record.error || '原提交失败'
                  },
                  skippedSteps
                },
                true
              )
            }
          }

          const submitAction = scope.actions.get('submit')
          if (!submitAction) {
            skipRemaining(i + 1, 'previous_step_failed')
            return makeActResponse(
              {
                status: 'error',
                code: 'action_not_supported',
                appliedSteps,
                skippedSteps,
                message: '当前区域未声明 submit 动作'
              },
              true
            )
          }

          const token = step.confirmationToken || args.confirmationToken
          const preValidateDataRev = scope.dataRevision.value
          const preValidateSchemaRev = scope.schemaRevision.value

          // F002: Verify confirmation WITHOUT consuming yet (in case validation fails or state mutates during async validation)
          if (submitAction.requiresConfirmation) {
            const preCheck = this.verifyConfirmation(scope, 'submit', { opId }, token, { consume: false })
            if (!preCheck.ok) {
              skipRemaining(i + 1, 'pending_confirmation')
              return makeActResponse({
                status: 'pending_confirmation',
                action: 'submit',
                confirmationToken: preCheck.token,
                argsHash: preCheck.argsHash,
                appliedSteps,
                skippedSteps,
                message: preCheck.message
              })
            }
          }

          // F005: Timeout-guarded validation
          const valRace = await raceTimeout(scope.runValidate(), timeoutMs, 'VALIDATE_TIMEOUT')
          if (valRace.timedOut) {
            return finalizePending(i, 'submit', { phase: 'validate' }, 'validate_timeout')
          }
          const validation = valRace.value
          if (!validation.valid) {
            skipRemaining(i + 1, 'validation_failed')
            return makeActResponse(
              {
                status: 'failed',
                appliedSteps,
                failedStep: { stepIndex: i, op: 'submit', code: 'validation_failed', errors: validation.errors },
                skippedSteps,
                validationErrors: validation.errors
              },
              true
            )
          }

          // F002: Re-check active, instanceId, generation, AND data/schema revisions AFTER async validation!
          const cpBeforeHandler = this.checkActiveCheckpoint(scope, instanceId, gen)
          if (!cpBeforeHandler.ok) return finalizeAborted(cpBeforeHandler.reason, i)

          if (
            scope.userMutationSeq.value !== userSeqAtStart ||
            scope.dataRevision.value !== preValidateDataRev ||
            scope.schemaRevision.value !== preValidateSchemaRev
          ) {
            return finalizeConcurrentConflict(i, 'submit', null, null)
          }

          // F002: Consume confirmation token ONLY after all pre-handler checks pass
          if (submitAction.requiresConfirmation) {
            const finalCheck = this.verifyConfirmation(scope, 'submit', { opId }, token, { consume: true })
            if (!finalCheck.ok) {
              skipRemaining(i + 1, 'pending_confirmation')
              return makeActResponse({
                status: 'pending_confirmation',
                action: 'submit',
                confirmationToken: finalCheck.token,
                argsHash: finalCheck.argsHash,
                appliedSteps,
                skippedSteps,
                message: finalCheck.message
              })
            }
          }

          // F003: Register in-flight idempotency record BEFORE invoking handler so even late completion after timeout is tracked!
          const idemRecord = { status: 'in_flight', promise: null, result: null, error: null }
          const submitPromise = Promise.resolve()
            .then(() => submitAction.handler({ opId, source: 'agent', signal: controller.signal }))
            .then(
              (res) => {
                idemRecord.status = 'succeeded'
                idemRecord.result = cloneSafe(res)
                return idemRecord.result
              },
              (err) => {
                idemRecord.status = 'failed'
                idemRecord.error = err?.message || String(err)
                throw err
              }
            )
          idemRecord.promise = submitPromise
          // Prevent unhandled rejection if caller timed out before promise settles
          submitPromise.catch(() => {})
          scope.idempotencyStore.set(opId, idemRecord)

          const submitRace = await raceTimeout(submitPromise, timeoutMs, 'SUBMIT_TIMEOUT')
          if (submitRace.timedOut) {
            return finalizePending(i, 'submit', { outcome: 'indeterminate' }, 'submit_timeout', {
              outcome: 'indeterminate',
              message: `提交超时，结果未定（indeterminate）；重试时请携带相同 opId (${opId}) 关联原提交，不会重复发起`
            })
          }

          const cpAfterSubmit = this.checkActiveCheckpoint(scope, instanceId, gen)
          if (!cpAfterSubmit.ok) return finalizeAborted(cpAfterSubmit.reason, i + 1)

          appliedSteps.push({ stepIndex: i, op: 'submit', result: idemRecord.result })
        }
      }

      // F002: Unified final checkpoint before validateAfter / success return
      const cpFinal = this.checkActiveCheckpoint(scope, instanceId, gen)
      if (!cpFinal.ok) return finalizeAborted(cpFinal.reason, args.steps.length)
      if (scope.userMutationSeq.value !== userSeqAtStart) {
        return finalizeConcurrentConflict(args.steps.length - 1, 'finalize', null, null)
      }

      let validationErrors = []
      if (args.validateAfter) {
        currentStepIndex = args.steps.length - 1
        currentStepOp = 'validateAfter'
        currentPatchProgress = null
        scope.clearActiveTarget?.()
        const valRace = await raceTimeout(scope.runValidate(), timeoutMs, 'VALIDATE_TIMEOUT')
        if (valRace.timedOut) {
          return finalizePending(args.steps.length - 1, 'validateAfter', {}, 'validate_timeout')
        }
        // F002: Recheck active/generation AND concurrent user edit after async validateAfter completes
        const cpPostValidate = this.checkActiveCheckpoint(scope, instanceId, gen)
        if (!cpPostValidate.ok) return finalizeAborted(cpPostValidate.reason, args.steps.length)
        if (scope.userMutationSeq.value !== userSeqAtStart) {
          return finalizeConcurrentConflict(args.steps.length - 1, 'validateAfter', null, null)
        }
        validationErrors = valRace.value.errors
      }

      const durationMs = Math.round((performance.now() - startTime) * 100) / 100
      const finalPayload = {
        status: validationErrors.length ? 'completed_with_validation_errors' : 'ok',
        scope: scope.id,
        opId,
        dataRevision: scope.dataRevision.value,
        schemaRevision: scope.schemaRevision.value,
        appliedSteps,
        touchedFields: [...new Set(touchedRefs)],
        validationErrors,
        ...buildDelta(),
        durationMs
      }

      scope.onActCompleted?.(finalPayload)
      return makeTextResponse(finalPayload)
    } catch (err) {
      const errMessage = err?.message || String(err)
      let failedStep = {
        stepIndex: currentStepIndex,
        op: currentStepOp,
        code: 'step_execution_error',
        message: errMessage
      }
      if (currentPatchProgress) {
        const { stepIndex, entries, fieldIndex, appliedFields, failedFields, skippedFields } =
          currentPatchProgress
        const failingEntry = fieldIndex >= 0 && fieldIndex < entries.length ? entries[fieldIndex] : null
        if (failingEntry) {
          failedFields.push({
            ref: failingEntry[0],
            code: 'step_execution_error',
            message: errMessage
          })
          for (let m = fieldIndex + 1; m < entries.length; m += 1) {
            skippedFields.push({ ref: entries[m][0], reason: 'previous_field_failed' })
          }
        }
        if (appliedFields.length > 0) {
          appliedSteps.push({
            stepIndex,
            op: 'patch',
            partial: true,
            appliedFields,
            failedFields,
            skippedFields
          })
        }
        failedStep = {
          stepIndex,
          op: 'patch',
          code: 'step_execution_error',
          message: errMessage,
          appliedFields,
          failedFields,
          skippedFields
        }
      }
      if (currentStepOp !== 'validateAfter') {
        skipRemaining(currentStepIndex + 1, 'previous_step_failed')
      }
      return makeActResponse(
        {
          status: 'failed',
          appliedSteps,
          failedStep,
          skippedSteps
        },
        true
      )
    } finally {
      scope.endCascadeCapture?.()
      this.activeActs.delete(opId)
      scope.clearActiveTarget?.()
      flushUndoBatch()
    }
  }

  verifyConfirmation(scope, action, payload, token, { consume = true } = {}) {
    const argsHash = hashArgs(payload)
    if (token) {
      const record = scope.pendingConfirmations.get(token)
      if (!record) {
        return {
          ok: false,
          ...this.issueConfirmation(scope, action, argsHash),
          message: '确认凭据无效或已因数据变更失效，已签发新的确认凭据'
        }
      }
      if (
        record.scope !== scope.id ||
        record.action !== action ||
        record.argsHash !== argsHash ||
        record.dataRevision !== scope.dataRevision.value
      ) {
        scope.pendingConfirmations.delete(token)
        return {
          ok: false,
          ...this.issueConfirmation(scope, action, argsHash),
          message: '表单数据版本或参数在确认后已变化，请使用新凭据重新确认'
        }
      }
      if (consume) {
        scope.pendingConfirmations.delete(token)
      }
      return { ok: true }
    }
    return {
      ok: false,
      ...this.issueConfirmation(scope, action, argsHash),
      message: `敏感动作 ${action} 需要人工确认（绑定 dataRevision=${scope.dataRevision.value}）`
    }
  }

  issueConfirmation(scope, action, argsHash) {
    const token = `cfm_${scope.id}_${action}_${Date.now().toString(36)}`
    scope.pendingConfirmations.set(token, {
      scope: scope.id,
      action,
      argsHash,
      dataRevision: scope.dataRevision.value,
      createdAt: Date.now()
    })
    return { token, argsHash }
  }
}

export const uiAgentBridge = new UiAgentBridge()
