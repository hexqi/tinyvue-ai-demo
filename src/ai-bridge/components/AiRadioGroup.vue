<script setup>
import { inject, onBeforeUnmount } from 'vue'
import TinyRadioGroup from '@opentiny/vue-radio-group'
import TinyRadio from '@opentiny/vue-radio'
import { AI_FIELD_META_KEY, AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  modelValue: { type: [String, Number, Boolean], default: '' },
  options: { type: Array, required: true },
  disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue'])
const scopeCtx = inject(AI_SCOPE_KEY, null)
const fieldMeta = inject(AI_FIELD_META_KEY, null)

function onUserChange(val) {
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
    type: 'radio-group',
    aiHint: fieldMeta.aiHint,
    getHint: fieldMeta.getHint,
    getDisabledReason: fieldMeta.getDisabledReason,
    getDependsOn: fieldMeta.getDependsOn,
    getAffects: fieldMeta.getAffects,
    hasOpaqueValidator: fieldMeta.hasOpaqueValidator,
    getOptions: () => props.options || [],
    getValue: () => props.modelValue,
    setValue: (val) => {
      emit('update:modelValue', val)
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
  <TinyRadioGroup :model-value="modelValue" :disabled="disabled" @update:model-value="onUserChange">
    <TinyRadio
      v-for="item in options"
      :key="item.value"
      :label="item.value"
      :disabled="Boolean(item.disabled)"
      :title="item.disabled && item.disabledReason ? item.disabledReason : undefined"
    >
      {{ item.label }}
    </TinyRadio>
  </TinyRadioGroup>
</template>
