# TinyVue AI 能力示例：协作约定与项目背景

## 开始任务前

- 本文件是新会话了解项目的入口。先阅读本文件、`README.md`，并检查 `git status`；实际版本和命令以当前代码、`package.json` 及配置文件为准。
- 保留用户已有改动，不擅自清理、重置或覆盖工作区。

## 项目定位

- 本项目是 **TinyVue AI 能力示例站**，按业务场景持续扩展；不要重新定位成仅展示 TinyGrid 的单一示例。
- 仓库：`https://github.com/hexqi/tinyvue-ai-demo`，默认分支 `main`。
- GitHub Pages：`https://hexqi.github.io/tinyvue-ai-demo/`。
- 当前已实现的真实场景包括（默认展示 TinyForm 复杂表单场景）：
  1. **TinyForm 复杂表单填充（默认场景，页面/区域级 UI Agent Bridge）**：将多级联动显隐与跨字段禁用约束表单（含开发环境禁用公网/L3-L4、L4 禁用单可用区/99.9% SLA/平台 KMS/EIP/标准 WAF/普通审批、两地三中心双活主备区互斥、BYOK 二级密钥、海外区跨境备案、Webhook 二级通知）、120+ 远程/级联部门选项、可编辑资源明细（稳定 `rowId`）与分页弹窗选人聚合为文档级固定 3 个原语工具（`ui_snapshot` / `ui_act` / `ui_query`），含 Layer 1 纯前端确定性受控对照。
  2. **TinyGrid 表格控制**：WebMCP 单组件聚合工具调用（发现工具、读取列与数据、选择、插入、修改、删除）。
- 仅展示已真实实现的场景入口，不展示规划中的占位项。
- 左侧业务画布与右侧手动 WebMCP 面板可直接离线操作页面真实组件，无需大模型、API Key 或后端；同时页面右下角提供基于 **TinyRobot 1.0**（`@opentiny/tiny-robot-chat`）的 **右侧边 AI 对话助手**，直连标准 OpenAI 兼容网关（无需 API Key，支持 `/models` 动态模型发现与 `/chat/completions` 流式 `tool_calls`），可通过自然语言真实操作当前活跃场景。不要将右侧手动 WebMCP 演示混淆为远程大模型调用，测试需区分确定性离线模拟协议测试与真实网关冒烟。

## 技术与依赖边界

- Vue 3 + Vite，Node.js 22，pnpm 10；精确包管理器版本见 `packageManager`。
- 当前核心发布包版本：TinyVue `3.32.0`、`@opentiny/tiny-vue-mcp` `0.0.6-alpha.2`、TinyRobot 套件（`@opentiny/tiny-robot` / `@opentiny/tiny-robot-chat` / `@opentiny/tiny-robot-kit` / `@opentiny/tiny-robot-svgs`）`1.0.1`、`markdown-it@14.1.0`、`dompurify@3.3.1`；更新版本时同步核对 `@opentiny/vue-common` 仅解析单一版本（避免双实例破坏 `registerMcpConfig`）及运行行为说明。
- **全部使用 npm 发布包**。禁止重新引入同级 `tiny-vue`、`tiny-vue-mcp` 源码的相对路径、`link:`/`file:` 依赖、源码别名或源码编译插件。
- 保留并更新 `pnpm-lock.yaml`，确保 CI 能执行 `pnpm install --frozen-lockfile`。

## 目录与扩展方式

| 文件                              | 职责                                      |
| --------------------------------- | ----------------------------------------- |
| `src/main.js`                     | 统一注册 TinyVue MCP 配置、引入 TinyRobot 样式并挂载应用 |
| `src/App.vue`                     | 页面壳层、顶栏场景切换、`KeepAlive` 缓存与全局 AI 对话抽屉挂载 |
| `src/components/AppHeader.vue`    | 极简顶栏（纯文字标题、场景切换分段器与 GitHub 链接） |
| `src/components/AiChatDrawer.vue` | 右下角透明 AI 入口 Icon、右侧边 `TrChat` 对话抽屉（顶部含可选 Bearer Token 输入）、分层 Escape/焦点管理与人工确认卡片 |
| `src/ai-chat/llmClient.js`        | OpenAI 兼容模型发现、流式 SSE 尾块归一化与项目专属会话存储 |
| `src/ai-chat/webMcpBridge.js`     | 场景工具白名单、跨会话串行队列、代次隔离与代码级人工确认门禁 |
| `src/scenes/sceneConfig.js`       | `SCENES` 与默认场景配置（默认表单场景）   |
| `src/scenes/GridWebMcpScene.vue`  | 表格场景及真实 WebMCP 调用                |
| `src/scenes/FormAiScene.vue`      | 复杂表单场景（页面级 Bridge + 弹窗选人）  |
| `src/scenes/formAiData.js`        | 表单场景选项、120 部门与 16 负责人模拟数据 |
| `src/ai-bridge/`                  | 页面级 `UiAgentBridge`（含按 `opId` 排队/运行中取消）、组合式 API 与薄适配组件 |
| `src/style.css`                   | 工作台样式、右侧 AI 对话抽屉样式与响应式布局 |
| `tests/`                          | 真实工具操作、表单对抗、AI 对话与确认门禁、布局与键盘交互回归 |

