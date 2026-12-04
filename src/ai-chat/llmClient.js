import { markRaw } from 'vue'
import { IconAi, IconThink } from '@opentiny/tiny-robot-svgs'
import { localStorageStrategyFactory, sseStreamToGenerator } from '@opentiny/tiny-robot-kit'

export const DEFAULT_MODELS_URL =
  import.meta.env.VITE_AI_MODELS_URL || 'https://chat.bytedev.site/api/v1/llm/models'
export const DEFAULT_COMPLETIONS_URL =
  import.meta.env.VITE_AI_COMPLETIONS_URL || 'https://chat.bytedev.site/api/v1/llm/chat/completions'

export const CHAT_STORAGE_KEY = 'tinyvue-ai-demo:chat-conversations:v1'
export const API_TOKEN_STORAGE_KEY = 'tinyvue-ai-demo:api-token:v1'
export const TURN_MODEL_FIELD = '__tinyvue_turn_model_id'

/**
 * Trims and strips any redundant leading "Bearer " prefix so Authorization headers stay well-formed.
 */
export function normalizeBearerToken(raw) {
  if (typeof raw !== 'string') return ''
  return raw.trim().replace(/^Bearer\s+/i, '').trim()
}

export function loadSavedBearerToken(storageKey = API_TOKEN_STORAGE_KEY) {
  try {
    return normalizeBearerToken(window.localStorage.getItem(storageKey) || '')
  } catch {
    return ''
  }
}

export function saveBearerToken(token, storageKey = API_TOKEN_STORAGE_KEY) {
  const normalized = normalizeBearerToken(token)
  try {
    if (normalized) {
      window.localStorage.setItem(storageKey, normalized)
    } else {
      window.localStorage.removeItem(storageKey)
    }
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
  return normalized
}

const iconAiRaw = markRaw(IconAi)
const iconThinkRaw = markRaw(IconThink)

/**
 * Fallback model verified to support streaming and OpenAI tool_calls on the default gateway.
 */
export const FALLBACK_MODELS = Object.freeze([
  {
    id: 'deepseek-v4-flash',
    label: 'DeepSeek V4.1-Flash',
    description: '默认路由模型（支持流式与工具调用）',
    group: '默认模型',
    icon: iconThinkRaw,
    metadata: {
      functionCalling: true,
      reasoning: true,
      streaming: true,
      isFallback: true
    }
  }
])

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function supportsCapability(cap) {
  if (typeof cap === 'boolean') return cap
  if (isPlainObject(cap)) {
    return Object.values(cap).some((val) => val === true)
  }
  return false
}

function buildCapabilitySummary(caps) {
  if (!isPlainObject(caps)) return 'OpenAI 兼容模型'
  const tags = []
  if (caps.functionCalling !== false) tags.push('工具调用')
  if (supportsCapability(caps.reasoning)) tags.push('深度思考')
  if (caps.streaming !== false) tags.push('流式')
  if (caps.image === true) tags.push('图像')
  return tags.length ? tags.join(' · ') : '对话模型'
}

/**
 * Normalizes both gateway `{ models: [...] }` and standard OpenAI `{ data: [...] }` responses
 * into TinyRobot ChatModelOption items.
 */
export function normalizeModelsPayload(payload) {
  const rawList = Array.isArray(payload?.models)
    ? payload.models
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload)
        ? payload
        : []

  const seen = new Set()
  const normalized = []

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!id || seen.has(id)) continue

    const caps = isPlainObject(item.capabilities) ? item.capabilities : {}
    const supportsTools = caps.functionCalling !== false
    if (!supportsTools) continue

    seen.add(id)
    const hasReasoning = supportsCapability(caps.reasoning)
    const providerLabel =
      typeof item.provider === 'string' && item.provider.trim()
        ? item.provider === 'routing'
          ? '智能路由'
          : item.provider.toUpperCase()
        : '可用模型'

    normalized.push({
      id,
      label:
        typeof item.display_name === 'string' && item.display_name.trim()
          ? item.display_name.trim()
          : id,
      description: buildCapabilitySummary(caps),
      group: providerLabel,
      icon: hasReasoning ? iconThinkRaw : iconAiRaw,
      metadata: {
        provider: item.provider || '',
        type: item.type || 'chat',
        functionCalling: true,
        reasoning: hasReasoning,
        streaming: caps.streaming !== false
      }
    })
  }

  return normalized
}

export async function fetchAvailableModels({
  modelsUrl = DEFAULT_MODELS_URL,
  authToken = '',
  signal
} = {}) {
  const headers = { Accept: 'application/json' }
  const normalizedToken = normalizeBearerToken(authToken)
  if (normalizedToken) {
    headers.Authorization = `Bearer ${normalizedToken}`
  }

  const response = await fetch(modelsUrl, {
    method: 'GET',
    headers,
    signal
  })
  if (!response.ok) {
    throw new Error(`模型列表加载失败（HTTP ${response.status}）`)
  }
  const json = await response.json()
  const models = normalizeModelsPayload(json)
  if (!models.length) {
    throw new Error('接口未返回支持工具调用的可用模型')
  }
  return models
}

