<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps({
  scenes: {
    type: Array,
    required: true
  },
  plannedScenes: {
    type: Array,
    default: () => []
  },
  activeSceneId: {
    type: String,
    required: true
  },
  collapsed: {
    type: Boolean,
    default: false
  },
  mobileOpen: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['select-scene', 'close-mobile'])
const sidebarRef = ref(null)

function onWindowKeydown(event) {
  if (event.key === 'Escape' && props.mobileOpen) {
    event.preventDefault()
    emit('close-mobile')
  }
}

function onSidebarKeydown(event) {
  if (!props.mobileOpen || event.key !== 'Tab' || !sidebarRef.value) return
  const focusables = [
    ...sidebarRef.value.querySelectorAll(
      'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ].filter((el) => el.offsetParent !== null)
  if (!focusables.length) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown)
})
</script>

<template>
  <div
    v-if="mobileOpen"
    class="sidebar-backdrop"
    aria-hidden="true"
    @click="emit('close-mobile')"
  ></div>

  <aside
    id="scene-sidebar"
    ref="sidebarRef"
    class="scene-sidebar"
    :class="{ 'is-collapsed': collapsed, 'is-mobile-open': mobileOpen }"
    aria-label="场景导航"
    :role="mobileOpen ? 'dialog' : undefined"
    :aria-modal="mobileOpen ? true : undefined"
    @keydown="onSidebarKeydown"
  >
    <div class="sidebar-mobile-bar mobile-only">
      <span class="sidebar-mobile-title">场景导航</span>
      <button
        type="button"
        class="icon-btn"
        aria-label="关闭场景导航"
        @click="emit('close-mobile')"
      >
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M5 5l10 10M15 5L5 15"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>

    <nav class="sidebar-nav" aria-label="可用与规划场景">
      <div class="nav-group">
        <p class="nav-group-label">可用场景</p>
        <ul class="nav-list">
          <li v-for="scene in scenes" :key="scene.id">
            <button
              type="button"
              class="nav-item"
              :class="{ 'is-active': scene.id === activeSceneId }"
              :aria-current="scene.id === activeSceneId ? 'page' : undefined"
              :aria-label="collapsed && !mobileOpen ? scene.title : undefined"
              :title="collapsed && !mobileOpen ? scene.title : undefined"
              @click="emit('select-scene', scene.id)"
            >
              <span class="nav-icon" aria-hidden="true">
                <svg
                  v-if="scene.icon === 'form'"
                  viewBox="0 0 20 20"
                  width="18"
                  height="18"
                  fill="none"
                >
                  <rect
                    x="3.25"
                    y="3.25"
                    width="13.5"
                    height="13.5"
                    rx="2"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                  <path
                    d="M6.5 7.5h7M6.5 10.5h7M6.5 13.5h4.5"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                </svg>
                <svg v-else viewBox="0 0 20 20" width="18" height="18" fill="none">
                  <rect
                    x="2.75"
                    y="3.5"
                    width="14.5"
                    height="13"
                    rx="2"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                  <path d="M2.75 8h14.5M8 8v8.5" stroke="currentColor" stroke-width="1.5" />
                </svg>
              </span>
              <span class="nav-content">
                <span class="nav-title">{{ scene.title }}</span>
                <span class="nav-meta-row">
                  <span class="nav-meta">{{ scene.category }}</span>
                  <span class="nav-badge is-ready">{{ scene.badge }}</span>
                </span>
              </span>
            </button>
          </li>
        </ul>
      </div>

      <div v-if="plannedScenes.length" class="nav-group">
        <p class="nav-group-label">规划中</p>
        <ul class="nav-list">
          <li v-for="item in plannedScenes" :key="item.id">
            <div
              class="nav-item is-planned"
              aria-disabled="true"
              :title="collapsed && !mobileOpen ? `${item.title}（${item.badge}）` : undefined"
            >
              <span class="nav-icon" aria-hidden="true">
                <svg
                  v-if="item.icon === 'form'"
                  viewBox="0 0 20 20"
                  width="18"
                  height="18"
                  fill="none"
                >
                  <rect
                    x="3.25"
                    y="3.25"
                    width="13.5"
                    height="13.5"
                    rx="2"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                  <path
                    d="M6.5 7.5h7M6.5 10.5h7M6.5 13.5h4.5"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                </svg>
                <svg v-else viewBox="0 0 20 20" width="18" height="18" fill="none">
                  <path
                    d="M5 4.5v11M5 7.5h4.5M5 13h4.5"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                  <rect
                    x="9.5"
                    y="5.5"
                    width="6"
                    height="4"
                    rx="1"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                  <rect
                    x="9.5"
                    y="11"
                    width="6"
                    height="4"
                    rx="1"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                </svg>
              </span>
              <span class="nav-content">
                <span class="nav-title">{{ item.title }}</span>
                <span class="nav-meta-row">
                  <span class="nav-meta">{{ item.category }}</span>
                  <span class="nav-badge is-planned">{{ item.badge }}</span>
                </span>
              </span>
            </div>
          </li>
        </ul>
      </div>
    </nav>

    <div class="sidebar-footer">
      <span class="sidebar-note-kicker">持续探索组件 AI 能力</span>
      <p class="sidebar-note-title">一个场景，一种新可能。</p>
      <p class="sidebar-note-text">从工具调用开始，连接更多业务场景。</p>
    </div>
  </aside>
</template>
