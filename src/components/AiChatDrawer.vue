<script setup>
import { computed, h, markRaw, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  TrChat,
  errorStatePlugin,
  useChatRuntimeFromConversation
} from '@opentiny/tiny-robot-chat'
import { useConversation } from '@opentiny/tiny-robot-kit'
import { IconAi, IconClose, IconHistory, IconNewSession } from '@opentiny/tiny-robot-svgs'
import {
  FALLBACK_MODELS,
  createOpenAiResponseProvider,
  createSafeConversationStorage,
  fetchAvailableModels,
  loadSavedBearerToken,
  normalizeBearerToken,
  saveBearerToken
} from '../ai-chat/llmClient'
import { SCENE_CHAT_META, createWebMcpChatBridge } from '../ai-chat/webMcpBridge'

const props = defineProps({
  activeSceneId: {
    type: String,
    required: true
  },
  activeSceneTitle: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['open-change'])

const iconAiRaw = markRaw(IconAi)
// Avoid rendering a second IconAi inside the hidden leftAside rail, because
// @opentiny/tiny-robot-svgs IconAi embeds static clipPath/gradient IDs that break
// visible IconAi instances in Chromium when an earlier DOM copy is display:none.
const brandLogoIcon = markRaw({
  name: 'AiChatBrandLogo',
  render() {
    return h(
      'svg',
      {
        width: '1em',
        height: '1em',
        viewBox: '0 0 30 30',
        fill: 'none',
        'aria-hidden': 'true'
      },
      [
        h('rect', { x: '2', y: '4', width: '26', height: '19', rx: '9.5', fill: '#1476FF' }),
        h('path', { d: 'M9.8 26.2L9.8 20L4.2 20L8.6 26.4C9 27 9.8 26.8 9.8 26.2Z', fill: '#1476FF' }),
        h('circle', { cx: '11.5', cy: '13.5', r: '1.8', fill: '#FFFFFF' }),
        h('circle', { cx: '18.5', cy: '13.5', r: '1.8', fill: '#FFFFFF' })
      ]
    )
  }
})

const isOpen = ref(false)
const hasMountedChat = ref(false)
const isMobile = ref(false)
const sceneGeneration = ref(1)
const visualStepDemo = ref(true)
const apiToken = ref(loadSavedBearerToken())

const models = ref([...FALLBACK_MODELS])
const selectedModelId = ref(FALLBACK_MODELS[0].id)
const modelsLoading = ref(false)
const modelsError = ref('')
const modelsLoaded = ref(false)
const runtimeError = ref('')
const isLeftAsideOpen = ref(false)

const drawerRef = ref(null)
const triggerRef = ref(null)
const chatRef = ref(null)
const popoverHostRef = ref(null)
let closeLeftAsideHandler = null
let modelsAbortController = null
let mobileMediaQuery = null
let tokenRefreshTimer = null

const activeSceneIdRef = computed(() => props.activeSceneId)
const sceneMeta = computed(
  () => SCENE_CHAT_META[props.activeSceneId] || SCENE_CHAT_META['form-ai-bridge']
)

let conversation = null

const bridge = createWebMcpChatBridge({
  activeSceneId: activeSceneIdRef,
  sceneGeneration,
  visualStepDemo,
  getActiveConversationId: () => conversation?.activeConversationId.value ?? null
})

const responseProvider = createOpenAiResponseProvider({
  getFallbackModelId: () => selectedModelId.value,
  getAuthToken: () => apiToken.value
})

conversation = useConversation({
  autoSaveMessages: true,
  autoSaveThrottle: 200,
  storage: createSafeConversationStorage(),
  useMessageOptions: {
    requestMessageFields: ['role', 'content', 'reasoning_content', 'tool_calls', 'tool_call_id', 'name'],
    responseProvider,
    plugins: [
      errorStatePlugin({
        normalizeError(error) {
          const message = error instanceof Error ? error.message : String(error)
          return { message }
        }
      }),
      {
        name: 'tinyvue-persist-on-turn-end',
        onTurnEnd() {
          conversation?.saveMessages?.()
        }
      },
      bridge.createTurnContextPlugin({
        getSelectedModelId: () => selectedModelId.value
      }),
      bridge.createWebMcpToolPlugin()
    ]
  }
})

const modelRuntime = {
  options: computed(() => models.value),
  selectedId: computed(() => selectedModelId.value),
  select(id) {
    if (id === null) return
    if (models.value.some((item) => item.id === id)) {
      selectedModelId.value = id
    }
  }
}

const baseRuntime = useChatRuntimeFromConversation({
  conversation,
  titleGenerator: (text) => text.trim().slice(0, 18) || '新对话',
  composer: {
    model: modelRuntime
  }
})

async function stopActiveWork({ clearNotice = false } = {}) {
  bridge.clearPendingConfirmation({ clearNotice })
  await Promise.resolve(baseRuntime.actions.abort?.()).catch(() => undefined)
}

const runtime = {
  ...baseRuntime,
  actions: {
    ...baseRuntime.actions,
    abort: async () => {
      await stopActiveWork({ clearNotice: false })
    },
    send: async (payload) => {
      runtimeError.value = ''
      bridge.clearPendingConfirmation({ clearNotice: true })
      return baseRuntime.actions.send(payload)
    },
    clearActiveConversation: async () => {
      await stopActiveWork({ clearNotice: true })
      runtimeError.value = ''
      return baseRuntime.actions.clearActiveConversation()
    },
    createConversation: async (payload) => {
      await stopActiveWork({ clearNotice: true })
      runtimeError.value = ''
      return baseRuntime.actions.createConversation(payload)
    },
    switchConversation: async (id) => {
      await stopActiveWork({ clearNotice: true })
      runtimeError.value = ''
      return baseRuntime.actions.switchConversation(id)
    },
    deleteConversation: async (id) => {
      if (conversation.activeConversationId.value === id) {
        await stopActiveWork({ clearNotice: true })
      }
      return baseRuntime.actions.deleteConversation(id)
    }
  }
}

const ui = computed(() => ({
  anchor: false,
  mcp: false,
  extensions: false,
  layout: {
    showScrollToBottom: true,
    emptyState: 'start',
    contentMaxWidth: '100%',
    panelPadding: 14,
    panelGap: 10,
    leftAside: {
      mode: 'drawer',
      defaultOpen: false,
      width: 240
    }
  },
  brand: {
    name: 'TinyVue AI',
    logo: brandLogoIcon
  },
  model: {
    appendTo: '#ai-chat-popover-host'
  },
  welcome: {
    title: sceneMeta.value.welcomeTitle,
    description: sceneMeta.value.welcomeDescription,
    icon: iconAiRaw
  },
  prompts: {
    vertical: true,
    items: sceneMeta.value.prompts
  },
  labels: {
    composerPlaceholder:
      props.activeSceneId === 'grid-webmcp'
        ? '例如：新增一家成都公司，或把 TinyRobot 城市改为上海…'
        : '例如：帮我填写华东生产环境立项表单…'
  }
}))

async function loadModels({ force = false } = {}) {
  if (modelsLoading.value && !force) return
  modelsAbortController?.abort()
  const controller = new AbortController()
  modelsAbortController = controller
  modelsLoading.value = true
  modelsError.value = ''

  try {
    const fetched = await fetchAvailableModels({
      authToken: apiToken.value,
      signal: controller.signal
    })
    if (controller.signal.aborted) return
    models.value = fetched
    modelsLoaded.value = true
    if (!fetched.some((item) => item.id === selectedModelId.value)) {
      selectedModelId.value = fetched[0].id
    }
  } catch (err) {
    if (controller.signal.aborted || err?.name === 'AbortError') return
    modelsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (modelsAbortController === controller) {
      modelsLoading.value = false
    }
  }
}

function hasVisibleInnerPopover() {
  const host = popoverHostRef.value
  if (host) {
    const popups = host.querySelectorAll(
      '[role="listbox"], [role="dialog"], .tr-model-selector__panel, .tr-popover__content, [data-popper-placement]'
    )
    for (const el of popups) {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) return true
    }
    for (const child of host.children) {
      const style = window.getComputedStyle(child)
      const rect = child.getBoundingClientRect()
      if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
        return true
      }
    }
  }
  return false
}

