<script setup>
import { inject, onBeforeUnmount } from 'vue'
import TinySwitch from '@opentiny/vue-switch'
import { AI_FIELD_META_KEY, AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue'])
const scopeCtx = inject(AI_SCOPE_KEY, null)
const fieldMeta = inject(AI_FIELD_META_KEY, null)

function onUserChange(val) {
  const next = Boolean(val)
  if (Object.is(next, Boolean(props.modelValue))) return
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
    type: 'switch',
    aiHint: fieldMeta.aiHint,
    getHint: fieldMeta.getHint,
    getDisabledReason: fieldMeta.getDisabledReason,
    getDependsOn: fieldMeta.getDependsOn,
    getAffects: fieldMeta.getAffects,
    hasOpaqueValidator: fieldMeta.hasOpaqueValidator,
    getValue: () => Boolean(props.modelValue),
    setValue: (val) => {
      emit('update:modelValue', Boolean(val))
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
  <TinySwitch :model-value="modelValue" :disabled="disabled" @update:model-value="onUserChange" />
</template>
