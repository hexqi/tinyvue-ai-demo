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
      </div>
    </div>
  </header>
</template>