function hasVisiblePageModal() {
  const wrappers = document.querySelectorAll('.tiny-dialog-box__wrapper')
  for (const wrapper of wrappers) {
    const style = window.getComputedStyle(wrapper)
    const rect = wrapper.getBoundingClientRect()
    if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
      return true
    }
  }
  return false
}

function dismissNestedPopovers({ includeLeftAside = true } = {}) {
  if (hasVisibleInnerPopover()) {
    if (typeof PointerEvent !== 'undefined') {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    }
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  }
  if (includeLeftAside && isLeftAsideOpen.value) {
    closeLeftAsideHandler?.()
    isLeftAsideOpen.value = false
  }
}

function updateBodyScrollLock() {
  if (typeof document === 'undefined') return
  document.body.style.overflow = isOpen.value ? 'clip' : ''
}

function openDrawer() {
  hasMountedChat.value = true
  isOpen.value = true
  emit('open-change', true)
  updateBodyScrollLock()
  if (!modelsLoaded.value && !modelsLoading.value) {
    void loadModels()
  }
  nextTick(() => {
    void Promise.resolve(chatRef.value?.focusInput?.()).catch(() => {
      drawerRef.value?.focus()
    })
  })
}

function closeDrawer({ restoreFocus = true } = {}) {
  if (!isOpen.value) return
  dismissNestedPopovers()
  isOpen.value = false
  emit('open-change', false)
  updateBodyScrollLock()
  if (restoreFocus) {
    nextTick(() => {
      triggerRef.value?.focus()
    })
  }
}