function hasMeaningfulDelta(delta) {
  if (!isPlainObject(delta)) return false
  if (typeof delta.content === 'string' && delta.content.length > 0) return true
  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) return true
  if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) return true
  if (typeof delta.role === 'string' && delta.role.length > 0) return true
  return false
}

/**
 * Protects `lastChoice.finish_reason` from trailing gateway summary frames
 * (`object: "chat.completion"` with empty `delta: {}`) emitted after a terminal
 * `chat.completion.chunk` (especially `finish_reason: "tool_calls"`).
 * Standard OpenAI empty-delta terminal chunks (`object: "chat.completion.chunk"`) are preserved.
 */
export async function* normalizeGatewayStream(source) {
  let sawTerminalChunk = false

  for await (const chunk of source) {
    if (!isPlainObject(chunk)) continue

    const firstChoice = Array.isArray(chunk.choices) ? chunk.choices[0] : null
    const isSummaryFrame = chunk.object === 'chat.completion'
    const hasDelta = hasMeaningfulDelta(firstChoice?.delta)
    const hasMessage = isPlainObject(firstChoice?.message)

    if (sawTerminalChunk && isSummaryFrame && !hasDelta && !hasMessage) {
      continue
    }

    if (
      chunk.object === 'chat.completion.chunk' &&
      typeof firstChoice?.finish_reason === 'string' &&
      firstChoice.finish_reason.length > 0
    ) {
      sawTerminalChunk = true
    }

    yield chunk
  }
}

/**
 * Creates a TinyRobot `responseProvider` targeting an OpenAI-compatible completions endpoint.
 * Attaches `Authorization: Bearer <token>` only when a user token is provided.
 */
export function createOpenAiResponseProvider({
  completionsUrl = DEFAULT_COMPLETIONS_URL,
  getFallbackModelId,
  getAuthToken
}) {
  return async (requestBody, abortSignal) => {
    const cleanBody = { ...requestBody }
    const lockedModel =
      typeof cleanBody[TURN_MODEL_FIELD] === 'string' && cleanBody[TURN_MODEL_FIELD].trim()
        ? cleanBody[TURN_MODEL_FIELD].trim()
        : getFallbackModelId?.()
    delete cleanBody[TURN_MODEL_FIELD]

    if (!lockedModel) {
      throw new Error('未选择可用模型，请先选择一个模型。')
    }

    const headers = {
      'Content-Type': 'application/json'
    }
    const normalizedToken = normalizeBearerToken(getAuthToken?.() || '')
    if (normalizedToken) {
      headers.Authorization = `Bearer ${normalizedToken}`
    }

    const response = await fetch(completionsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...cleanBody,
        model: lockedModel,
        stream: true
      }),
      signal: abortSignal
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      const trimmed = errText.trim().slice(0, 240)
      throw new Error(
        `模型请求失败（HTTP ${response.status}）${trimmed ? `：${trimmed}` : ''}`
      )
    }

    const contentType = response.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      return response.json()
    }

    const sseGenerator = sseStreamToGenerator(response, { signal: abortSignal })
    return normalizeGatewayStream(sseGenerator)
  }
}

function createMemoryConversationStorage() {
  const conversations = []
  const messages = new Map()

  return {
    loadConversations: () => JSON.parse(JSON.stringify(conversations)),
    loadMessages: (id) => JSON.parse(JSON.stringify(messages.get(id) || [])),
    saveConversation: (conversation) => {
      const idx = conversations.findIndex((item) => item.id === conversation.id)
      const copy = JSON.parse(JSON.stringify(conversation))
      if (idx < 0) conversations.unshift(copy)
      else conversations[idx] = copy
    },
    saveMessages: (id, list) => {
      messages.set(id, JSON.parse(JSON.stringify(list || [])))
    },
    deleteConversation: (id) => {
      const idx = conversations.findIndex((item) => item.id === id)
      if (idx >= 0) conversations.splice(idx, 1)
      messages.delete(id)
    }
  }
}

/**
 * Project-scoped localStorage persistence with graceful fallback to in-memory storage.
 */
export function createSafeConversationStorage(storageKey = CHAT_STORAGE_KEY) {
  try {
    const probeKey = `${storageKey}:__probe__`
    window.localStorage.setItem(probeKey, '1')
    window.localStorage.removeItem(probeKey)
    return localStorageStrategyFactory({ key: storageKey })
  } catch {
    return createMemoryConversationStorage()
  }
}
