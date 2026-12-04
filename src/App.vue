<script setup>
import { computed, ref } from 'vue'
import AppHeader from './components/AppHeader.vue'
import AiChatDrawer from './components/AiChatDrawer.vue'
import { SCENES, DEFAULT_SCENE_ID } from './scenes/sceneConfig'

const activeSceneId = ref(DEFAULT_SCENE_ID)
const aiChatOpen = ref(false)
const activeScene = computed(
  () => SCENES.find((scene) => scene.id === activeSceneId.value) || SCENES[0]
)

function selectScene(id) {
  if (SCENES.some((scene) => scene.id === id)) {
    activeSceneId.value = id
  }
}
</script>

<template>
  <a class="skip-link" href="#main-content">跳到场景内容</a>
  <div class="app-layout" :class="{ 'is-chat-open': aiChatOpen }">
    <div class="app-shell">
      <AppHeader
        :scenes="SCENES"
        :active-scene-id="activeSceneId"
        @select-scene="selectScene"
      />
      <main id="main-content" class="main-content" tabindex="-1">
        <KeepAlive><component :is="activeScene.component" :key="activeScene.id" /></KeepAlive>
      </main>
    </div>
    <AiChatDrawer
      :active-scene-id="activeScene.id"
      :active-scene-title="activeScene.shortTitle"
      @open-change="aiChatOpen = $event"
    />
  </div>
</template>