function toggleDrawer() {
  if (isOpen.value) closeDrawer({ restoreFocus: true })
  else openDrawer()
}

function bindHeaderActions(closeLeftAside) {
  closeLeftAsideHandler = closeLeftAside
  return true
}

function handleLeftAsideOpenChange(payload) {
  isLeftAsideOpen.value = Boolean(payload?.open ?? payload?.isOpen ?? payload)
}

function handleRuntimeActionError(payload) {
  // Send errors are already rendered inside the assistant message bubble by errorStatePlugin.
  if (payload?.action === 'send') return
  const err = payload?.error
  runtimeError.value = err instanceof Error ? err.message : String(err || '操作执行失败')
}

async function handleNewConversation() {
  await runtime.actions.clearActiveConversation()
  nextTick(() => {
    void Promise.resolve(chatRef.value?.focusInput?.()).catch(() => undefined)
  })
}

function handleTokenInput(event) {
  apiToken.value = event.target.value
  saveBearerToken(apiToken.value)
}

function clearToken() {
  apiToken.value = ''
  saveBearerToken('')
}

async function handlePromptClick(payload) {
  const item = payload?.item
  const text = String(item?.description || item?.label || '').trim()
  if (!text) return
  if (chatRef.value?.send) {
    await chatRef.value.send({ text })
    return
  }
  await runtime.actions.send({ text })
}

function getFocusableElements(container) {
  if (!container) return []
  const selector = [
    'button:not([disabled])',
    'a[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[contenteditable="true"]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(', ')
  return [...container.querySelectorAll(selector)].filter((el) => {
    const style = window.getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
  })
}

function onWindowKeydownCapture(event) {
  if (!isOpen.value) return

  if (event.key === 'Escape') {
    // 1. Respect higher-priority page modals (e.g. TinyDialogBox owner picker).
    if (hasVisiblePageModal()) return

    // 2. Close inner popovers (e.g. TrModelSelector dropdown) first without closing the drawer.
    if (hasVisibleInnerPopover()) {
      event.preventDefault()
      event.stopPropagation()
      dismissNestedPopovers({ includeLeftAside: false })
      return
    }

    // 3. Close inner history drawer before closing the outer AI chat drawer.
    if (isLeftAsideOpen.value && closeLeftAsideHandler) {
      event.preventDefault()
      event.stopPropagation()
      closeLeftAsideHandler()
      isLeftAsideOpen.value = false
      return
    }

    // 4. Finally close the AI chat drawer and restore trigger focus.
    event.preventDefault()
    event.stopPropagation()
    closeDrawer({ restoreFocus: true })
    return
  }

  // Mobile modal focus trap (paused when a higher-priority page modal like TinyDialogBox is open).
  if (event.key === 'Tab' && isMobile.value && drawerRef.value) {
    if (hasVisiblePageModal()) return
    const focusables = getFocusableElements(drawerRef.value)
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || !drawerRef.value.contains(active)) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last || !drawerRef.value.contains(active)) {
      event.preventDefault()
      first.focus()
    }
  }
}

