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
export { MarkdownPaste, markdownPasteKey, hasSemanticHtml, hasMarkdownStructure } from "./extensions/markdownPaste";
export { MermaidNode } from "./extensions/mermaid/MermaidNode";
export { MindmapNode } from "./extensions/mindmap/MindmapNode";
export {
  MIND_LAYOUTS, defaultMindDoc, parseMindSource, serializeMindDoc, fromEditorData,
  countNodes, mindDocToHtml, mindDocToOutline, plainText,
  ensureUids, findMindNode, mindFence, standaloneMindMarkdown, standaloneMindSource,
} from "./extensions/mindmap/model";
export type { MindDoc, MindNode, MindData } from "./extensions/mindmap/model";
export { parseMarkdownList, listToMindmap, mindmapToList, isMarkdownList } from "./utils/listMindmapConverter";
export type { ListItem } from "./utils/listMindmapConverter";
export { importXmind, exportXmind, xmindSheetsToMindDoc, mindDocToXmindSheets } from "./extensions/mindmap/xmind";
export { Mindmap } from "./extensions/mindmap";
export { MindMapCanvas, loadMindMapEngine, browserSaveFile } from "./extensions/mindmap/MindMapCanvas";
export { MindmapPage, standaloneMindNode, useIsStandaloneMindmap } from "./extensions/mindmap/MindmapPage";
export type { MindMapCanvasProps, SaveFileFn } from "./extensions/mindmap/MindMapCanvas";
export { splitBlocks, matchIndices, diffBlocks } from "./diff";
export type { DiffRow } from "./diff";
export { SvgBlockParser, SvgNode } from "./extensions/svg/SvgNode";
export { SvgCanvasEditor } from "./extensions/svg/SvgCanvasEditor";
export { SvgZoomOverlay, sizeSvgHtml } from "./extensions/svg/SvgZoomOverlay";
export { HtmlBlock, HtmlBlockParser } from "./extensions/htmlblock/HtmlNode";
export { Html } from "./extensions/htmlblock";
export { IndentedCodeFix } from "./extensions/indentedCodeFix/IndentedCodeFix";
export { Image } from "./extensions";
export { BlockIdPlugin, blockIdPluginKey, BLOCK_ID_FILL_META } from "./plugins/blockId";
export { ElementBar } from "./extensions/elementbar";
export type { ElementBarAction } from "./extensions/elementbar";
export { CloudWsClient } from "./collab/wsClient";
export type { WsClientDeps, LockInfo, LockHolder, PresenceUser, DocsChangedEvent } from "./collab/wsClient";
export { applyRemoteDocument } from "./collab/applyRemote";
export { CollabLock, collabLockKey, LOCK_BYPASS_META } from "./plugins/collabLock";
export { RemoteCursors, remoteCursorsKey, REMOTE_CURSOR_TTL_MS } from "./plugins/remoteCursors";
export type { RemoteCursor } from "./plugins/remoteCursors";
export type { CollabLockState } from "./plugins/collabLock";
