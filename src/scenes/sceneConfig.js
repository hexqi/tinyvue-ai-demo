import { markRaw } from 'vue'
import GridWebMcpScene from './GridWebMcpScene.vue'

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
  }
]

/**
 * 规划中的未来场景（仅作路线展示，不可点击交互）。
 */
export const PLANNED_SCENES = [
  {
    id: 'form-webmcp',
    title: 'TinyForm 表单填充',
    shortTitle: '表单填充',
    badge: '规划中',
    category: '数据录入',
    icon: 'form',
    description: '基于 WebMCP 的智能表单字段识别、校验与结构化填充。'
  },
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