function syncMobileState(e) {
  isMobile.value = Boolean(e?.matches)
  updateBodyScrollLock()
}

watch(
  () => props.activeSceneId,
  () => {
    sceneGeneration.value += 1
    runtimeError.value = ''
    void stopActiveWork({ clearNotice: true })
  }
)

watch(
  () => normalizeBearerToken(apiToken.value),
  () => {
    if (!hasMountedChat.value) return
    clearTimeout(tokenRefreshTimer)
    tokenRefreshTimer = setTimeout(() => {
      void loadModels({ force: true })
    }, 350)
  }
)

onMounted(() => {
  mobileMediaQuery = window.matchMedia('(max-width: 640px)')
  isMobile.value = mobileMediaQuery.matches
  mobileMediaQuery.addEventListener('change', syncMobileState)
  window.addEventListener('keydown', onWindowKeydownCapture, true)
})

onBeforeUnmount(() => {
  clearTimeout(tokenRefreshTimer)
  modelsAbortController?.abort()
  mobileMediaQuery?.removeEventListener('change', syncMobileState)
  window.removeEventListener('keydown', onWindowKeydownCapture, true)
  document.body.style.overflow = ''
  bridge.clearPendingConfirmation({ clearNotice: false })
  void Promise.resolve(baseRuntime.actions.abort?.()).catch(() => undefined)
})
</script>

