import {
  computed,
  getCurrentInstance,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  reactive,
  ref
} from 'vue'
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

function cloneSafe(val) {
  if (val === undefined) return undefined
  if (val === null || typeof val !== 'object') return val
  try {
    return JSON.parse(JSON.stringify(val))
  } catch {
    return val
  }
}

export function createAiScope({
  id,
  title,
  description = '',
  extendSnapshot = null,
  waitUntilSettled = null,
  validateExtra = null,
  onActCompleted = null,
  onCascadeChange = null,
  readModelValue = null,
  writeModelValue = null,
  snapshotModel = null,
  applyModelSnapshot = null,
  reconcileAfterUndo = null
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
    onCascadeChange,
    readModelValue,
    writeModelValue,
    snapshotModel,
    applyModelSnapshot,
    reconcileAfterUndo,
    _activeCascadeLog: null,

    beginCascadeCapture() {
      const log = []
      scope._activeCascadeLog = log
      return log
    },
    endCascadeCapture() {
      const log = scope._activeCascadeLog || []
      scope._activeCascadeLog = null
      return log
    },
    recordCascadeChange({ ref: fieldRef, from, to, reason, triggeredBy = '' }) {
      if (deepEqual(from, to)) return
      const entry = {
        ref: fieldRef,
        from,
        to,
        reason,
        ...(triggeredBy ? { triggeredBy } : {})
      }
      if (Array.isArray(scope._activeCascadeLog)) {
        scope._activeCascadeLog.push(entry)
      }
      scope.onCascadeChange?.(entry)
    },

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
    clearFieldTouched(refPath, { source = 'system' } = {}) {
      aiTouchedFields.delete(refPath)
      if (source === 'user' && refPath) {
        for (const batch of undoStack) {
          batch.userEditedRefs?.add(refPath)
        }
      }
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
    clearValidate(refs) {
      formController?.clearValidate?.(refs)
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
      const entries = [...mergedMap.values()].filter(
        (entry) => !deepEqual(entry.beforeValue, entry.afterValue)
      )
      if (entries.length) {
        undoStack.push({ opId, entries, userEditedRefs: new Set() })
      }
    },
    undoLastBatch() {
      const batch = undoStack.pop()
      if (!batch) return { restored: [], skippedUserModified: [] }

      const readVal = (fieldRef) => {
        const field = fields.get(fieldRef)
        if (field) return { ok: true, value: field.getValue() }
        if (typeof scope.readModelValue === 'function') {
          return { ok: true, value: scope.readModelValue(fieldRef) }
        }
        return { ok: false, value: undefined }
      }

      const writeVal = (fieldRef, value) => {
        const field = fields.get(fieldRef)
        if (field) {
          field.setValue(value, { source: 'undo' })
        } else if (typeof scope.writeModelValue === 'function') {
          scope.writeModelValue(fieldRef, value)
        }
      }

      const remainingCandidates = []
      const skippedUserModified = []
      const protectedUserValues = new Map()
      const batchEntryRefs = new Set()

      for (let i = 0; i < batch.entries.length; i += 1) {
        const { ref: fieldRef, beforeValue, afterValue } = batch.entries[i]
        batchEntryRefs.add(fieldRef)
        const cur = readVal(fieldRef)
        if (!cur.ok) continue
        if (!deepEqual(cur.value, afterValue)) {
          const snapCur = cloneSafe(cur.value)
          skippedUserModified.push({
            ref: fieldRef,
            currentValue: snapCur,
            expectedAgentValue: cloneSafe(afterValue)
          })
          protectedUserValues.set(fieldRef, snapCur)
          continue
        }
        remainingCandidates.push({
          fieldRef,
          beforeValue,
          afterValue,
          currentValue: cloneSafe(cur.value)
        })
      }

      // Also protect any non-batch fields the user explicitly edited after this batch completed
      if (batch.userEditedRefs && batch.userEditedRefs.size > 0) {
        for (const editedRef of batch.userEditedRefs) {
          if (batchEntryRefs.has(editedRef) || protectedUserValues.has(editedRef)) continue
          const cur = readVal(editedRef)
          if (cur.ok) {
            protectedUserValues.set(editedRef, cloneSafe(cur.value))
          }
        }
      }

      const canSimulateRollback =
        protectedUserValues.size > 0 &&
        typeof scope.snapshotModel === 'function' &&
        typeof scope.applyModelSnapshot === 'function' &&
        typeof scope.readModelValue === 'function' &&
        typeof scope.writeModelValue === 'function' &&
        typeof scope.reconcileAfterUndo === 'function'

      if (canSimulateRollback && remainingCandidates.length > 0) {
        const preUndoSnapshot = scope.snapshotModel()

        const findBrokenProtectedRefs = (candidates) => {
          scope.applyModelSnapshot(preUndoSnapshot)
          for (const item of candidates) {
            scope.writeModelValue(item.fieldRef, item.beforeValue)
          }
          scope.reconcileAfterUndo()
          const broken = []
          for (const [pRef, expectedVal] of protectedUserValues.entries()) {
            const actualVal = scope.readModelValue(pRef)
            if (!deepEqual(actualVal, expectedVal)) {
              broken.push(pRef)
            }
          }
          return broken
        }

        while (remainingCandidates.length > 0) {
          const broken = findBrokenProtectedRefs(remainingCandidates)
          if (broken.length === 0) break

          let culpritIdx = -1
          let culpritConflictedRefs = broken
          for (let idx = 0; idx < remainingCandidates.length; idx += 1) {
            const withoutOne = remainingCandidates.filter((_, j) => j !== idx)
            const brokenWithout = findBrokenProtectedRefs(withoutOne)
            if (brokenWithout.length < broken.length) {
              culpritIdx = idx
              culpritConflictedRefs = broken.filter((r) => !brokenWithout.includes(r))
              break
            }
          }
          if (culpritIdx === -1) {
            culpritIdx = 0
          }
          const [removed] = remainingCandidates.splice(culpritIdx, 1)
          skippedUserModified.push({
            ref: removed.fieldRef,
            currentValue: removed.currentValue,
            expectedAgentValue: cloneSafe(removed.afterValue),
            reason: 'conflicts_with_user_modified_field',
            conflictedRefs: culpritConflictedRefs
          })
        }

        // Restore exact pre-undo state before committing the verified conflict-free candidates
        scope.applyModelSnapshot(preUndoSnapshot)
      }

      for (const { fieldRef, beforeValue } of remainingCandidates) {
        writeVal(fieldRef, beforeValue)
        aiTouchedFields.delete(fieldRef)
      }

      if (remainingCandidates.length > 0) {
        scope.reconcileAfterUndo?.()
      }

      const restored = []
      for (const { fieldRef, beforeValue } of remainingCandidates) {
        const finalVal =
          typeof scope.readModelValue === 'function'
            ? scope.readModelValue(fieldRef)
            : beforeValue
        if (deepEqual(finalVal, beforeValue)) {
          restored.push(fieldRef)
        }
      }

      if (restored.length) {
        scope.bumpDataRevision({ source: 'user' })
        scope.bumpSchemaRevision()
      }
      return { opId: batch.opId, restored, skippedUserModified }
    }
  }

  const unregister = uiAgentBridge.registerScope(scope)

  if (getCurrentInstance()) {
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
  }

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