- 新场景使用独立组件，在 `SCENES` 注册；保持公共壳层可复用，避免将所有场景逻辑堆入 `App.vue`。
- 界面采用极简中性浅色工作台：无侧边栏，场景切换位于顶部导航栏；桌面端页面内容区采用左右分栏卡片布局（`.scene-split`，左侧卡片为页面/组件区域 `.canvas-panel`，右侧卡片为统一的 WebMCP 工具操作与调用结果展示区域 `.mcp-panel` 且支持吸顶随动），`<= 1040px` 自动切换为上下堆叠。保持低噪克制配色、桌面和手机可用。
- 样式使用站点自身的 class，避免宽泛选择器污染 TinyVue 组件内部元素。

## WebMCP 行为约束

- 应用通过 `registerMcpConfig(getTinyVueMcpConfig(), createMcpTools)` 接入；Polyfill 由 MCP 包初始化，不重复创建应用级 Server/Client 或模拟工具。
- 组件通过 `tiny_mcp_config.business` 提供唯一业务标识。当前工具名为 `demo-grid_grid_component_tools`。
- 使用 `document.modelContext.getTools()` 返回的原始工具对象调用 `executeTool(tool, JSON.stringify(args))`；工具对象含上下文引用，使用 `shallowRef`，避免转为深层 Vue Proxy。
- 更新/删除行使用读取结果中的实际 `_RID`，不能用业务 `id` 代替。
- 当前 `vue-common@3.32.0` 尚未在卸载时调用工具注销回调。现有场景通过 `KeepAlive` 缓存；导航折叠和断点变化不能导致表格反复挂卸或重复注册。新增动态场景时必须考虑工具生命周期。
- 表单场景采用应用内 `src/ai-bridge/`：通过薄适配组件（`AiForm / AiFormItem / AiInput / AiSelect` 等，基于 Vue 标准 `provide/inject`，不依赖 `$.subTree` 私有树，`AiForm` 默认关闭 `validate-on-rule-change` 防止动态规则变更触发全表误报）自动登记普通字段及动态元数据（`dependsOn`/`affects`/`disabledReason` 与选项级 `disabled`/`disabledReason`），复杂能力通过 `useChoiceSource`、`useAiCollection`、`defineEntityPicker / useAiPicker` 接入，对外仅在文档级注册固定 3 个工具（`ui_snapshot` / `ui_act` / `ui_query`），遵循 `stop_on_error`（无 `atomic` 事务）、严格 `value` 匹配（区分 `option_disabled` 与 `invalid_option_value`）、统一响应增量（含提前返回、确认门禁与异常兜底均返回 `appearedFieldSchemas`/`changedFields`/`cascadeChanges` 与最新版本号）、级联安全撤销（合并级联清空与已卸载条件子字段，并通过冲突预演避免间接覆盖用户后续手动修改）、`KeepAlive` 活跃检查、超时代次隔离、按 `opId` 入队/运行中取消（`uiAgentBridge.abortAct(opId)`）与版本绑定确认门禁；`ui_act` 支持可选 `stepDelayMs`（默认 `0`）配合红色虚线框（`[data-ai-active="true"]`）与顶部 `Send` 指令栏做对标 `ui-sdk.dev` 的逐项可视化演示。旧 `TinyGrid` 工具保留原注册方式，不在一期统一治理保证内。
- 右侧边 AI 对话助手采用 `TrChat` + `useChatRuntimeFromConversation` + `useConversation` + `toolPlugin`：
  - 默认接口为 `https://chat.bytedev.site/api/v1/llm/models`（兼容 `{ models }` 与 `{ data }`）与 `https://chat.bytedev.site/api/v1/llm/chat/completions`（无需 API Key 即可体验；支持在打开的 AI 对话框顶部输入可选用户 Bearer Token，缓存至 `localStorage` 键 `tinyvue-ai-demo:api-token:v1`，自动去重 `Bearer ` 前缀并携带至两接口的 `Authorization` 请求头，同时支持 `VITE_AI_MODELS_URL` / `VITE_AI_COMPLETIONS_URL` 覆盖）；`requestMessageFields` 保留 `reasoning_content` 以满足 DeepSeek 等思考模型多轮工具调用回传要求；SSE 归一化保护有效 `finish_reason` 不被网关尾部 `object: "chat.completion"` 空汇总块覆盖。
  - 默认推荐提示问题采用纵向全宽布局（`prompts.vertical: true`）并绑定 `@prompt-click` 点击即发送；右下角悬浮入口图标采用透明背景。
  - 工具执行严格限定于当前活跃场景白名单（不修改 `document.modelContext` 已注册工具表），通过跨会话共享 FIFO 串行队列执行，并在出队、异步 `getTools()` 后及返回后多层校验场景代次、会话归属与取消态；聊天调用 `ui_act` 默认在「逐步演示」开启且未传 `stepDelayMs` 时注入 `180ms`（不改变 Bridge/手动面板默认 `0`）。
  - 高危确认门禁在代码层落实：拒绝模型自行传入顶层/步骤级 `confirmationToken`，剥离返回的 `confirmationToken` 仅存内存，由确认卡片按钮仅执行精确提取的单个待确认步骤（绝不重放前序 `appliedSteps`），支持执行中取消与归属复核；会话持久化使用项目专属键 `tinyvue-ai-demo:chat-conversations:v1`，历史恢复不重放工具或确认权限。
  - 桌面端（`> 640px`）AI 对话框作为独立全高右侧分栏（`role="complementary"`，与左侧 `.app-shell` 并排占据完整 `100dvh` 含顶栏高度，消除悬浮遮挡与页面/浮窗双层滚动条；打开时 `<= 1480px` 自动将左侧 `.scene-split` 切为单列以保持表单/表格宽敞），移动端（`<= 640px`）为全屏模态对话框（`role="dialog"` + 焦点循环，高优先级 `TinyDialogBox` 可见时自动暂停）；`Escape` 按 `TinyDialogBox` → 内层模型下拉 → 历史抽屉 → AI 对话框分层关闭。
