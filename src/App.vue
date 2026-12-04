<script setup>
import { computed, ref } from 'vue'
import AppHeader from './components/AppHeader.vue'
import AiChatDrawer from './components/AiChatDrawer.vue'
import { loadSavedBearerToken, saveBearerToken } from './ai-chat/llmClient'
import { SCENES, DEFAULT_SCENE_ID } from './scenes/sceneConfig'

const activeSceneId = ref(DEFAULT_SCENE_ID)
const apiToken = ref(loadSavedBearerToken())

const activeScene = computed(
  () => SCENES.find((scene) => scene.id === activeSceneId.value) || SCENES[0]
)

function selectScene(id) {
  if (SCENES.some((scene) => scene.id === id)) {
    activeSceneId.value = id
  }
}

function updateApiToken(rawValue) {
  apiToken.value = rawValue
  saveBearerToken(rawValue)
}
</script>

<template>
  <a class="skip-link" href="#main-content">跳到场景内容</a>
  <div class="app-shell">
    <AppHeader
      :scenes="SCENES"
      :active-scene-id="activeSceneId"
      :api-token="apiToken"
      @select-scene="selectScene"
      @update:api-token="updateApiToken"
    />
    <main id="main-content" class="main-content" tabindex="-1">
      <KeepAlive><component :is="activeScene.component" :key="activeScene.id" /></KeepAlive>
    </main>
    <AiChatDrawer
      :active-scene-id="activeScene.id"
      :active-scene-title="activeScene.shortTitle"
      :api-token="apiToken"
    />
  </div>
</template>
