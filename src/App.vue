<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppHeader from './components/AppHeader.vue'
import SceneSidebar from './components/SceneSidebar.vue'
import { SCENES, PLANNED_SCENES, DEFAULT_SCENE_ID } from './scenes/sceneConfig'

const activeSceneId = ref(DEFAULT_SCENE_ID)
const sidebarCollapsed = ref(false)
const mobileDrawerOpen = ref(false)
const activeScene = computed(
  () => SCENES.find((scene) => scene.id === activeSceneId.value) || SCENES[0]
)
let previousFocus = null
let desktopMediaQuery = null

function selectScene(id) {
  if (SCENES.some((scene) => scene.id === id)) activeSceneId.value = id
  mobileDrawerOpen.value = false
}

function handleDesktopBreakpoint(event) {
  if (event.matches && mobileDrawerOpen.value) {
    mobileDrawerOpen.value = false
  }
}

watch(mobileDrawerOpen, async (open) => {
  if (open) {
    previousFocus = document.activeElement
    document.body.style.overflow = 'hidden'
    await nextTick()
    document.querySelector('#scene-sidebar button')?.focus()
  } else {
    document.body.style.overflow = ''
    await nextTick()
    previousFocus?.focus?.()
    previousFocus = null
  }
})

onMounted(() => {
  desktopMediaQuery = window.matchMedia('(min-width: 961px)')
  desktopMediaQuery.addEventListener('change', handleDesktopBreakpoint)
})

onBeforeUnmount(() => {
  desktopMediaQuery?.removeEventListener('change', handleDesktopBreakpoint)
  document.body.style.overflow = ''
})
</script>

<template>
  <a class="skip-link" href="#main-content">跳到场景内容</a>
  <div class="app-shell" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <AppHeader
      :sidebar-collapsed="sidebarCollapsed"
      :mobile-drawer-open="mobileDrawerOpen"
      :active-scene-title="activeScene.title"
      :inert="mobileDrawerOpen || undefined"
      @toggle-desktop-sidebar="sidebarCollapsed = !sidebarCollapsed"
      @toggle-mobile-drawer="mobileDrawerOpen = !mobileDrawerOpen"
    />
    <SceneSidebar
      :scenes="SCENES"
      :planned-scenes="PLANNED_SCENES"
      :active-scene-id="activeSceneId"
      :collapsed="sidebarCollapsed"
      :mobile-open="mobileDrawerOpen"
      @select-scene="selectScene"
      @close-mobile="mobileDrawerOpen = false"
    />
    <main
      id="main-content"
      class="main-content"
      :inert="mobileDrawerOpen || undefined"
      tabindex="-1"
    >
      <KeepAlive><component :is="activeScene.component" :key="activeScene.id" /></KeepAlive>
    </main>
  </div>
</template>
