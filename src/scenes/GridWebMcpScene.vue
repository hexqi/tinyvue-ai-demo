<script setup>
import { onMounted, onBeforeUnmount, ref, shallowRef } from 'vue'
import TinyGrid from '@opentiny/vue-grid'
const mcpConfig = {
  business: { id: 'demo-grid', description: '公司信息表格' }
}
const ready = ref(false)
const busy = ref(false)
const error = ref('')
// getTools() 返回的工具包含 window，保留原始引用，不转换成 Vue Proxy。
const tools = shallowRef([])
const request = ref(null)
const result = ref(null)
const argumentsText = ref('{ "getTableData": true }')
let nextId = 4
const copied = ref('')
let copyTimer

async function copyResult() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(result.value, null, 2))
    copied.value = '已复制'
  } catch {
    copied.value = '复制失败，请手动选择'
  }
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => (copied.value = ''), 2000)
}

const tableData = ref([
  { id: 1, company: 'TinyVue', city: '深圳', employees: 120 },
  { id: 2, company: 'TinyEngine', city: '杭州', employees: 80 },
  { id: 3, company: 'TinyRobot', city: '北京', employees: 60 }
])
const columns = [
  { type: 'selection', width: 60 },
  { field: 'id', title: 'ID', width: 80 },
  { field: 'company', title: '公司名称' },
  { field: 'city', title: '城市' },
  { field: 'employees', title: '员工数', sortable: true }
]
// 官方配置把表格操作合并为一个工具；各操作是 arguments 的字段。
const toolName = 'demo-grid_grid_component_tools'

async function listTools() {
  tools.value = await document.modelContext.getTools()
  // 工具对象包含 window，展示时只提取可序列化的元数据。
  return {
    tools: tools.value.map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema
    }))
  }
}

async function onToolChange() {
  try {
    await listTools()
    ready.value = tools.value.some((tool) => tool.name === toolName)
  } catch (err) {
    error.value = err.message
  }
}

onMounted(async () => {
  try {
    if (!document.modelContext) throw new Error('WebMCP 不可用，请检查浏览器或 Polyfill 初始化')
    document.modelContext.addEventListener('toolchange', onToolChange)
    result.value = await listTools()
    if (!tools.value.some((tool) => tool.name === toolName)) {
      throw new Error(`表格工具未注册：${toolName}`)
    }
    ready.value = true
  } catch (err) {
    error.value = err.message
  }
})
onBeforeUnmount(() => {
  document.modelContext?.removeEventListener('toolchange', onToolChange)
  clearTimeout(copyTimer)
})

