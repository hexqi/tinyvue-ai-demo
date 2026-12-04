<script setup>
defineProps({
  scenes: {
    type: Array,
    required: true
  },
  activeSceneId: {
    type: String,
    required: true
  },
  apiToken: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['select-scene', 'update:apiToken'])

function handleTokenInput(event) {
  emit('update:apiToken', event.target.value)
}

function clearToken() {
  emit('update:apiToken', '')
}
</script>

<template>
  <header class="app-header">
    <div class="header-inner">
      <div class="brand">
        <span class="brand-title">TinyVue AI</span>
      </div>

      <nav class="header-nav" aria-label="场景切换">
        <button
          v-for="scene in scenes"
          :key="scene.id"
          type="button"
          class="header-tab"
          :class="{ 'is-active': scene.id === activeSceneId }"
          :aria-current="scene.id === activeSceneId ? 'page' : undefined"
          @click="emit('select-scene', scene.id)"
        >
          {{ scene.title }}
        </button>
      </nav>

      <div class="header-right">
        <div class="header-token-box">
          <label for="header-bearer-token" class="sr-only">Bearer Token</label>
          <input
            id="header-bearer-token"
            type="password"
            class="header-token-input"
            data-testid="header-token-input"
            :value="apiToken"
            placeholder="Bearer Token（可选）"
            autocomplete="off"
            spellcheck="false"
            title="输入用户 Bearer Token，自动缓存并携带至 AI 接口 Authorization 请求头"
            @input="handleTokenInput"
          />
          <button
            v-if="apiToken"
            type="button"
            class="header-token-clear"
            data-testid="header-token-clear"
            aria-label="清除 Bearer Token"
            title="清除 Token"
            @click="clearToken"
          >
            ×
          </button>
        </div>
        <a
          class="header-link"
          href="https://github.com/hexqi/tinyvue-ai-demo"
          target="_blank"
          rel="noopener noreferrer"
          >GitHub</a
        >
      </div>
    </div>
  </header>
</template>
