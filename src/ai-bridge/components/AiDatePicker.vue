<script setup>
import { inject, onBeforeUnmount } from 'vue'
import TinyDatePicker from '@opentiny/vue-date-picker'
import { AI_FIELD_META_KEY, AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '选择日期' },
  disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue'])
const scopeCtx = inject(AI_SCOPE_KEY, null)
const fieldMeta = inject(AI_FIELD_META_KEY, null)

function onUserChange(val) {
  const next = val || ''
  if (Object.is(next, props.modelValue || '')) return
  emit('update:modelValue', next)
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
    type: 'date-picker',
    aiHint: fieldMeta.aiHint,
    getHint: fieldMeta.getHint,
    getDisabledReason: fieldMeta.getDisabledReason,
    getDependsOn: fieldMeta.getDependsOn,
    getAffects: fieldMeta.getAffects,
    hasOpaqueValidator: fieldMeta.hasOpaqueValidator,
    getValue: () => props.modelValue,
    setValue: (val) => {
      emit('update:modelValue', val || '')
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
  <TinyDatePicker
    :model-value="modelValue"
    value-format="yyyy-MM-dd"
    :placeholder="placeholder"
    :disabled="disabled"
    @update:model-value="onUserChange"
  />
</template>
