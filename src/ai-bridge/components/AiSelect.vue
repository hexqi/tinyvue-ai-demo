<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import TinySelect from '@opentiny/vue-select'
import TinyOption from '@opentiny/vue-option'
import { AI_FIELD_META_KEY, AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  options: { type: Array, default: null },
  optionsSource: { type: Object, default: null },
  placeholder: { type: String, default: '请选择' },
  disabled: { type: Boolean, default: false },
  clearable: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue'])
const scopeCtx = inject(AI_SCOPE_KEY, null)
const fieldMeta = inject(AI_FIELD_META_KEY, null)

const remoteItems = ref([])
const resolvedSelected = ref(null)
const loading = ref(false)
let searchSeq = 0
let resolveSeq = 0

async function loadFromSource(keyword = '') {
  if (!props.optionsSource) return
  const seq = ++searchSeq
  loading.value = true
  try {
    const res = await props.optionsSource.search({ keyword, page: 1, pageSize: 20 })
    if (seq === searchSeq) {
      remoteItems.value = res.items || []
    }
  } finally {
    if (seq === searchSeq) loading.value = false
  }
}

// F011: Watch ChoiceSource contextKey (e.g., region change) -> clear stale items & reload
if (props.optionsSource?.contextKey) {
  watch(
    () => props.optionsSource.contextKey.value,
    () => {
      searchSeq += 1
      resolveSeq += 1
      remoteItems.value = []
      resolvedSelected.value = null
      loadFromSource('')
    }
  )
}

watch(
  () => props.modelValue,
  async (val) => {
    // F015: Always invalidate any older in-flight resolve on modelValue change (including clear)
    const seq = ++resolveSeq
    if (!props.optionsSource || !val) {
      resolvedSelected.value = null
      return
    }
    const existing = remoteItems.value.find((item) => item.value === val)
    if (existing) {
      resolvedSelected.value = existing
      return
    }
    const found = await props.optionsSource.resolve({ values: [val] })
    if (seq === resolveSeq) {
      resolvedSelected.value = found[0] || null
    }
  },
  { immediate: true }
)

if (props.optionsSource) {
  loadFromSource('')
}

const displayedOptions = computed(() => {
  if (!props.optionsSource) return props.options || []
  const list = [...remoteItems.value]
  if (resolvedSelected.value && !list.some((o) => o.value === resolvedSelected.value.value)) {
    list.unshift(resolvedSelected.value)
  }
  return list
})

async function onUserChange(val) {
  // F015: Invalidate any prior in-flight manual resolve on EVERY new selection/clear/same-value intent
  const seq = ++resolveSeq
  if (Object.is(val, props.modelValue)) return
  // F011: Manual selection on ChoiceSource also verifies against current context
  if (props.optionsSource && val !== '' && val !== null && val !== undefined) {
    const found = await props.optionsSource.resolve({ values: [val] })
    if (seq !== resolveSeq) return
    if (!found.some((item) => item.value === val && !item.disabled)) {
      fieldMeta?.setError?.('所选选项不属于当前有效上下文')
      return
    }
  }
  emit('update:modelValue', val)
  if (scopeCtx?.scope && fieldMeta?.prop) {
    scopeCtx.scope.bumpDataRevision({ source: 'user' })
    scopeCtx.scope.clearFieldTouched(fieldMeta.prop, { source: 'user' })
    fieldMeta.setError('')
  }
}

if (scopeCtx?.scope && fieldMeta?.prop) {
  const unregister = scopeCtx.scope.registerField({
    ref: fieldMeta.prop,
    label: fieldMeta.label,
    type: 'select',
    aiHint: fieldMeta.aiHint,
    getHint: fieldMeta.getHint,
    getDisabledReason: fieldMeta.getDisabledReason,
    getDependsOn: fieldMeta.getDependsOn,
    getAffects: fieldMeta.getAffects,
    hasOpaqueValidator: fieldMeta.hasOpaqueValidator,
    choiceSource: props.optionsSource || null,
    getOptions: props.optionsSource ? null : () => props.options || [],
    getValue: () => props.modelValue,
    setValue: (val) => {
      emit('update:modelValue', val ?? '')
      fieldMeta.setError('')
    },
    isWritable: () => !props.disabled,
    isRequired: fieldMeta.isRequired,
    getRules: fieldMeta.getRules,
    getError: fieldMeta.getError,
    setError: fieldMeta.setError
  })
  onBeforeUnmount(unregister)
}
</script>

<template>
  <TinySelect
    :model-value="modelValue"
    :placeholder="placeholder"
    :disabled="disabled"
    :clearable="clearable"
    :filterable="Boolean(optionsSource)"
    :remote="Boolean(optionsSource)"
    :remote-method="optionsSource ? loadFromSource : undefined"
    :loading="loading"
    @update:model-value="onUserChange"
  >
    <TinyOption
      v-for="item in displayedOptions"
      :key="item.value"
      :label="item.label"
      :value="item.value"
      :disabled="Boolean(item.disabled)"
      :title="item.disabled && item.disabledReason ? item.disabledReason : undefined"
    />
  </TinySelect>
</template>
