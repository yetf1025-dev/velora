# Velora

**AI-Native Engineering Document Editor** —— 所见即所得 · 原生 SVG · 极致 Mermaid · Markdown 原生 · AI 原生(P1) · 云端协同

> Markdown 只是文件格式,Document AST 才是核心。详见 `docs/vision.md` 与 `docs/adr/`。

## 开发

```bash
pnpm install
pnpm tauri dev     # 桌面窗口(macOS, WKWebView)
pnpm dev           # 仅前端(浏览器调试)
pnpm test          # vitest: Markdown round-trip / 节点映射
pnpm build         # tsc + vite build
```

## 架构三条边界(ADR-003)

1. **React ≠ 文档模型** —— 文档真相在 ProseMirror Document
2. **Tiptap ≠ Markdown** —— Markdown 进出经过 remark/marked 层
3. **Tauri ≠ 业务逻辑** —— Rust 侧只做 FS/Git/Export 系统能力

## 云端协同

除桌面单机版外,Velora 提供完整的云端协同(自托管,LDAP/飞书登录):

- **云端文档**:Web 端在线编辑,目录树管理,本地 `.md` 一键导入云端
- **实时协同**:WebSocket 段落锁(同一时刻一块一人编辑)+ 乐观锁版本提交,断线自动重连、修改自动补投
- **评论**:行内锚定评论,支持楼中楼回复,文档更新自动失效过期锚点
- **分享**:文档分享链接,细粒度读/编/管理权限
- **API Token**:个人令牌调用 REST API,便于脚本与 CI 集成
- **AI 集成(MCP)**:内置 MCP Server(`apps/mcp-server`),AI 助手可直接列文档 / 上传 / 更新 / 读评论,本地文件与云端文档自动建立关联

```
server/            Hono + MariaDB:REST API / WebSocket 协同 / 评论 / 分享 / Token
apps/web/          Web 端(React Router):文档列表 / 编辑 / 登录
apps/mcp-server/   MCP Server:velora_list_docs / upload_doc / update_doc / get_comments / get_linkage
packages/editor-core/  环境无关的编辑器核心(协同 ws 客户端等,桌面与 Web 共用)
deploy/ + docker-compose.prod.yml   生产部署编排
```

## 目录

```
src/
├── design-system/   Design Token + Radix 封装
├── editor/          Tiptap 装配 + 自定义节点(mermaid/svg)+ 排版主题
├── diagram/         Diagram Engine + 6 套 Mermaid 主题
├── inspector/       上下文 Inspector(Mermaid 面板已实现)
├── export/          HTML 导出管线
├── platform/        Tauri 薄适配层(文件读写/对话框)
├── state/           zustand
└── components/      TopBar / StatusBar / SourceEditor
tests/
├── fixtures/        showcase.md(全元素样例)
└── roundtrip/       round-trip 幂等 + 语义保留测试
```

## MVP 状态

- [x] WYSIWYG(标题/粗体/表格/任务列表直接编辑,无 Markdown 符号)
- [x] Markdown round-trip(语义无损 + 风格归一,10 项测试)
- [x] Mermaid 一等公民(6 套 Velora 主题、Inspector、错误兜底、导出 SVG)
- [x] SVG 一级公民(文件引用 + 内联,双击编辑源码可写回 .svg 文件)
- [x] Code / Table / Image / Math(KaTeX)
- [x] 文件打开/保存(⌘O / ⌘S)+ HTML 导出
- [x] Source Mode(状态栏点击 Visual/Markdown 切换)
- [x] 云端协同(Web 端 / 段落锁实时协同 / 评论 / 分享 / API Token / MCP Server)

## 已知边界

- round-trip 追求语义无损而非字节一致(ADR-001)
- 表格序列化会对单元格补空格对齐(风格归一)
- PDF 导出属 P1(WKWebView 打印链路可行,待正式管线)
