<script setup>
import { computed, inject, provide, ref, watch } from 'vue'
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
const itemWrapperRef = ref(null)

const isTouched = computed(() => Boolean(scopeCtx?.scope?.aiTouchedFields?.has(props.prop)))
const isAiActive = computed(() => scopeCtx?.scope?.activeTarget?.value?.ref === props.prop)

watch(isAiActive, (active) => {
  if (active && itemWrapperRef.value?.scrollIntoView) {
    itemWrapperRef.value.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
})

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
  <div
    ref="itemWrapperRef"
    class="ai-form-item-shell"
    :class="{ 'is-ai-active': isAiActive, 'is-ai-touched': isTouched }"
    :data-ai-ref="prop"
    :data-ai-active="isAiActive ? 'true' : undefined"
  >
    <TinyFormItem :prop="prop" :required="computedRequired" class="ai-form-item">
      <template #label>
        <span class="ai-field-label">
          <span>{{ label }}</span>
          <span v-if="isAiActive" class="ai-active-pill">AI 正在修改</span>
          <span v-else-if="isTouched" class="ai-touched-pill" title="已由 WebMCP 工具填充">AI 已填</span>
        </span>
      </template>
      <slot />
    </TinyFormItem>
  </div>
</template>
