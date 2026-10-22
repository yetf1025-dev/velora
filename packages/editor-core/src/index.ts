/**
 * @velora/editor-core —— Velora 编辑内核(ADR-003「第二个消费者」落地)。
 *
 * 零平台依赖(Tauri/文件系统/AI 服务):Node + 序列化 + 纯渲染 View。
 * 平台耦合的 MermaidView/SvgView 组合、editorController 留在桌面端,
 * 由消费方装配(桌面端 src/editor、Web 端 apps/web)。
 */
export { veloraBaseExtensions, CodeBlockHighlight } from "./extensions";
export { Details } from "./extensions/details";
export { AiPreview, AiDelete, AiNew } from "./extensions/aiPreview";
export { FrontmatterNode } from "./extensions/frontmatter/FrontmatterNode";
export { Toc } from "./extensions/toc";
export { FormattingKeymap } from "./extensions/FormattingKeymap";
export { SourceMarkers } from "./extensions/sourceMarkers";
export { MermaidNode } from "./extensions/mermaid/MermaidNode";
export { splitBlocks, matchIndices, diffBlocks } from "./diff";
export type { DiffRow } from "./diff";
export { SvgBlockParser, SvgNode } from "./extensions/svg/SvgNode";
export { SvgCanvasEditor } from "./extensions/svg/SvgCanvasEditor";
export { HtmlBlock, HtmlBlockParser } from "./extensions/htmlblock/HtmlNode";
export { IndentedCodeFix } from "./extensions/indentedCodeFix/IndentedCodeFix";
export { BlockIdPlugin, blockIdPluginKey, BLOCK_ID_FILL_META } from "./plugins/blockId";
export { CloudWsClient } from "./collab/wsClient";
export type { WsClientDeps, LockInfo, LockHolder } from "./collab/wsClient";
export { applyRemoteDocument } from "./collab/applyRemote";
export { CollabLock, collabLockKey } from "./plugins/collabLock";
export type { CollabLockState } from "./plugins/collabLock";
