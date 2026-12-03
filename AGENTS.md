# TinyVue AI 能力示例：协作约定与项目背景

## 开始任务前

- 本文件是新会话了解项目的入口。先阅读本文件、`README.md`，并检查 `git status`；实际版本和命令以当前代码、`package.json` 及配置文件为准。
- 保留用户已有改动，不擅自清理、重置或覆盖工作区。

## 项目定位

- 本项目是 **TinyVue AI 能力示例站**，按业务场景持续扩展；不要重新定位成仅展示 TinyGrid 的单一示例。
- 仓库：`https://github.com/hexqi/tinyvue-ai-demo`，默认分支 `main`。
- GitHub Pages：`https://hexqi.github.io/tinyvue-ai-demo/`。
- 当前已实现的真实场景包括：
  1. **TinyGrid 表格控制**：WebMCP 单组件聚合工具调用（发现工具、读取列与数据、选择、插入、修改、删除）。
  2. **TinyForm 复杂表单填充（页面/区域级 UI Agent Bridge）**：将 18+ 表单控件、120+ 远程/级联部门选项、可编辑资源明细（稳定 `rowId`）与分页弹窗选人聚合为文档级固定 3 个原语工具（`ui_snapshot` / `ui_act` / `ui_query`），含 Layer 1 纯前端确定性受控对照。
- 树形检索目前仍是明确标注的规划项，不应呈现为可操作能力。新增入口必须有对应的真实实现。
- 当前场景直接操作浏览器中的真实组件，无需大模型、API Key 或后端；不要将工具调用展示描述为已完成的大模型集成。

## 技术与依赖边界

- Vue 3 + Vite，Node.js 22，pnpm 10；精确包管理器版本见 `packageManager`。
- 当前 TinyVue 为 `3.32.0`，`@opentiny/tiny-vue-mcp` 为 `0.0.6-alpha.2`；更新版本时同步核对运行行为和相关说明。
- **全部使用 npm 发布包**。禁止重新引入同级 `tiny-vue`、`tiny-vue-mcp` 源码的相对路径、`link:`/`file:` 依赖、源码别名或源码编译插件。
- 保留并更新 `pnpm-lock.yaml`，确保 CI 能执行 `pnpm install --frozen-lockfile`。

## 目录与扩展方式

| 文件                              | 职责                                      |
| --------------------------------- | ----------------------------------------- |
| `src/main.js`                     | 统一注册 TinyVue MCP 配置并挂载应用       |
| `src/App.vue`                     | 页面壳层、场景选择、缓存与响应式导航状态  |
| `src/components/AppHeader.vue`    | 品牌与站点导航                            |
| `src/components/SceneSidebar.vue` | 可用/规划场景入口与手机抽屉               |
| `src/scenes/sceneConfig.js`       | `SCENES`、`PLANNED_SCENES` 与默认场景配置 |
| `src/scenes/GridWebMcpScene.vue`  | 表格场景及真实 WebMCP 调用                |
| `src/scenes/FormAiScene.vue`      | 复杂表单场景（页面级 Bridge + 弹窗选人）  |
| `src/scenes/formAiData.js`        | 表单场景选项、120 部门与 16 负责人模拟数据 |
| `src/ai-bridge/`                  | 页面级 `UiAgentBridge`、组合式 API 与薄适配组件 |
| `src/style.css`                   | 工作台样式与响应式布局                    |
| `tests/`                          | 真实工具操作、表单对抗用例、布局与键盘交互回归 |

- 新场景使用独立组件，在 `SCENES` 注册；保持公共壳层可复用，避免将所有场景逻辑堆入 `App.vue`。
- 界面采用中文浅色工作台：桌面端页面内容区采用左右分栏卡片布局（`.scene-split`，左侧卡片为页面/组件区域 `.canvas-panel`，右侧卡片为统一的 WebMCP 工具操作与调用结果展示区域 `.mcp-panel` 且支持吸顶随动），`<= 1080px` 自动切换为上下堆叠。保持桌面和手机可用，关注字号、对比度和键盘操作。
- 样式使用站点自身的 class，避免宽泛选择器污染 TinyVue 组件内部元素。

## WebMCP 行为约束

- 应用通过 `registerMcpConfig(getTinyVueMcpConfig(), createMcpTools)` 接入；Polyfill 由 MCP 包初始化，不重复创建应用级 Server/Client 或模拟工具。
- 组件通过 `tiny_mcp_config.business` 提供唯一业务标识。当前工具名为 `demo-grid_grid_component_tools`。
- 使用 `document.modelContext.getTools()` 返回的原始工具对象调用 `executeTool(tool, JSON.stringify(args))`；工具对象含上下文引用，使用 `shallowRef`，避免转为深层 Vue Proxy。
- 更新/删除行使用读取结果中的实际 `_RID`，不能用业务 `id` 代替。
- 当前 `vue-common@3.32.0` 尚未在卸载时调用工具注销回调。现有场景通过 `KeepAlive` 缓存；导航折叠和断点变化不能导致表格反复挂卸或重复注册。新增动态场景时必须考虑工具生命周期。
- 表单场景采用应用内 `src/ai-bridge/`：通过薄适配组件（`AiForm / AiFormItem / AiInput / AiSelect` 等，基于 Vue 标准 `provide/inject`，不依赖 `$.subTree` 私有树）自动登记普通字段，复杂能力通过 `useChoiceSource`、`useAiCollection`、`defineEntityPicker / useAiPicker` 接入，对外仅在文档级注册固定 3 个工具（`ui_snapshot` / `ui_act` / `ui_query`），遵循 `stop_on_error`（无 `atomic` 事务）、严格 `value` 匹配、`KeepAlive` 活跃检查、超时代次隔离与版本绑定确认门禁；`ui_act` 支持可选 `stepDelayMs`（默认 `0`）配合红色虚线框（`[data-ai-active="true"]`）与顶部 `Send` 指令栏做对标 `ui-sdk.dev` 的逐项可视化演示。旧 `TinyGrid` 工具保留原注册方式，不在一期统一治理保证内。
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
