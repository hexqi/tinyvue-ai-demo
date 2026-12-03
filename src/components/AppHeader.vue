<script setup>
defineProps({
  sidebarCollapsed: {
    type: Boolean,
    default: false
  },
  mobileDrawerOpen: {
    type: Boolean,
    default: false
  },
  activeSceneTitle: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['toggle-desktop-sidebar', 'toggle-mobile-drawer'])
</script>

<template>
  <header class="app-header">
    <div class="header-left">
      <button
        type="button"
        class="icon-btn mobile-only"
        :aria-expanded="mobileDrawerOpen"
        aria-controls="scene-sidebar"
        aria-label="切换场景导航抽屉"
        @click="emit('toggle-mobile-drawer')"
      >
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M3 5.5h14M3 10h14M3 14.5h14"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
          />
        </svg>
      </button>

      <button
        type="button"
        class="icon-btn desktop-only"
        :aria-expanded="!sidebarCollapsed"
        aria-controls="scene-sidebar"
        :aria-label="sidebarCollapsed ? '展开侧边导航' : '收起侧边导航'"
        @click="emit('toggle-desktop-sidebar')"
      >
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
          <rect
            x="2.75"
            y="3.5"
            width="14.5"
            height="13"
            rx="2.2"
            stroke="currentColor"
            stroke-width="1.5"
          />
          <path d="M7.5 3.5v13" stroke="currentColor" stroke-width="1.5" />
          <path
            v-if="sidebarCollapsed"
            d="M10.5 8l2 2-2 2"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            v-else
            d="M12.5 8l-2 2 2 2"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>

      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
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
        <div class="brand-copy">
          <span class="brand-title">TinyVue AI 能力示例</span>
          <span class="brand-subtitle">OpenTiny WebMCP 交互实验台</span>
        </div>
      </div>
    </div>

    <div class="header-right">
      <a
        class="header-link"
        href="https://github.com/hexqi/tinyvue-ai-demo"
        target="_blank"
        rel="noopener noreferrer"
        >GitHub</a
      >
      <span class="header-divider desktop-only" aria-hidden="true"></span>
      <a
        class="header-link desktop-only"
        href="https://opentiny.design/tiny-vue"
        target="_blank"
        rel="noopener noreferrer"
        >TinyVue 文档</a
      >
    </div>
  </header>
</template>
