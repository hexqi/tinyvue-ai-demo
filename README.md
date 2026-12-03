# TinyVue AI 能力示例

基于 Vue 3、Vite 和 TinyVue 的交互示例站，用于体验组件的 AI 工具能力，后续按场景持续扩展。

[在线体验](https://hexqi.github.io/tinyvue-ai-demo/) · [TinyVue](https://github.com/opentiny/tiny-vue) · [TinyVue MCP](https://github.com/opentiny/tiny-vue-mcp)

## 当前场景

**表格工具调用**：通过 WebMCP 发现并操作 TinyGrid，支持读取列与数据、选中、插入、修改和删除行。可编辑 JSON 参数，查看实际调用请求与结果。

当前场景无需大模型、API Key 或后端；工具调用直接作用于页面中的真实组件。数据仅保存在内存中，刷新后恢复。

## 本地运行

需要 Node.js 22 和 pnpm 10。

```bash
pnpm install
pnpm dev
```

全部使用 npm 发布包：TinyVue `3.32.0`、TinyVue MCP `0.0.6-alpha.2`，无需本地组件库源码。

```bash
pnpm build
pnpm preview
```

## 扩展场景

在 `src/scenes/` 中添加独立场景组件，并在 `sceneConfig.js` 的 `SCENES` 中注册入口即可扩展。组件通过 `tiny_mcp_config.business` 提供唯一业务标识；应用统一注册 TinyVue MCP 配置，通过 `document.modelContext` 发现和执行工具。

当前 npm 版 `vue-common@3.32.0` 尚未在卸载时自动注销工具，新增动态挂卸场景时需处理工具生命周期。

## 验证与部署

```bash
# 使用本机已安装的 Playwright Chromium
pnpm test
# 指定已启动的预览或线上地址
DEMO_URL=http://127.0.0.1:4173 pnpm test
```

测试覆盖工具发现、表格读写、选择操作与错误恢复。默认自动启动本地开发服务。

推送 `main` 后，GitHub Actions 构建并部署至 GitHub Pages，也支持手动运行部署工作流。
