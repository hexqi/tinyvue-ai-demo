import { markRaw } from 'vue'
import FormAiScene from './FormAiScene.vue'
import GridWebMcpScene from './GridWebMcpScene.vue'

/**
 * 已实现并可交互的真实场景配置（默认展示表单场景）。
 */
export const SCENES = [
  {
    id: 'form-ai-bridge',
    title: 'TinyForm 表单填充',
    shortTitle: '表单填充',
    component: markRaw(FormAiScene)
  },
  {
    id: 'grid-webmcp',
    title: 'TinyGrid 表格控制',
    shortTitle: '表格控制',
    component: markRaw(GridWebMcpScene)
  }
]

export const DEFAULT_SCENE_ID = SCENES[0].id