async function run(args) {
  busy.value = true
  error.value = ''
  try {
    const parsed = args ?? JSON.parse(argumentsText.value)
    if (
      !parsed ||
      Array.isArray(parsed) ||
      typeof parsed !== 'object' ||
      !Object.keys(parsed).length
    ) {
      throw new Error('请输入包含至少一个表格操作的 JSON 对象')
    }
    argumentsText.value = JSON.stringify(parsed, null, 2)
    const tool = (await document.modelContext.getTools()).find((item) => item.name === toolName)
    if (!tool) throw new Error(`表格工具未注册：${toolName}`)
    const input = JSON.stringify(parsed)
    request.value = {
      method: 'document.modelContext.executeTool',
      tool: tool.name,
      input
    }
    // WebMCP 必须传工具对象引用和 JSON 字符串，不能传 MCP callTool 请求对象。
    const response = await document.modelContext.executeTool(tool, input)
    // WebMCP 返回序列化字符串，解码后展示工具返回的 content。
    if (typeof response === 'string') {
      try {
        result.value = JSON.parse(response)
      } catch {
        result.value = response
      }
    } else {
      result.value = response
    }
    if (result.value?.isError) error.value = 'WebMCP 工具执行失败，请查看返回结果'
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

async function refreshTools() {
  busy.value = true
  error.value = ''
  try {
    request.value = { method: 'document.modelContext.getTools' }
    result.value = await listTools()
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="scene-page" aria-labelledby="scene-title">
    <div class="scene-heading">
      <div>
        <div class="eyebrow">组件能力 / 数据展示</div>
        <h1 id="scene-title">表格工具调用<span class="scene-tag">WebMCP</span></h1>
        <p class="scene-description">
          把表格操作交给工具。发现、读取、修改，在真实组件中查看每一步的结果。
        </p>
      </div>
      <p class="runtime-status" :class="{ 'is-connected': ready }" role="status">
        <span class="status-dot" aria-hidden="true"></span>
        {{ ready ? `WebMCP 已就绪，发现 ${tools.length} 个工具` : '等待表格工具注册…' }}
      </p>
    </div>

    <div class="scene-split">
      <section class="panel canvas-panel" aria-labelledby="canvas-title">
        <div class="panel-heading">
          <div class="panel-title-group">
            <span class="panel-icon" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none">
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
            <h2 id="canvas-title">页面区域</h2>
            <span class="subtle-label">TinyGrid</span>
          </div>
          <span class="canvas-note">演示数据 · 刷新后恢复</span>
        </div>
        <div class="canvas-body">
          <div class="grid-scroll" tabindex="0" aria-label="公司信息表格，可横向滚动">
            <TinyGrid :data="tableData" :columns="columns" :tiny_mcp_config="mcpConfig" />
          </div>
        </div>
        <div class="canvas-footer">
          <span class="canvas-label">已连接工具</span><code>{{ toolName }}</code>
        </div>
      </section>

      <section class="panel mcp-panel" aria-labelledby="command-title" :aria-busy="busy">
        <div class="panel-heading">
          <div class="panel-title-group">
            <span class="panel-icon" aria-hidden="true">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none">
                <path
                  d="M6.5 7l-3 3 3 3M13.5 7l3 3-3 3M11.2 4.5l-2.4 11"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <div>
              <h2 id="command-title">WebMCP 工具操作与展示</h2>
              <p class="panel-description">执行快捷指令或编辑 JSON 参数，实时查看调用反馈。</p>
            </div>
          </div>
          <span
            class="feedback-state"
            :class="{
              'is-busy': busy,
              'is-error': !busy && Boolean(error),
              'is-success': !busy && !error && Boolean(request)
            }"
            >{{ busy ? '执行中' : error ? '调用异常' : request ? '已完成' : '等待调用' }}</span
          >
        </div>

        <div class="mcp-controls">
          <fieldset class="command-fieldset" :disabled="!ready || busy">
            <legend class="sr-only">通过 WebMCP 调用表格</legend>
            <div class="quick-actions">
              <button type="button" class="action-button" @click="refreshTools">列出工具</button>
              <button type="button" class="action-button" @click="run({ getColumns: true })">
                读取列
              </button>
              <button type="button" class="action-button" @click="run({ getTableData: true })">
                读取数据
              </button>
              <button type="button" class="action-button" @click="run({ setAllSelection: true })">
                全选
              </button>
              <button type="button" class="action-button" @click="run({ setAllSelection: false })">
                取消全选
              </button>
              <button
                type="button"
                class="action-button"
                @click="
                  run({
                    insertRow: { id: nextId++, company: 'MCP 新增公司', city: '广州', employees: 10 }
                  })
                "
              >
                插入行
              </button>
            </div>
            <div class="editor-heading">
              <label for="arguments">工具参数</label><span class="code-label">JSON</span>
            </div>
            <textarea
              id="arguments"
              v-model="argumentsText"
              class="argument-editor"
              rows="5"
              spellcheck="false"
              aria-describedby="argument-help"
            ></textarea>
            <div class="editor-footer">
              <span id="argument-help">支持组合操作，使用字段名指定指令。</span
              ><button type="button" class="primary-button" @click="run()">调用工具</button>
            </div>
          </fieldset>
          <p v-if="error" class="error-message" role="alert">{{ error }}</p>
        </div>

        <div class="mcp-inspector" aria-labelledby="feedback-title">
          <h3 id="feedback-title" class="sr-only">调用反馈</h3>
          <div class="inspector-section request-section">
            <div class="inspector-label">
              <h4>请求</h4>
              <span class="code-label">REQUEST</span>
            </div>
            <pre data-testid="request">{{
              request ? JSON.stringify(request, null, 2) : '// 点击上方快捷操作或调用工具查看请求'
            }}</pre>
          </div>
          <div class="inspector-section response-section">
            <div class="inspector-label">
              <h4>返回结果</h4>
              <button
                type="button"
                class="text-button"
                :disabled="result === null"
                @click="copyResult"
              >
                {{ copied || '复制结果' }}
              </button>
            </div>
            <pre data-testid="result">{{
              result ? JSON.stringify(result, null, 2) : '// 工具返回结果将在这里显示'
            }}</pre>
          </div>
        </div>
      </section>
    </div>
    <footer class="scene-footer">
      由 TinyVue 组件与 WebMCP 驱动<span>无需大模型、API Key 或后端服务即可体验当前场景</span>
    </footer>
  </section>
</template>
