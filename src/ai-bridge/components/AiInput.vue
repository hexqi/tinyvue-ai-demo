<script setup>
import { inject, onBeforeUnmount } from 'vue'
import TinyInput from '@opentiny/vue-input'
import { AI_FIELD_META_KEY, AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  type: { type: String, default: 'text' },
  placeholder: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  readonly: { type: Boolean, default: false },
  rows: { type: Number, default: 3 }
})

const emit = defineEmits(['update:modelValue'])
const scopeCtx = inject(AI_SCOPE_KEY, null)
const fieldMeta = inject(AI_FIELD_META_KEY, null)

function onUserInput(val) {
  if (Object.is(val, props.modelValue)) return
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
    type: props.type === 'textarea' ? 'textarea' : 'input',
    aiHint: fieldMeta.aiHint,
    getHint: fieldMeta.getHint,
    getDisabledReason: fieldMeta.getDisabledReason,
    getDependsOn: fieldMeta.getDependsOn,
    getAffects: fieldMeta.getAffects,
    hasOpaqueValidator: fieldMeta.hasOpaqueValidator,
    getValue: () => props.modelValue,
    setValue: (val) => {
      emit('update:modelValue', val ?? '')
      fieldMeta.setError('')
    },
    isWritable: () => !props.disabled && !props.readonly,
    isRequired: fieldMeta.isRequired,
    getRules: fieldMeta.getRules,
    getError: fieldMeta.getError,
    setError: fieldMeta.setError
  })
  onBeforeUnmount(unregister)
}
</script>

<template>
  <TinyInput
    :model-value="modelValue"
    :type="type"
    :placeholder="placeholder"
    :disabled="disabled"
    :readonly="readonly"
    :rows="rows"
    @update:model-value="onUserInput"
  />
</template>
