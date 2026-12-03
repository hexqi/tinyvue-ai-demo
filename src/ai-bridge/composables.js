import { computed, onActivated, onBeforeUnmount, onDeactivated, reactive, ref } from 'vue'
import { uiAgentBridge } from './bridge'

function deepEqual(a, b) {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

export function createAiScope({
  id,
  title,
  description = '',
  extendSnapshot = null,
  waitUntilSettled = null,
  validateExtra = null,
  onActCompleted = null
}) {
  const active = ref(true)
  const dataRevision = ref(1)
  const schemaRevision = ref(1)
  const userMutationSeq = ref(0)
  const activeTarget = ref(null)
  const aiTouchedFields = reactive(new Set())
  const undoStack = reactive([])
  const fields = new Map()
  const collections = new Map()
  const pickers = new Map()
  const actions = new Map()
  const queries = new Map()
  const pendingConfirmations = new Map()
  const idempotencyStore = new Map()
  const instanceId = uiAgentBridge.allocateInstanceId(id)

  let formController = null

  const scope = {
    id,
    title,
    description,
    instanceId,
    active,
    dataRevision,
    schemaRevision,
    userMutationSeq,
    activeTarget,
    currentGeneration: 1,
    fields,
    collections,
    pickers,
    actions,
    queries,
    pendingConfirmations,
    idempotencyStore,
    aiTouchedFields,
    undoStack,
    extendSnapshot,
    waitUntilSettled,
    validateExtra,
    onActCompleted,

    bumpDataRevision({ source = 'agent' } = {}) {
      dataRevision.value += 1
      // Any data mutation invalidates previously issued confirmation tokens
      pendingConfirmations.clear()
      if (source === 'user') {
        userMutationSeq.value += 1
      }
    },
    bumpSchemaRevision() {
      schemaRevision.value += 1
    },
    markFieldTouched(refPath) {
      aiTouchedFields.add(refPath)
    },
    clearFieldTouched(refPath) {
      aiTouchedFields.delete(refPath)
    },
    setActiveTarget(target) {
      activeTarget.value = target
    },
    clearActiveTarget() {
      activeTarget.value = null
    },
    registerField(entry) {
      fields.set(entry.ref, entry)
      schemaRevision.value += 1
      return () => {
        const current = fields.get(entry.ref)
        if (current === entry) {
          fields.delete(entry.ref)
          schemaRevision.value += 1
        }
      }
    },
    bindFormController(ctrl) {
      formController = ctrl
    },
    async runValidate(refs) {
      const formRes = formController ? await formController.validate(refs) : { valid: true, errors: [] }
      let extraErrors = []
      if ((!refs || refs.length === 0) && typeof scope.validateExtra === 'function') {
        extraErrors = (await scope.validateExtra()) || []
      }
      const errors = [...formRes.errors, ...extraErrors]
      return { valid: formRes.valid && errors.length === 0, errors }
    },
    registerAction(name, config) {
      actions.set(name, config)
    },
    registerCollection(colId, config) {
      collections.set(colId, config)
      schemaRevision.value += 1
      return () => {
        if (collections.get(colId) === config) {
          collections.delete(colId)
          schemaRevision.value += 1
        }
      }
    },
    registerPicker(pickerId, config) {
      pickers.set(pickerId, config)
      schemaRevision.value += 1
      return () => {
        if (pickers.get(pickerId) === config) {
          pickers.delete(pickerId)
          schemaRevision.value += 1
        }
      }
    },
    pushUndoBatch(opId, rawEntries) {
      if (!rawEntries || rawEntries.length === 0) return
      // Merge multiple writes to the same field within one batch:
      // preserve first beforeValue and final afterValue (F010)
      const mergedMap = new Map()
      for (const entry of rawEntries) {
        if (!mergedMap.has(entry.ref)) {
          mergedMap.set(entry.ref, {
            ref: entry.ref,
            beforeValue: entry.beforeValue,
            afterValue: entry.afterValue
          })
        } else {
          mergedMap.get(entry.ref).afterValue = entry.afterValue
        }
      }
      const entries = [...mergedMap.values()]
      if (entries.length) {
        undoStack.push({ opId, entries })
      }
    },
    undoLastBatch() {
      const batch = undoStack.pop()
      if (!batch) return { restored: [], skippedUserModified: [] }
      const restored = []
      const skippedUserModified = []
      for (let i = batch.entries.length - 1; i >= 0; i -= 1) {
        const { ref: fieldRef, beforeValue, afterValue } = batch.entries[i]
        const field = fields.get(fieldRef)
        if (!field) continue
        const current = field.getValue()
        if (!deepEqual(current, afterValue)) {
          skippedUserModified.push({
            ref: fieldRef,
            currentValue: current,
            expectedAgentValue: afterValue
          })
          continue
        }
        field.setValue(beforeValue, { source: 'undo' })
        aiTouchedFields.delete(fieldRef)
        restored.push(fieldRef)
      }
      if (restored.length) {
        scope.bumpDataRevision({ source: 'user' })
      }
      return { opId: batch.opId, restored, skippedUserModified }
    }
  }

  const unregister = uiAgentBridge.registerScope(scope)

  onActivated(() => {
    active.value = true
    scope.currentGeneration += 1
  })

  onDeactivated(() => {
    active.value = false
    activeTarget.value = null
    scope.currentGeneration += 1
  })

  onBeforeUnmount(() => {
    active.value = false
    activeTarget.value = null
    unregister()
  })

  return scope
}

export function useChoiceSource({ context = () => ({}), search, resolve, totalCount = () => 0 }) {
  let version = 1
  const contextKey = computed(() => JSON.stringify(context() || {}))
  let lastContextJson = contextKey.value

  function checkContextVersion() {
    const ctx = context() || {}
    const nextJson = JSON.stringify(ctx)
    if (nextJson !== lastContextJson) {
      lastContextJson = nextJson
      version += 1
    }
    return { ctx, optionsVersion: version }
  }

  return {
    contextKey,
    getMeta() {
      const { ctx, optionsVersion } = checkContextVersion()
      return {
        context: ctx,
        optionsVersion,
        total: typeof totalCount === 'function' ? totalCount(ctx) : totalCount
      }
    },
    async search({ keyword = '', page = 1, pageSize = 10, signal } = {}) {
      const { ctx, optionsVersion } = checkContextVersion()
      const result = await search({ keyword, page, pageSize, context: ctx, signal })
      return {
        ...result,
        context: ctx,
        optionsVersion
      }
    },
    async resolve({ values = [], signal } = {}) {
      const { ctx } = checkContextVersion()
      return resolve({ values, context: ctx, signal })
    }
  }
}

export function useAiCollection(scope, config) {
  const unregister = scope.registerCollection(config.id, config)
  onBeforeUnmount(unregister)
  return config
}

export function defineEntityPicker({ search, resolve, applySelection }) {
  return { search, resolve, applySelection }
}

export function useAiPicker(scope, config) {
  const unregister = scope.registerPicker(config.id, config)
  onBeforeUnmount(unregister)
  return config
}