- 保留错误反馈与后续调用恢复能力。修改交互时同步维护 `role="status"`、`role="alert"`、`#arguments`、`data-testid="request"`/`result` 及相关测试。

## 运行与验证

在本仓库根目录执行：

```bash
pnpm install
pnpm dev
pnpm build
pnpm preview
pnpm exec playwright test
```

- Playwright 默认自动启动 `127.0.0.1:5174` 的开发服务；提供 `DEMO_URL` 时使用该地址，不启动本地服务。
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 可指定已有浏览器。下载前先检查共享资产目录，复用与项目 Playwright 版本兼容的浏览器；macOS 当前环境也可使用已有缓存：

```bash
env DEMO_URL=https://hexqi.github.io/tinyvue-ai-demo/ pnpm exec playwright test
```

- 用户已授权：浏览器启动被沙箱阻止时，可按工具审批要求在沙箱外重跑 Playwright，无需再次口头确认。工作目录必须是本项目，过滤参数放在 `test` 后，审批范围限定到测试入口。
- 功能或布局变更应运行构建和相关浏览器测试；涉及布局时检查桌面/手机、横向溢出、抽屉焦点循环、Escape 关闭和断点切换。导航变化不应增加重复工具。
- 测试页面导航使用相对路径，兼容 Pages 的 `/tinyvue-ai-demo/` 子目录。发布后需要区分本地验证、CI 成功与线上实际交互结果。
- 纯文档变更检查内容和 diff 即可，不必重复执行应用测试。

## 提交与部署

- **每个独立任务完成并验证后，自行提交代码**，无需再询问是否提交。按任务拆分提交，避免混入无关改动；完成时报告提交和推送状态。
- 推送与发布遵循当前任务授权；不能将“自行提交”自动扩大为对所有后续任务的发布授权。
- Pages 工作流是 `.github/workflows/pages.yml`：推送 `main` 或手动触发后，冻结安装依赖、构建、上传并部署 `dist/`。
- Vite 的 `base: './'` 用于兼容项目子目录资源路径；修改时验证生产资源加载。
- 部署任务要确认对应提交的 Actions 结果，并检查公开地址的真实操作，不能仅以本地构建成功宣称上线。

## 持续维护本文件

- **每次任务结束前，检查是否产生了后续会话必须了解的重要背景；如有，必须同步更新本文件，并与该任务一并提交。**
- 应更新的内容包括：项目定位与用户长期约定、架构和目录职责、场景接入方式、关键依赖与兼容性限制、验证入口、部署方式及已确认的重要决策。
- 修改事实时直接更新或删除过时条目，不保留相互矛盾的旧结论。新增场景或解除限制后，同步调整“当前实现”和“行为约束”。
- 保持本文件简明且可执行；详细设计、完整日志和临时排错过程放到任务材料目录，不把本文件变成流水账。不要记录密钥、令牌或认证数据。
- 不确定的信息应注明待验证，不能将猜测写成项目事实。用户的新指令优先于本文件。
