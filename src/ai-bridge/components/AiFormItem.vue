<script setup>
import { computed, inject, provide, ref } from 'vue'
import TinyFormItem from '@opentiny/vue-form-item'
import { AI_FIELD_META_KEY, AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  prop: { type: String, required: true },
  label: { type: String, required: true },
  required: { type: Boolean, default: false },
  aiHint: { type: String, default: '' },
  hasOpaqueValidator: { type: Boolean, default: false }
})

const scopeCtx = inject(AI_SCOPE_KEY, null)
const errorMessage = ref('')

const isTouched = computed(() => Boolean(scopeCtx?.scope?.aiTouchedFields?.has(props.prop)))

const computedRequired = computed(() => {
  if (props.required) return true
  const rules = scopeCtx?.getRulesForProp?.(props.prop) || []
  return rules.some((r) => Boolean(r.required))
})

provide(AI_FIELD_META_KEY, {
  prop: props.prop,
  label: props.label,
  aiHint: props.aiHint,
  hasOpaqueValidator: props.hasOpaqueValidator,
  isRequired: () => computedRequired.value,
  getRules: () => scopeCtx?.getRulesForProp?.(props.prop) || [],
  getError: () => errorMessage.value,
  setError: (msg) => {
    errorMessage.value = msg || ''
  }
})
</script>

<template>
  <TinyFormItem
    :prop="prop"
    :required="computedRequired"
    class="ai-form-item"
    :class="{ 'is-ai-touched': isTouched }"
  >
    <template #label>
      <span class="ai-field-label">
        <span>{{ label }}</span>
        <span v-if="isTouched" class="ai-touched-pill" title="已由 WebMCP 工具填充">AI 已填</span>
      </span>
    </template>
    <slot />
  </TinyFormItem>
</template>
