import { markRaw } from 'vue'
import GridWebMcpScene from './GridWebMcpScene.vue'
import FormAiScene from './FormAiScene.vue'

/**
 * 已实现并可交互的真实场景配置。
 * 后续新增场景只需添加独立组件并在本数组中注册。
 */
export const SCENES = [
  {
    id: 'grid-webmcp',
    title: 'TinyGrid 表格控制',
    shortTitle: '表格控制',
    badge: '已接入',
    category: '数据展示',
    icon: 'grid',
    description:
      '通过 document.modelContext 向 AI 代理暴露 TinyGrid 表格的列结构、行数据、选区控制与增删改能力，纯浏览器端即可完成真实 WebMCP 工具发现与调用验证。',
    toolName: 'demo-grid_grid_component_tools',
    packageName: '@opentiny/vue-grid',
    component: markRaw(GridWebMcpScene)
  },
  {
    id: 'form-ai-bridge',
    title: 'TinyForm 表单填充',
    shortTitle: '表单填充',
    badge: '已接入',
    category: '数据录入',
    icon: 'form',
    description:
      '基于页面/区域级 UI Agent Bridge，将复杂表单控件、远程/级联部门选项、可编辑资源明细与分页弹窗选人聚合为固定 3 个 WebMCP 原语工具（ui_snapshot / ui_act / ui_query）。',
    toolName: 'ui_snapshot / ui_act / ui_query',
    packageName: '@opentiny/vue-form',
    component: markRaw(FormAiScene)
  }
]

/**
 * 规划中的未来场景（仅作路线展示，不可点击交互）。
 */
export const PLANNED_SCENES = [
  {
    id: 'tree-webmcp',
    title: 'TinyTree 树形检索',
    shortTitle: '树形检索',
    badge: '规划中',
    category: '层级导航',
    icon: 'tree',
    description: '支持按节点路径展开、定位与条件过滤的树组件工具集。'
  }
]

export const DEFAULT_SCENE_ID = SCENES[0].id