<template>
  <button
    v-if="!isOpen"
    ref="triggerRef"
    type="button"
    class="ai-chat-fab"
    data-testid="ai-chat-trigger"
    aria-label="打开 AI 助手"
    :aria-expanded="isOpen"
    aria-controls="ai-chat-drawer-panel"
    title="打开 AI 助手"
    @click="toggleDrawer"
  >
    <IconAi class="ai-chat-fab-icon" aria-hidden="true" />
  </button>

  <div
    v-if="isOpen && isMobile"
    class="ai-chat-backdrop"
    aria-hidden="true"
    @click="closeDrawer({ restoreFocus: true })"
  ></div>

  <aside
    v-if="hasMountedChat"
    v-show="isOpen"
    id="ai-chat-drawer-panel"
    ref="drawerRef"
    class="ai-chat-drawer"
    :class="{ 'is-mobile': isMobile }"
    data-testid="ai-chat-drawer"
    :role="isMobile ? 'dialog' : 'complementary'"
    :aria-modal="isMobile ? 'true' : undefined"
    aria-label="AI 助手"
    tabindex="-1"
  >
    <TrChat
      ref="chatRef"
      class="ai-chat-tr-chat"
      :runtime="runtime"
      :ui="ui"
      @prompt-click="handlePromptClick"
      @left-aside-open-change="handleLeftAsideOpenChange"
      @runtime-action-error="handleRuntimeActionError"
    >
      <template #layout-header="{ title, toggleLeftAside, closeLeftAside }">
        <div
          class="ai-chat-header-wrap"
          :data-bound="bindHeaderActions(closeLeftAside)"
        >
          <div class="ai-chat-header">
            <div class="ai-chat-header-left">
              <button
                type="button"
                class="ai-chat-icon-btn"
                data-testid="ai-chat-history-btn"
                aria-label="会话历史"
                title="会话历史"
                @click="toggleLeftAside"
              >
                <IconHistory aria-hidden="true" />
              </button>
              <button
                type="button"
                class="ai-chat-icon-btn"
                data-testid="ai-chat-new-btn"
                aria-label="新建对话"
                title="新建对话"
                @click="handleNewConversation"
              >
                <IconNewSession aria-hidden="true" />
              </button>
              <div class="ai-chat-title-group">
                <strong class="ai-chat-title">{{ title || 'AI 助手' }}</strong>
                <span class="ai-chat-scene-badge" data-testid="ai-chat-scene-badge">
                  {{ activeSceneTitle }}
                </span>
              </div>
            </div>

            <div class="ai-chat-header-right">
              <label
                v-if="activeSceneId === 'form-ai-bridge'"
                class="ai-chat-step-toggle"
                title="AI 填写表单时逐步展示红色虚线框高亮"
              >
                <input
                  v-model="visualStepDemo"
                  type="checkbox"
                  data-testid="ai-chat-visual-step-toggle"
                />
                <span>逐步演示</span>
              </label>
              <button
                type="button"
                class="ai-chat-icon-btn"
                data-testid="ai-chat-close"
                aria-label="关闭 AI 助手"
                title="关闭"
                @click="closeDrawer({ restoreFocus: true })"
              >
                <IconClose aria-hidden="true" />
              </button>
            </div>
          </div>

          <div class="ai-chat-token-bar">
            <label for="ai-chat-bearer-token" class="ai-chat-token-label">Bearer Token</label>
            <div class="ai-chat-token-field">
              <input
                id="ai-chat-bearer-token"
                type="password"
                class="ai-chat-token-input"
                data-testid="ai-chat-token-input"
                :value="apiToken"
                placeholder="输入用户 Token 提升额度（可选，本地缓存）"
                autocomplete="off"
                spellcheck="false"
                @input="handleTokenInput"
              />
              <button
                v-if="apiToken"
                type="button"
                class="ai-chat-token-clear"
                data-testid="ai-chat-token-clear"
                aria-label="清除 Bearer Token"
                title="清除 Token"
                @click="clearToken"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      </template>

      <template #composer-before>
        <div v-if="modelsError" class="ai-chat-banner is-warning" data-testid="ai-chat-models-error" role="status">
          <span>{{ modelsError }}（当前使用默认模型 {{ selectedModelId }}）</span>
          <button
            type="button"
            class="ai-chat-inline-btn"
            :disabled="modelsLoading"
            @click="loadModels({ force: true })"
          >
            {{ modelsLoading ? '加载中…' : '重试' }}
          </button>
        </div>

        <div v-if="runtimeError" class="ai-chat-banner is-error" data-testid="ai-chat-runtime-error" role="alert">
          <span>{{ runtimeError }}</span>
          <button type="button" class="ai-chat-inline-btn" @click="runtimeError = ''">关闭</button>
        </div>

        <div
          v-if="bridge.pendingConfirmation.value"
          class="ai-chat-confirm-card"
          data-testid="ai-chat-confirm-card"
          role="region"
          aria-label="高危操作人工确认"
        >
          <div class="ai-chat-confirm-head">
            <strong>需要人工确认：{{ bridge.pendingConfirmation.value.action }}</strong>
            <span class="ai-chat-confirm-meta">
              版本 #{{ bridge.pendingConfirmation.value.dataRevision }}
            </span>
          </div>
          <p class="ai-chat-confirm-desc">{{ bridge.pendingConfirmation.value.message }}</p>
          <div class="ai-chat-confirm-actions">
            <button
              type="button"
              class="primary-button"
              data-testid="ai-chat-confirm-btn"
              :disabled="bridge.confirmationState.value === 'running'"
              @click="bridge.confirmPendingAction()"
            >
              {{ bridge.confirmationState.value === 'running' ? '执行中…' : '确认并执行' }}
            </button>
            <button
              type="button"
              class="action-button"
              data-testid="ai-chat-cancel-confirm-btn"
              :disabled="bridge.confirmationState.value === 'running'"
              @click="bridge.cancelPendingAction()"
            >
              取消
            </button>
          </div>
        </div>

        <div
          v-else-if="bridge.confirmationNotice.value"
          class="ai-chat-banner"
          :class="{
            'is-success': bridge.confirmationState.value === 'success',
            'is-error': bridge.confirmationState.value === 'error'
          }"
          data-testid="ai-chat-confirm-notice"
          role="status"
        >
          <span>{{ bridge.confirmationNotice.value }}</span>
          <button
            type="button"
            class="ai-chat-inline-btn"
            @click="bridge.clearPendingConfirmation({ clearNotice: true })"
          >
            关闭
          </button>
        </div>
      </template>
    </TrChat>

    <div
      id="ai-chat-popover-host"
      ref="popoverHostRef"
      class="ai-chat-popover-host"
    ></div>
  </aside>
</template>
