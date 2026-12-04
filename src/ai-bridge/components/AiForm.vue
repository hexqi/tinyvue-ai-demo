<script setup>
import { onMounted, provide, ref } from 'vue'
import TinyForm from '@opentiny/vue-form'
import { AI_SCOPE_KEY } from '../bridge'

const props = defineProps({
  aiScope: { type: Object, required: true },
  model: { type: Object, required: true },
  rules: { type: Object, default: () => ({}) },
  labelPosition: { type: String, default: 'top' },
  labelWidth: { type: String, default: '110px' },
  validateOnRuleChange: { type: Boolean, default: false }
})

const formRef = ref(null)

provide(AI_SCOPE_KEY, {
  scope: props.aiScope,
  getRulesForProp(prop) {
    const raw = props.rules?.[prop]
    if (!raw) return []
    return Array.isArray(raw) ? raw : [raw]
  }
})

// F014: Sync user blur/change TinyForm validation events into registered fields
function onFormValidate(prop, isValid, message) {
  const field = props.aiScope.fields.get(prop)
  if (field) {
    field.setError?.(isValid ? '' : message || '校验未通过')
  }
}

async function runValidate(targetRefs) {
  const form = formRef.value
  if (!form) return { valid: true, errors: [] }

  // F007 & F014: Partial validation checks visible registered fields first
  // (prevents hanging TinyForm.validateField on hidden/unknown refs)
  // and only updates error state for targetRefs without wiping other fields' errors.
  if (Array.isArray(targetRefs) && targetRefs.length > 0) {
    const errors = []
    for (const prop of targetRefs) {
      const field = props.aiScope.fields.get(prop)
      if (!field) {
        errors.push({
          ref: prop,
          code: 'field_not_visible',
          message: `字段 ${prop} 不存在或当前未可见，无法校验`
        })
        continue
      }
      // F016: Do not silently resolve('') on timeout; let Bridge's validate_timeout handle hung validation
      const errMsg = await new Promise((resolve) => {
        form.validateField(prop, (msg) => {
          resolve(msg || '')
        })
      })
      field.setError?.(errMsg)
      if (errMsg) errors.push({ ref: prop, message: errMsg })
    }
    return { valid: errors.length === 0, errors }
  }

  // Full form validation replaces all registered field error states
  return new Promise((resolve) => {
    form.validate((valid, invalidFields) => {
      const fieldErrors = new Map()
      if (!valid && invalidFields && typeof invalidFields === 'object') {
        for (const [prop, items] of Object.entries(invalidFields)) {
          const msg = Array.isArray(items) && items[0]?.message ? items[0].message : '校验未通过'
          fieldErrors.set(prop, msg)
        }
      }
      for (const f of props.aiScope.fields.values()) {
        f.setError?.(fieldErrors.get(f.ref) || '')
      }
      const errors = [...fieldErrors.entries()].map(([fieldRef, message]) => ({
        ref: fieldRef,
        message
      }))
      resolve({ valid: Boolean(valid) && errors.length === 0, errors })
    })
  })
}

onMounted(() => {
  props.aiScope.bindFormController({
    validate: runValidate,
    clearValidate: (refs) => {
      formRef.value?.clearValidate?.(refs)
      if (Array.isArray(refs) && refs.length) {
        for (const r of refs) props.aiScope.fields.get(r)?.setError?.('')
      } else {
        for (const f of props.aiScope.fields.values()) f.setError?.('')
      }
    },
    resetFields: () => formRef.value?.resetFields?.()
  })
})

defineExpose({
  validate: runValidate,
  clearValidate: (refs) => formRef.value?.clearValidate?.(refs),
  resetFields: () => formRef.value?.resetFields?.()
})
</script>

<template>
  <TinyForm
    ref="formRef"
    :model="model"
    :rules="rules"
    :label-position="labelPosition"
    :label-width="labelWidth"
    :validate-on-rule-change="validateOnRuleChange"
    validate-type="text"
    @validate="onFormValidate"
  >
    <slot />
  </TinyForm>
</template>
