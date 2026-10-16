# editor-core 抽包边界盘点(Task 1 spike)

> 日期:2026-10-16。方法:对 `src/editor/**` 全量 grep import,按外部依赖分类。

## 结论

编辑内核的 Node/序列化层几乎全部纯净;平台耦合集中在 **View 层与 controller**,通过「接口注入 + 装配分层」解决,无需改变文件语义。

## 分类清单

### A. 可直接迁移(零平台依赖)

| 文件 | 备注 |
|------|------|
| `extensions/index.ts`(veloraBaseExtensions) | 迁移后成为 editor-core 主装配;注册新增 HtmlBlock/Parser/IndentedCodeFix |
| `extensions/frontmatter/FrontmatterNode.ts` | 纯净 |
| `extensions/details/DetailsNode.ts` + `details.css` | 依赖 `marked`(加入 editor-core dependencies) |
| `extensions/htmlblock/HtmlNode.ts` + `htmlblock.css` + `HtmlBlockView.tsx` | View 用 DOMParser,待迁移时确认无 window 外依赖(happy-dom 环境已验证可跑) |
| `extensions/indentedCodeFix/IndentedCodeFix.ts` | 纯净 |
| `extensions/toc/TocNode.ts` + `toc.css` | 纯净 |
| `extensions/mermaid/MermaidNode.ts` + `mermaid.css` | Node 纯净;**不含 addNodeView**(View 由装配层注入) |
| `extensions/svg/SvgNode.ts` + `svg.css` + `shapeIntersection.ts` | 同上;shapeIntersection 有单测 |
| `extensions/svg/svgRefresh.ts` | 自建 zustand store,zustand 加入依赖 |
| `extensions/aiPreview/AiPreviewNode.ts` / `AiNewNode.ts` / `AiDeleteNode.ts` | Node 纯净;View 层待定(AiPreviewView 若依赖 AI 状态则留桌面端,Node 迁移) |
| `editor.css` | 编辑器排版主题样式 |
| `sourceMarkers.ts` / `FormattingKeymap.ts` | 纯净 |

### B. 需注入抽象(接口在 editor-core,实现桌面端传)

| 文件 | 耦合点 | 注入设计 |
|------|--------|---------|
| `extensions/svg/SvgView.tsx` | `fileService.readTextFile/writeTextFile`、`assetPath.resolveRelative`、`useAppStore` | editor-core 定义 `SvgHostBridge { readAssetText, writeAssetText, resolveAssetSrc(src, docDir): string, getDocContext(): {path} }`;VeloraEditor 装配时传入;Web 端传云端实现(`/assets/{id}` URL 与 API 读写) |
| `extensions/mermaid/MermaidView.tsx` | `diagram/engine.renderDiagram`、`renderScheduler`、`themes.resolveThemeId`、`ai/aiService.aiOnMermaid` | diagram 引擎整体迁入 editor-core(纯 TS 渲染,零平台依赖——**待 Task 2 复核**);`aiOnMermaid` 走 `MermaidHostBridge.onAiEdit?: (src) => Promise<string>`,桌面注入 AI,Web 不注入(按钮隐藏) |
| `VeloraEditor.tsx` | `useAppStore`(文档路径/脏状态)、各 View 装配 | 迁移为主组件,appStore 依赖改为 props 回调(`onDirtyChange` 等);桌面端薄包装接 appStore |
| `BlockHandle.tsx` | `useAppStore` | 同上,props 化 |
| `aiPreview/*View.tsx` | AI 预览交互 | 随主组件迁移;若引 `src/ai` 则该 View 留桌面端,Node 在 editor-core |

### C. 留在桌面端

| 文件 | 原因 |
|------|------|
| `editorController.ts` | 桌面文件工作流编排(fileService/projectService/fileWatcher/recoveryService/logService + settings stores + tauri dialog),本质是「文件系统工作流」非编辑内核;Web 端自建轻量 controller |
| `SelectionAIToolbar.tsx` + `ai-toolbar.css` | 依赖 src/ai |
| `extensions/aiPreview/*View.tsx` | 若依赖 AI 服务(见 B 待定项) |

### D. Web/服务端专属新模块(迁移后新增,非搬迁)

- `packages/editor-core/src/markdown.ts`:`parseMarkdownStandalone(schema, md)` / `serializeMarkdownStandalone(schema, doc)`(基于 `@tiptap/markdown` 的 MarkdownManager + schema 构建,不依赖编辑器实例;server 经 `@velora/editor-core/markdown` 子路径导入,避免 React/CSS 进 Node)
- `packages/editor-core/src/collab/wsClient.ts`(Task 23 抽取):环境无关 ws 协议客户端

## editor-core 依赖声明(已写入 package.json)

`@tiptap/{core,pm,starter-kit,markdown,extension-image,extension-list,extension-mathematics,extension-table}` @^3.32.0;迁移时补充:`marked`、`zustand`、(如 diagram 迁入)`mermaid`、`katex`。

## 风险与复核点(Task 2 执行时确认)

1. `diagram/` 引擎迁入 editor-core 的范围:`src/diagram`(engine/renderScheduler/themes)与 `src/editor` 解耦度——设计文档把 src/diagram 列为「明确不动」,若迁入则突破该边界;**默认不动 src/diagram,editor-core 的 MermaidView 通过注入的 `renderDiagram` 依赖**——修正 B 表:MermaidView 的 diagram 依赖全部走注入桥,src/diagram 保持不动
2. `HtmlBlockView` 的 DOMParser 在 Node(服务端)不可用——editor-core 双入口已隔离(`./markdown` 子路径不含 View)
3. veloraBaseExtensions 中 `Html`/`HtmlBlockParser` 命名(桌面 VeloraEditor 用 `Html`,base 用 `HtmlBlock`)——迁移时统一为 `HtmlBlock`,桌面别名兼容
