<script setup>
defineProps({
  scenes: {
    type: Array,
    required: true
  },
  activeSceneId: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['select-scene'])
</script>

<template>
  <header class="app-header">
    <div class="header-inner">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none">
            <rect x="3" y="3" width="8" height="8" rx="2" fill="currentColor" opacity="0.95" />
            <rect x="13" y="3" width="8" height="8" rx="2" fill="currentColor" opacity="0.45" />
            <rect x="3" y="13" width="8" height="8" rx="2" fill="currentColor" opacity="0.45" />
            <path
              d="M17 13.5v7M13.5 17h7"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
        </span>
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
        <a
          class="header-link"
          href="https://github.com/hexqi/tinyvue-ai-demo"
          target="_blank"
          rel="noopener noreferrer"
          >GitHub</a
        >
        <a
          class="header-link desktop-only"
          href="https://opentiny.design/tiny-vue"
          target="_blank"
          rel="noopener noreferrer"
          >TinyVue 文档</a
        >
      </div>
    </div>
  </header>
</template>
