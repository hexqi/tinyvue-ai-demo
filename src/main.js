import { createApp } from 'vue'
import { registerMcpConfig } from '@opentiny/vue-common'
import { createMcpTools, getTinyVueMcpConfig } from '@opentiny/tiny-vue-mcp'
import '@opentiny/tiny-robot/dist/style.css'
import '@opentiny/tiny-robot-chat/dist/style.css'
import App from './App.vue'
import './style.css'

// tiny-vue-mcp 内部负责 Polyfill 初始化和工具注册，应用无需创建 WebMCP 运行时。
registerMcpConfig(getTinyVueMcpConfig(), createMcpTools)

createApp(App).mount('#app')
