/**
 * 云端文档页(所见即所得,与桌面端同体验):
 * - 无「编辑」按钮:有权限直接可编辑(桌面式 WYSIWYG);排版、源码标记、
 *   Mermaid/SVG/KaTeX 渲染走同一编辑器(velora-editor 主题),阅读/编辑一套管线
 * - 快捷键:⌘1~6 标题 / ⌘0 正文 / ⌘B·I 加粗斜体 / ⌘⌥C 代码块 / ⌘⌥Q 引用 /
 *   ⌘⌥U·O·T 列表 / ⌘⌥M Mermaid;⌘S 立即保存
 * - 只读用户尝试编辑 → 提示「无权限,可申请」→ 申请落库,所有者在站内处理(分享面板;飞书通知只是附加渠道)
 * - 同步:1.5s 防抖推送;远端更新按版本闸过滤自己回声(同账号双端互通);
 *   本地有未推送修改时不被覆盖,冲突条二选一
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PluginKey } from "@tiptap/pm/state";
import type { Editor, Extensions } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  veloraBaseExtensions, CollabLock, CloudWsClient, applyRemoteDocument,
  FormattingKeymap, SourceMarkers, MermaidNode, SvgNode, Html, Mindmap, BLOCK_ID_FILL_META,
  MindmapPage, useIsStandaloneMindmap, CodeBlockHighlight, Image, RemoteCursors, Toc,
} from "@velora/editor-core";
import type { PresenceUser } from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { CommentIcon, DownloadIcon, HistoryIcon, LinkIcon, ShareIcon, StarIcon, TocIcon, WidthIcon } from "../components/icons";
import { touchRecent } from "../lib/recent";
import { planLockChange } from "../lib/lockTrack";
import { useReadingMode, estimateReadTime } from "../hooks/useReadingMode";
import { CommentHighlights, commentHlKey, buildDocTextIndex, findQuoteRange } from "../editor/commentHighlights";
import { relTime } from "../lib/relTime";
import { CONTENT_PRESETS, applyContentPreset, readContentPreset, type ContentPreset } from "../lib/contentPreset";
import { chooseBubbleSide, measureTextCover, type BubbleSide } from "../lib/bubblePlacement";
import { docsChangeNotice, isAccessChange } from "../lib/docAccess";

/** 气泡工具栏与选区的间距(与 tiptap 默认的 offset 一致) */
const BUBBLE_GAP = 8;
/** 选中气泡工具栏的插件 key:自己指定,之后才能用公开的事务接口让它重新定位 */
const SELECTION_BUBBLE_KEY = new PluginKey("veloraSelectionBubble");
import type { SyncInfo } from "../App";
import { ErrorPage } from "./ErrorPage";
import { SharePanel } from "../components/SharePanel";
import { MermaidWebView } from "../components/MermaidWebView";
import { SvgWebView } from "../components/SvgWebView";
import { CodeBlockWebView } from "../components/CodeBlockWebView";
import { OnlineMembers } from "../components/OnlineMembers";
import { toast } from "../components/Toast";
import { ImageResizable } from "../components/ImageResizable";
import { WebBlockHandle } from "../components/BlockHandle";
import { TableTools } from "../components/TableTools";
import { DocToc } from "../components/Toc";
import { RevisionPanel } from "../components/RevisionPanel";
import "@velora/editor-core/editor.css";
import "@velora/editor-core/extensions/mermaid/mermaid.css";
import "@velora/editor-core/extensions/details/details.css";
import "@velora/editor-core/extensions/toc/toc.css";
import "@velora/editor-core/extensions/svg/svg.css";
import "@velora/editor-core/extensions/htmlblock/htmlblock.css";
import "@velora/editor-core/extensions/vspace/vspace.css";
import "@velora/editor-core/extensions/mindmap/mindmap.css";
import "katex/dist/katex.min.css";

type Doc = Awaited<ReturnType<typeof api.getDoc>>;
type Comment = Awaited<ReturnType<typeof api.listComments>>["comments"][number] & { parentId?: number | null };

/** 停止输入后的云端提交防抖:太短会让连续编辑产生大量版本(每次 PUT version+1) */
const SAVE_DEBOUNCE_MS = 10_000;

/** 两侧面板"并排 / 抽屉"的阈值:主区宽 ≥ 这个值并排,否则抽屉。
 *  必须和 web.css 里 @container main 的 (min-width: 1600px) / (max-width: 1599px) 一致
 *  (有测试守着这两个数,见 layout.test.ts)。
 *  设计文档写的阈值是"画布 <1800"(按视口宽);但主区 = 视口 − 侧栏,1920 视口的主区只有 1682,
 *  照搬 1800 的话 1920 也会变成抽屉,和"1920 / 2K 并排"的确认结果矛盾。 */
export const SIDE_BY_SIDE_MIN_MAIN_W = 1600;

/** 当前主区够不够宽,两侧面板能不能并排。点击面板按钮时要据此判断"现在是不是已经打开了" */
export function isSideBySideMain(mainWidth: number): boolean {
  return mainWidth >= SIDE_BY_SIDE_MIN_MAIN_W;
}
function isSideBySide(): boolean {
  const main = document.querySelector(".w-main");
  return !!main && isSideBySideMain(main.clientWidth);
}

/** 滚动正文,让 ProseMirror 位置 pos 所在的顶层块贴到滚动容器顶部(留 16px)。找不到返回 false。
 *
 *  【不要用折叠 Range 算坐标】:折叠 Range 落在元素边界上、且该元素离屏时,
 *  Chromium 的 getBoundingClientRect() 返回 (0,0)。线上 #33 实测:引文真实位置 y≈66325,
 *  算出来的滚动目标却是 scrollTop + 0 − 112 − 16 = −128 —— 永远滚不到,点击像没反应。
 *  顶层块元素自己的 rect 在视口外也是真实布局坐标,所以按"块首元素"定位。 */
function scrollDocToPos(ed: Editor, main: HTMLElement, pos: number): boolean {
  let blockPos = -1;
  ed.state.doc.forEach((node, offset: number) => {
    if (blockPos >= 0) return;
    if (offset <= pos && pos < offset + node.nodeSize) blockPos = offset;
  });
  if (blockPos < 0) return false;
  const el = ed.view.nodeDOM(blockPos) as HTMLElement | null;
  if (!el) return false;
  const box = el.getBoundingClientRect();
  main.scrollTo({
    top: main.scrollTop + box.top - main.getBoundingClientRect().top - 16,
    behavior: "smooth",
  });
  return true;
}

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者", manager: "可管理", editor: "可编辑", reader: "可阅读",
};

/** Mermaid 带实时渲染的 Web 版节点(替换 base 集中的无视图版本) */
const MermaidWeb = MermaidNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MermaidWebView);
  },
});

/** SVG 块 Web 版节点:内联 SVG 渲染 + 双击源码编辑(桌面 SvgView 的去平台版) */
const SvgWeb = SvgNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(SvgWebView);
  },
});

/** 增强型代码块 Web 版:带行号和复制按钮 */
const CodeBlockWeb = CodeBlockHighlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockWebView);
  },
});

/** 图片 Web 版:选中后拖角改尺寸 */
const ImageWeb = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ImageResizable);
  },
});

/** base 集里只给「无视图节点」的那些名字 */
const BASE_VIEWLESS_NODES = ["mermaid", "svgBlock", "htmlBlock", "mindmap", "codeBlockLowlight", "image", "toc"] as const;

/** 内容节点的扩展集:base 集 + Web 渲染版节点。纯函数、不依赖组件状态,测试直接用它
 *  (测试里手抄一份配置是没用的——改了这里,抄的那份不会跟着变)。
 *  [TOC] 说明:base 集里的 TocNode 没有视图(只输出空 div,页面上高度为 0),换成 editor-core
 *  带视图的 Toc(桌面端同款):从文档标题实时生成、点击跳转。只换渲染,序列化仍是 [TOC],
 *  不改文档内容、不产生版本。 */
export function contentExtensions(): Extensions {
  return [
    ...veloraBaseExtensions().filter((e) => !(BASE_VIEWLESS_NODES as readonly string[]).includes(e.name)),
    MermaidWeb,
    SvgWeb,
    CodeBlockWeb,
    ImageWeb,
    Html,
    Mindmap,
    Toc,
  ];
}

/** 选中文本浮动工具栏(格式行,桌面 SelectionAIToolbar 同布局)。
 *
 *  放上方还是下方:两边比一下哪边盖住的正文少(见 lib/bubblePlacement.ts)。
 *  tiptap 默认固定放上方(offset 8 + flip):flip 只防越出视口,不防压住文字 ——
 *  选区上方紧挨着别的块时(正文里块间距只有约 17px,气泡条要 52px),一定盖住它。 */
function SelectionToolbar({ editor, onComment }: { editor: Editor; onComment: () => void }): React.ReactNode {
  const chain = () => editor.chain().focus();
  const [side, setSide] = useState<BubbleSide>("top");
  // 气泡条自己的 DOM:tiptap 把它挂在一个绝对定位的容器里;尺寸用来算两边各占多大地方
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const chooseSide = useCallback((): BubbleSide => {
    const view = editor.view;
    const el = bubbleRef.current;
    const { from, to } = view.state.selection;
    if (!el || to <= from) return "top";
    try {
      const a = view.coordsAtPos(from);
      const b = view.coordsAtPos(to);
      const bw = el.offsetWidth || 240;
      const bh = el.offsetHeight || 44;
      return chooseBubbleSide(
        { top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom), left: Math.min(a.left, b.left), right: Math.max(a.right, b.right) },
        { width: bw, height: bh },
        BUBBLE_GAP,
        (rect) => measureTextCover(rect, view.dom, [el, el.parentElement].filter((x): x is HTMLElement => !!x)),
      );
    } catch {
      return "top"; // 位置量不出来(选区在离屏的节点里等):保持默认
    }
  }, [editor]);
  // 换边之后要主动让 tiptap 重新定位。
  // 它只在选区变化时算位置;placement 改了(经 <BubbleMenu options> 推给插件)它不会自己重算 ——
  // 实测:side 已经是 bottom、插件里的 placement 也是 bottom,气泡条却还停在按 top 算的位置上。
  //
  // 必须是 passive useEffect,不能是 useLayoutEffect:
  //   <BubbleMenu> 在它的 passive effect 里派发 updateOptions(把新 placement 推给插件)。
  //   React 里所有 layout effect 都先于所有 passive effect;BubbleMenu 是子组件,
  //   它的 passive effect 又先于本组件的。所以这个 effect 跑的时候,placement 一定已经更新。
  //   (第一版用 useLayoutEffect:先于 updateOptions 跑,拿旧的 top 算了一遍,之后没人再重算。)
  // 走公开的事务接口(setMeta "updatePosition",tiptap 类型声明里写明的用法),不碰 pluginViews 等私有属性
  useEffect(() => {
    const view = editor.view;
    if (!view || editor.isDestroyed) return;
    view.dispatch(view.state.tr.setMeta(SELECTION_BUBBLE_KEY, "updatePosition"));
  }, [editor, side]);
  const Btn = ({ active, onClick, title, children }: { active?: boolean; onClick: () => void; title: string; children: React.ReactNode }) => (
    <button
      type="button"
      className={`w-bb-btn ${active ? "active" : ""}`}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
  return (
    <BubbleMenu
      editor={editor}
      pluginKey={SELECTION_BUBBLE_KEY}
      // tiptap 3.x:定位参数走 options(传给 floating-ui 的中间件),没有顶层 offset 属性
      options={{ placement: side, offset: BUBBLE_GAP }}
      shouldShow={({ editor: ed, state }) => {
        const { from, to } = state.selection;
        const show = ed.isEditable && ed.isFocused && to > from;
        // 每次选区变化都重新选边。setSide 传同样的值不会触发重渲染
        if (show) setSide(chooseSide());
        return show;
      }}
    >
      <div className="w-bubble" ref={bubbleRef} onMouseDown={(e) => e.preventDefault()}>
        <button
          type="button"
          className="w-bb-comment"
          title="评论选中文字"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onComment}
        >
          💬 评论
        </button>
        <span className="w-bb-sep" />
        <Btn active={editor.isActive("bold")} title="加粗 ⌘B" onClick={() => chain().toggleBold().run()}><strong>B</strong></Btn>
        <Btn active={editor.isActive("italic")} title="斜体 ⌘I" onClick={() => chain().toggleItalic().run()}><em>I</em></Btn>
        <Btn active={editor.isActive("strike")} title="删除线 ⇧⌘S" onClick={() => chain().toggleStrike().run()}><s>S</s></Btn>
        <Btn active={editor.isActive("code")} title="行内代码" onClick={() => chain().toggleCode().run()}>{"<>"}</Btn>
      </div>
    </BubbleMenu>
  );
}

/** 按文档位置找所在的顶层块 blockId(取锁/定位共用)。
 *  位置落在块边界内(textblock 之间)时返回 null —— 边界不属于任何块。 */
export function blockIdAt(doc: { forEach: (f: (node: { attrs: Record<string, unknown>; nodeSize: number }, offset: number) => void) => void }, pos: number): string | null {
  let found: string | null = null;
  doc.forEach((node, offset) => {
    if (found !== null) return;
    if (pos > offset && pos <= offset + node.nodeSize) {
      found = (node.attrs.blockId as string | null) ?? null;
    }
  });
  return found;
}

/** 评论树工具:目标及其全部后代(与服务端删除的 BFS 级联同构) */
function collectSubtreeIds(list: Comment[], rootId: number): Set<number> {
  const ids = new Set<number>([rootId]);
  for (;;) {
    let grew = false;
    for (const c of list) {
      if (c.parentId != null && ids.has(c.parentId) && !ids.has(c.id)) {
        ids.add(c.id);
        grew = true;
      }
    }
    if (!grew) break;
  }
  return ids;
}
function removeSubtree(list: Comment[], rootId: number): Comment[] {
  const ids = collectSubtreeIds(list, rootId);
  return list.filter((c) => !ids.has(c.id));
}
function countReplies(list: Comment[], rootId: number): number {
  return collectSubtreeIds(list, rootId).size - 1;
}

/** 评论卡片:流式排列(按锚点在文档中的位置排序);回复嵌套渲染,任意层级可继续回复 */
function CommentCard({
  c,
  depth,
  childrenMap,
  replyTo,
  replyBody,
  setReplyTo,
  setReplyBody,
  onJump,
  onSend,
  onResolve,
  onDelete,
  onRelocate,
}: {
  c: Comment;
  depth: number;
  childrenMap: Map<number, Comment[]>;
  replyTo: number | null;
  replyBody: string;
  setReplyTo: (id: number | null) => void;
  setReplyBody: (s: string) => void;
  onJump: (anchor: { quote: string; prefix: string; suffix: string } & { kind?: string; uid?: string }) => void;
  onSend: (body: string, parentId: number) => void;
  onResolve?: (c: Comment, resolved: boolean) => void;
  onDelete?: (c: Comment) => void;
  /** 锚点失效时尝试模糊重定位(depth 0 才有) */
  onRelocate?: (c: Comment) => void;
}): React.ReactNode {
  const name = (c as Comment & { displayName?: string }).displayName;
  const kids = childrenMap.get(c.id) ?? [];
  const cardRef = useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={cardRef}
      className={`w-cmt-card ${depth > 0 ? "is-reply" : ""} ${c.mismatch ? "mismatch" : ""} ${c.resolved ? "is-resolved" : ""}`}
      data-comment-id={c.id}
    >
      <div className="w-cmt-head">
        <span className="avatar">{name?.slice(0, 1) ?? "?"}</span>
        <strong>{name}</strong>
        {(c as Comment & { viaAi?: boolean }).viaAi ? <span className="w-cmt-ai" title="经 MCP 由 AI 提交">🤖 AI</span> : null}
        <span className="w-cmt-time" title={new Date(c.createdAt).toLocaleString()}>{relTime(c.createdAt)}</span>
        {c.resolved ? <span className="resolved-tag">✓ 已解决</span> : null}
        {depth === 0 && onResolve ? (
          <button
            type="button"
            className={c.resolved ? "w-resolve-btn" : "w-resolve-btn primary"}
            title={c.resolved ? "重新打开" : "标记解决"}
            onClick={() => onResolve(c, !c.resolved)}
          >
            {c.resolved ? "重新打开" : "✓ 解决"}
          </button>
        ) : null}
        {depth === 0 && onDelete ? (
          <button
            type="button"
            className="w-resolve-btn w-cmt-del"
            title="删除评论"
            onClick={() => onDelete(c)}
          >
            🗑
          </button>
        ) : null}
      </div>
      <div className="body">{c.body}</div>
      {depth === 0 && c.anchor?.quote && !c.mismatch ? (
        <button type="button" className="w-cmt-quote" title="定位到正文" onClick={() => onJump(c.anchor)}>
          「{c.anchor.quote.slice(0, 40)}」
        </button>
      ) : null}
      {c.mismatch ? (
        <div className="mismatch-tag">
          ⚠ 锚点已失效(原内容被修改)
          {onRelocate ? (
            <button
              type="button"
              className="w-btn sm"
              style={{ marginLeft: 8 }}
              onClick={() => onRelocate(c)}
            >
              尝试重新定位
            </button>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        className="w-reply-btn"
        onClick={() => {
          setReplyTo(replyTo === c.id ? null : c.id);
          setReplyBody("");
        }}
      >
        回复
      </button>
      {replyTo === c.id ? (
        <div className="w-reply-box">
          <input
            className="w-input"
            style={{ flex: 1 }}
            placeholder={`回复 ${name ?? ""}…`}
            value={replyBody}
            autoFocus
            onChange={(e) => setReplyBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && replyBody.trim()) onSend(replyBody.trim(), c.id);
            }}
          />
          <button className="w-btn sm primary" disabled={!replyBody.trim()} onClick={() => onSend(replyBody.trim(), c.id)}>
            回复
          </button>
        </div>
      ) : null}
      {kids.map((k) => (
        <CommentCard
          key={k.id}
          c={k}
          depth={depth + 1}
          childrenMap={childrenMap}
          replyTo={replyTo}
          replyBody={replyBody}
          setReplyTo={setReplyTo}
          setReplyBody={setReplyBody}
          onJump={onJump}
          onSend={onSend}
        />
      ))}
    </div>
  );
}

/** 格式操作走「每行左侧块手柄」(BlockHandle,与桌面端一致)+ 选中浮动工具栏 + 快捷键 */

export function DocPage({
  docId,
  navigate,
  meId,
  onSync,
  onContext,
}: {
  docId: number;
  navigate: (to: string) => void;
  meId: number;
  /** 向顶栏/侧栏上报保存与连接状态 */
  onSync?: (s: SyncInfo) => void;
  /** 上报文档归属,App 据此把侧栏切到知识库模式 */
  onContext?: (ctx: { docId: number; kbId: number | null }) => void;
}): React.ReactNode {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  /** 文档所在目录链(结构化:每段可点击,驱动侧栏定位展开) */
  const [folderChain, setFolderChain] = useState<{ id: number; name: string }[]>([]);

  // 标题宽度自适应:字符数(含中英,CJK 按 2 计)写入 CSS 变量
  const titleCh = Math.max(8, [...titleDraft].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0));

  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [saveState, setSaveState] = useState<string>("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [selQuote, setSelQuote] = useState<string | null>(null);
  const [selPop, setSelPop] = useState<{ x: number; y: number } | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [commentErr, setCommentErr] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ cloudVersion: number; cloudMd: string } | null>(null);
  /** 服务端三方合并后仍冲突的块(ours 全文在列,可逐块找回) */
  const [blockConflicts, setBlockConflicts] = useState<
    { base: string | null; ours: string | null; theirs: string | null }[]
  >([]);
  const [noPerm, setNoPerm] = useState(false);
  const [docMenuOpen, setDocMenuOpen] = useState(false);
  /** 申请编辑权限:idle 可申请 / sending 提交中 / sent 已申请、等待处理(以服务端为准,刷新后还在) */
  const [reqState, setReqState] = useState<"idle" | "sending" | "sent">("idle");
  const [revOpen, setRevOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportName, setExportName] = useState("");
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  /** null = 探测中;true 有附件 → 导 zip,否则 md */
  const [exportHasAssets, setExportHasAssets] = useState<boolean | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  /** 待定位的评论(带序号:重复点同一高亮也要重新触发);提交成功/点正文高亮后,
   *  面板滚到该卡并闪烁强调 */
  const [focusComment, setFocusComment] = useState<{ id: number; seq: number } | null>(null);
  const focusSeqRef = useRef(0);
  const focusCommentCard = useCallback((id: number): void => {
    focusSeqRef.current += 1;
    setFocusComment({ id, seq: focusSeqRef.current });
  }, []);
  const [tocHidden, setTocHidden] = useState(() => localStorage.getItem("velora-toc-hidden") === "1");
  const [starred, setStarred] = useState(false);
  /** 已解决分组展开态(默认折叠,飞书式) */
  const [resolvedOpen, setResolvedOpen] = useState(false);
  /** 正文宽度档位(舒适 / 标准 / 全宽)。像素值在 CSS 里按档位算,见 lib/contentPreset.ts */
  const [contentPreset, setContentPreset] = useState<ContentPreset>(readContentPreset);
  const readingMode = useReadingMode();
  const clientRef = useRef<CloudWsClient | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const editorColRef = useRef<HTMLDivElement | null>(null);
  const versionRef = useRef(0);
  const dirtyRef = useRef(false);
  const applyingRef = useRef(false);
  /** 打字期间到达的远端更新,空闲时补采纳 */
  const pendingRemoteRef = useRef<{ version: number; contentMd: string } | null>(null);
  /** 上次与云端一致时的内容(指纹):提交前比对,内容没变不提交——
   *  兜住一切"伪编辑"(meta 事务/属性填充等)触发的幽灵提交 */
  const syncedMdRef = useRef<string | null>(null);
  const docLoadedRef = useRef(false);
  /** WS 是否成功连过一次:区分首连与断线重连(重连需补拉错过的数据) */
  const everConnectedRef = useRef(false);
  const noPermAtRef = useRef(0);
  const noPermTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleConflictRef = useRef<(cur: { version: number; contentMd: string }) => void>(() => {});

  /** 保存阅读位置(防抖 1s)。
   *  必须放在 early return 之前:React 要求每次渲染 hook 数量一致,
   *  放在 `if (!doc) return` 之后会让首次渲染少一个 hook → error #310 白屏。
   *  用 scroll 捕获阶段挂在 document 上:.w-doc-scroll 在文档加载前还不存在,
   *  直接给元素挂监听会挂空。 */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = (e: Event): void => {
      const t = e.target;
      const el = t instanceof Element ? t.closest(".w-doc-scroll") : null;
      if (!el) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        localStorage.setItem(`doc-${docId}-scroll`, String((el as HTMLElement).scrollTop));
      }, 1000);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      if (timer) clearTimeout(timer);
    };
  }, [docId]);

  /** 恢复上次阅读位置:等文档渲染出 .w-doc-scroll 后再滚(文档未加载时容器不存在)。
   *  doc 变化触发:切换文档时重新定位。 */
  useEffect(() => {
    if (!doc) return;
    const saved = Number(localStorage.getItem(`doc-${docId}-scroll`) ?? "0");
    if (!saved) return;
    // 等一帧让编辑器内容排版完成,否则容器高度还是 0,scrollTop 会被钳成 0
    const raf = requestAnimationFrame(() => {
      const el = document.querySelector(".w-doc-scroll") as HTMLElement | null;
      if (el) el.scrollTop = saved;
    });
    return () => cancelAnimationFrame(raf);
  }, [doc, docId]);

  // 进文档页时把档位应用到 <html>(刷新后 localStorage 里有记录,但要写上去才生效)
  useEffect(() => {
    applyContentPreset(contentPreset);
  }, [contentPreset]);

  const setPreset = (next: ContentPreset): void => {
    setContentPreset(next);
    applyContentPreset(next);
  };

  /** 立即提交本地修改(⌘S/卸载时);版本冲突交由 handleConflict */
  const flushSave = useCallback((): void => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!clientRef.current || !dirtyRef.current) return;
    // 内容指纹:与上次同步一致 = 伪编辑,不提交(否则会洗内容/假冲突)
    if (syncedMdRef.current !== null && (editorRef.current?.getMarkdown() ?? "") === syncedMdRef.current) {
      dirtyRef.current = false;
      return;
    }
    void clientRef.current.submitCurrent().catch((e: unknown) => {
      const errE = e as { code?: string; payload?: { current?: { version: number; contentMd: string } } };
      if (
        (errE?.code === "VERSION_CONFLICT" || errE?.code === "BASE_TOO_OLD") &&
        errE.payload?.current
      ) {
        handleConflictRef.current(errE.payload.current);
      }
    });
  }, []);

  /** 只读用户尝试编辑 → 出提示(8s 冷却,6s 自动收起)。
   *  不动 reqState:它以服务端的"我是否已申请"为准(载入 / 申请 / 实时事件维护),已申请的人再试编辑仍应看到"已提交" */
  const maybeNoPerm = useCallback((view: EditorView): void => {
    if (!docLoadedRef.current || view.editable) return;
    if (Date.now() - noPermAtRef.current < 8000) return;
    noPermAtRef.current = Date.now();
    setNoPerm(true);
    if (noPermTimerRef.current) clearTimeout(noPermTimerRef.current);
    noPermTimerRef.current = setTimeout(() => setNoPerm(false), 6000);
  }, []);

  const editor = useEditor({
    // 内容节点:base 集中的无视图版本换成 Web 渲染版(含 [TOC]);见 contentExtensions
    extensions: [
      ...contentExtensions(),
      CommentHighlights,
      CollabLock.configure({
        meUserId: meId,
        onLockRequest: (blockId) => clientRef.current?.lock(blockId),
        onUnlockRequest: (blockId) => clientRef.current?.unlock(blockId),
      }),
      FormattingKeymap,
      SourceMarkers,
      RemoteCursors,
    ],
    content: "",
    contentType: "markdown",
    editable: false,
    editorProps: {
      attributes: { class: "velora-editor" },
      handleDOMEvents: {
        keydown: (view) => {
          maybeNoPerm(view);
          return false;
        },
        mousedown: (view, event) => {
          // 双击/拖选是阅读行为,双击视为编辑意图,单击不打扰
          if ((event as MouseEvent).detail >= 2) maybeNoPerm(view);
          return false;
        },
      },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          setSaveState("保存中…");
          flushSave();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ transaction }) => {
      if (applyingRef.current) return; // 远端应用/载入文档,不是用户编辑
      // 只认真实编辑:lockState 等纯 meta 事务(WS 握手即推)不改文档,
      // 若不排除会把「打开文档」误判成本地修改 → 幽灵提交 → 假冲突
      if (!transaction.docChanged) return;
      // blockId 补齐是 attr 填充(docChanged=true),也不是用户编辑
      if (transaction.getMeta(BLOCK_ID_FILL_META)) return;
      if (!clientRef.current) return;
      dirtyRef.current = true;
      setSaveState("编辑中…");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);
  const mindPage = useIsStandaloneMindmap(editor);
  // 导图节点评论:活动节点 / composer 目标 / 点卡聚焦 / 画布 API(uid 落盘)
  const [mmDraft, setMmDraft] = useState<{ uid: string; quote: string } | null>(null);
  const [mmFocusUid, setMmFocusUid] = useState<string | null>(null);
  const mmApiRef = useRef<{ currentDoc(): unknown; commitUids(): void } | null>(null);
  const mmBadges = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of comments) {
      if (c.parentId != null || c.resolved) continue;
      const a = c.anchor as { kind?: string; uid?: string } | null;
      if (a?.kind !== "mind-node" || !a.uid) continue;
      const cur = m[a.uid];
      if (cur === undefined) m[a.uid] = c.mismatch ? -1 : 1;
      else if (cur > 0) m[a.uid] = c.mismatch ? cur : cur + 1;
      else m[a.uid] = c.mismatch ? cur - 1 : -cur + 1;
    }
    return m;
  }, [comments]);

  // 顶栏/侧栏同步状态:保存态即连接态(离线/冲突标黄)
  useEffect(() => {
    if (!onSync) return;
    const warn = saveState.includes("冲突") || saveState.includes("离线") || saveState.includes("待处理");
    const ok = saveState === "" || /^已(保存|同步|合并|载入|覆盖|回滚)/.test(saveState);
    onSync({ text: saveState === "" ? "已连接云端" : saveState, tone: warn ? "warn" : ok ? "ok" : "idle" });
  }, [saveState, onSync]);

  // 载入文档:有权限直接可编辑(无「编辑」按钮,桌面式 WYSIWYG)
  useEffect(() => {
    setDoc(null);
    setTitleDraft("");

    api.getDoc(docId)
      .then((d) => {
        setDoc(d);
        setTitleDraft(d.title);
        setReqState(d.applied ? "sent" : "idle");
        onContext?.({ docId: d.id, kbId: d.kbId });
        // 目录链:根→叶顺序,标题路径与侧栏定位共用(见 focusFolderChain)
        if (d.kbId != null) {
          setFolderChain(d.kbPath ?? []);
        } else if (d.folderId == null) {
          setFolderChain([]);
        } else {
          void api.listFolders().then((r) => {
            const byId = new Map(r.folders.map((f) => [f.id, f]));
            const chain: { id: number; name: string }[] = [];
            let cur = byId.get(d.folderId!);
            while (cur) {
              chain.unshift({ id: cur.id, name: cur.name });
              cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
            }
            setFolderChain(chain);
          }).catch(() => setFolderChain([]));
        }
        versionRef.current = d.version;
        const ed = editorRef.current;
        if (ed) {
          applyingRef.current = true;
          ed.commands.setContent(d.contentMd, { contentType: "markdown" });
          applyingRef.current = false;
          ed.setEditable(d.canEdit);
        }
        syncedMdRef.current = d.contentMd;
        docLoadedRef.current = true;
        setStarred(d.starred);
        touchRecent(d.id); // 本机「最近」记录
      })
      .catch((e) => {
        if (e instanceof CloudAuthError) return navigate("/");
        setErr({ code: (e as { status?: number }).status ?? 500, message: e.message });
      });
    return () => {
      docLoadedRef.current = false;
    };
  }, [docId, navigate, editor, onContext]);

  // TOC 显隐唯一来源在此(⌘⌥\ 快捷键在 Toc 内触发回调;☰ 按钮直改)
  const setTocHiddenState = (next: boolean): void => {
    setTocHidden(next);
    localStorage.setItem("velora-toc-hidden", next ? "1" : "0");
  };

  /* 面板的两种形态(并排 / 抽屉)由 CSS 按主区宽度决定,见 web.css 的 @container main。
   * 状态分两层,CSS 各取所需:
   *   · 偏好(持久化):tocHidden / commentsOpen —— 并排形态下面板开不开
   *   · 抽屉(临时):drawer —— 抽屉形态下当前滑出的是哪个,一次只有一个,默认没有
   * 抽屉不跟随偏好自动弹出:它是浮层、会盖住正文,要用户点了才滑出。
   * 所以同一个按钮在两种形态下"当前是否打开"看的不是同一个状态:
   *   并排 → 看偏好;抽屉 → 看 drawer。点按钮前要问一次当前是哪种形态(isSideBySide)。 */
  const [drawer, setDrawer] = useState<"toc" | "comments" | null>(null);
  const openToc = (): void => {
    setTocHiddenState(false);
    // 只有抽屉形态才需要抽屉标记;并排形态设了它,窗口变窄时会"自动弹出"
    if (!isSideBySide()) setDrawer("toc");
  };
  const openComments = (): void => {
    setCommentsOpen(true);
    if (!isSideBySide()) setDrawer("comments");
  };
  /** 收起评论:并排形态改偏好,抽屉形态只收抽屉(不动偏好);顺带把输入卡相关状态清掉。
   *  【只收评论】:曾经这里调 closePanels(),连目录一起收 —— 点两次「评论」按钮目录就没了 */
  const closeComments = (): void => {
    if (isSideBySide()) setCommentsOpen(false);
    // 抽屉标记始终清掉自己的那份:并排形态虽然不看它,但窗口变窄后它会立刻"弹出",
    // 违反"抽屉不跟随偏好自动打开"
    setDrawer((d) => (d === "comments" ? null : d));
    setCommentOpen(false);
    setSelPop(null);
    setSelQuote(null);
    setCommentBody("");
    setCommentErr(null);
    setReplyTo(null);
  };
  /** 收起目录:并排形态改偏好,抽屉形态只收抽屉 */
  const closeTocOnly = (): void => {
    if (isSideBySide()) setTocHiddenState(true);
    setDrawer((d) => (d === "toc" ? null : d));
  };
  /** 关掉抽屉、保留偏好(点遮罩 / Esc):回到"没弹出任何抽屉"的状态 */
  const closeDrawer = (): void => setDrawer(null);
  const isTocOpen = (): boolean => (isSideBySide() ? !tocHidden : drawer === "toc");
  const isCommentsOpen = (): boolean => (isSideBySide() ? commentsOpen : drawer === "comments");
  /* 渲染时要不要给按钮高亮,同样取决于形态。渲染阶段不能读布局(上面两个函数是点击时才调的),
   * 所以用 ResizeObserver 跟踪主区宽度,把"够不够并排"存成 state。
   * 只在跨过阈值时更新一次,平时 resize 不触发重渲染。
   * 初始值 null = 还不知道:此时按偏好算(首帧之后 observer 会立刻给出真实值) */
  const [sideBySide, setSideBySide] = useState<boolean | null>(null);
  useEffect(() => {
    const main = document.querySelector(".w-main");
    if (!main || typeof ResizeObserver === "undefined") return;
    const update = (): void => setSideBySide(isSideBySideMain(main.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(main);
    return () => ro.disconnect();
  }, [doc]);
  const tocBtnOn = (sideBySide ?? true) ? !tocHidden : drawer === "toc";
  const commentsBtnOn = (sideBySide ?? true) ? commentsOpen : drawer === "comments";
  const toggleToc = (): void => {
    if (isTocOpen()) closeTocOnly();
    else openToc();
  };
  const toggleComments = (): void => {
    if (isCommentsOpen()) closeComments();
    else openComments();
  };

  // Esc 关闭抽屉。输入框里按 Esc 是"收起输入卡"(输入框自己的 onKeyDown 处理),
  // 这里不抢 —— 否则在评论框里按 Esc 想关输入卡,会把抽屉一起关掉
  useEffect(() => {
    if (drawer === null) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const a = document.activeElement;
      const typing =
        a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || (a instanceof HTMLElement && a.isContentEditable);
      if (typing) return;
      e.preventDefault();
      closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  // 评论列表(有评论时默认展开右侧评论栏 —— 已确认的决定)。
  // 这里只设【偏好】:并排形态下面板随偏好显示;抽屉形态下不自动弹出 ——
  // 抽屉是浮层、会盖住正文,要由用户点操作条上的评论按钮才滑出
  useEffect(() => {
    api.listComments(docId)
      .then((r) => {
        setComments(r.comments);
        if (r.comments.length > 0) setCommentsOpen(true);
      })
      .catch(() => {});
  }, [docId]);

  // 评论 → 正文黄色高亮(Decoration,doc 更新自动跟随)
  const highlightQuotes = useCallback((list: Comment[]): void => {
    const ed = editorRef.current;
    if (!ed) return;
    const quotes = list
      .filter((c) => c.parentId == null && !c.mismatch && !c.resolved && c.anchor?.quote)
      .map((c) => ({ id: c.id, quote: c.anchor.quote }));
    ed.view.dispatch(ed.state.tr.setMeta(commentHlKey, { type: "set", quotes }));
  }, []);

  useEffect(() => {
    if (!editor || !docLoadedRef.current) return;
    highlightQuotes(comments);
    // 依赖必须含 doc:docLoadedRef 是 ref 不触发重跑——评论先到、文档后到的时序下,
    // 本 effect 在 ref=false 时 return 后不会再跑(comments/editor 引用未变),
    // 高亮永久丢失(约一半概率,取决于两个并行请求的完成顺序)
  }, [comments, editor, doc, highlightQuotes]);

  /** 他人光标累积表:connId → 光标;节流刷新进编辑器插件 */
  const remoteCursorsRef = useRef(new Map<string, { connId: string; userId: number; displayName: string; color: string; pos: number }>());
  const cursorFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleCursorFlush = useCallback((): void => {
    if (cursorFlushTimerRef.current) return;
    cursorFlushTimerRef.current = setTimeout(() => {
      cursorFlushTimerRef.current = null;
      const ed = editorRef.current;
      if (!ed) return;
      ed.commands.setRemoteCursors([...remoteCursorsRef.current.values()]);
    }, 80);
  }, []);

  /** 在线成员(服务端 presence 广播;含查看与编辑者) */
  const [presence, setPresence] = useState<PresenceUser[]>([]);

  /** 自己当前持有锁的块(任意时刻最多一个) */
  const heldLockRef = useRef<string | null>(null);

  /** 选区进入/离开块 → 转移段落锁:取新块、立刻释放旧块。
   *  只取不放会让对方走过的每一块都持续高亮(心跳还给该连接全部锁续期)。
   *  只读用户不发(服务端也会忽略),匿名读者不连 ws。 */
  const requestLockForSelection = useCallback((): void => {
    const ed = editorRef.current;
    const client = clientRef.current;
    if (!ed || !client || !ed.isEditable) return;
    const next = blockIdAt(ed.state.doc, ed.state.selection.from);
    const action = planLockChange(heldLockRef.current, next);
    if (action.unlock === null && action.lock === null) return;
    heldLockRef.current = action.held;
    if (action.unlock) client.unlock(action.unlock);
    if (action.lock) client.lock(action.lock);
  }, []);

  // 自己的光标位置上报(选区变化 / 打字 → ws.cursor)
  useEffect(() => {
    if (!editor) return;
    const onSel = ({ transaction }: { transaction: { selectionSet?: boolean; docChanged?: boolean } }): void => {
      if (!transaction.selectionSet && !transaction.docChanged) return;
      const client = clientRef.current;
      if (!client) return;
      client.cursor(editor.state.selection.from);
      // 光标进了新块 → 顺带取该块锁(他人随即看到虚线框)
      if (transaction.selectionSet) requestLockForSelection();
    };
    editor.on("transaction", onSel as never);
    return () => {
      editor.off("transaction", onSel as never);
      if (cursorFlushTimerRef.current) {
        clearTimeout(cursorFlushTimerRef.current);
        cursorFlushTimerRef.current = null;
      }
    };
  }, [editor, requestLockForSelection]);

  // WS 协同(只读/链接访问者也连:实时收评论与他人更新;只读不会触发提交/锁)
  useEffect(() => {
    if (!doc || !editor) return;
    if (meId === 0) return; // 匿名链接读者:不连(快照阅读,刷新取最新)
    const client = new CloudWsClient({
      url: `${location.protocol.replace("http", "ws")}//${location.host}/api/ws?docId=${docId}`,
      submit: async (baseVersion, contentMd) => {
        const r = await api.updateContent(docId, baseVersion, contentMd);
        // dirty 清除:仅当编辑器内容仍是提交快照(请求期间没再打字)
        if ((editorRef.current?.getMarkdown() ?? "") === contentMd) dirtyRef.current = false;
        if (r.merged) {
          // 服务端做了三方合并:空闲(未再打字)才采纳合并结果并推进基线;
          // 忙则保持旧基线,下一轮防抖提交会带着最新状态再合并(幂等,不丢输入)
          if (!dirtyRef.current) {
            versionRef.current = r.version;
            applyingRef.current = true;
            applyRemoteDocument(editor, r.contentMd ?? "");
            applyingRef.current = false;
            syncedMdRef.current = r.contentMd ?? contentMd;
          }
          if (r.conflicts && r.conflicts.length > 0) {
            setBlockConflicts(r.conflicts);
            setSaveState(`已合并 v${r.version},${r.conflicts.length} 处块冲突`);
          } else {
            setSaveState(`已合并 v${r.version}`);
          }
        } else {
          versionRef.current = r.version;
          syncedMdRef.current = contentMd;
          setSaveState(`已保存 v${r.version}`);
        }
        // 打字期间到达的远端更新:现在空闲了,补采纳
        const pendingRemote = pendingRemoteRef.current;
        if (!dirtyRef.current && pendingRemote && pendingRemote.version > versionRef.current) {
          versionRef.current = pendingRemote.version;
          applyingRef.current = true;
          applyRemoteDocument(editor, pendingRemote.contentMd);
          applyingRef.current = false;
          syncedMdRef.current = pendingRemote.contentMd;
          pendingRemoteRef.current = null;
        }
        return r.version;
      },
      getLocalMd: () => editorRef.current?.getMarkdown() ?? "",
      getLocalVersion: () => versionRef.current,
      onDocUpdated: (contentMd, version) => {
        // 版本闸:自己提交的回声 version 不超前,直接忽略;
        // 超前 = 他人或自己另一台设备更新
        if (version <= versionRef.current) return;
        if (dirtyRef.current) {
          // 正在打字:不回灌;挂起等下一次提交(服务端三方合并)后空闲时采纳
          pendingRemoteRef.current = { version, contentMd };
          setSaveState("云端有更新,保存时自动合并");
          return;
        }
        versionRef.current = version;
        applyingRef.current = true;
        applyRemoteDocument(editor, contentMd);
        applyingRef.current = false;
        syncedMdRef.current = contentMd;
        setSaveState(`已同步 v${version}`);
      },
      onCursorMoved: (c) => {
        // 累积态:服务端每 40ms 可能来一条,逐条 dispatch 会重排 widget,
        // 这里并入本地 Map,节流统一刷进插件
        remoteCursorsRef.current.set(c.connId, c);
        scheduleCursorFlush();
      },
      onCursorLeft: (connId) => {
        remoteCursorsRef.current.delete(connId);
        scheduleCursorFlush();
      },
      onPresence: (users) => setPresence(users),
      onDocsChanged: (e) => {
        // 列表变化(可能来自 MCP 上传、他端操作):刷新侧栏并提示
        window.dispatchEvent(new Event("velora:docs-changed"));
        // 权限申请有变化:这篇文档的页面要刷新权限相关的字段(见下方 velora:doc-access-changed)
        if (isAccessChange(e.kind)) {
          window.dispatchEvent(new CustomEvent("velora:doc-access-changed", { detail: { docId: e.docId } }));
        }
        const notice = docsChangeNotice(e, meId);
        toast("info", notice.title, { detail: notice.detail });
      },
      onLockState: (locks) => editor.commands.setCollabLockState(locks),
      onLockResult: (blockId, ok) => {
        if (ok) editor.commands.markMyHold(blockId);
      },
      onCommentsInvalidated: () => {
        api.listComments(docId).then((r) => setComments(r.comments)).catch(() => {});
      },
      onDocRenamed: (title) => {
        setDoc((d) => (d ? { ...d, title } : d));
        setTitleDraft(title);
        window.dispatchEvent(new Event("velora:docs-changed"));
      },
      onCommentAdded: (comment) => {
        setComments((prev) => [...prev, comment as Comment]);
        openComments();
      },
      onCommentResolved: (id, resolved) => {
        setComments((prev) => prev.map((c) => (c.id === id ? { ...c, resolved } : c)));
      },
      onCommentDeleted: (ids) => {
        if (ids.length === 0) return;
        setComments((prev) => prev.filter((c) => !ids.includes(c.id)));
      },
      onStatus: (s) => {
        setSaveState(s === "open" ? "" : s === "connecting" ? "连接中…" : "离线(自动重连)");
        // 重连成功:补拉断线期间错过的评论与文档最新版(广播已丢,靠全量对齐)
        if (s === "open" && everConnectedRef.current) {
          everConnectedRef.current = true;
          void api.listComments(docId).then((r) => setComments(r.comments)).catch(() => {});
          void api.getDoc(docId).then((d) => {
            if (!dirtyRef.current && d.version > versionRef.current) {
              versionRef.current = d.version;
              const ed = editorRef.current;
              if (ed) {
                applyingRef.current = true;
                applyRemoteDocument(ed, d.contentMd);
                applyingRef.current = false;
              }
              syncedMdRef.current = d.contentMd;
            }
          }).catch(() => {});
        } else if (s === "open") {
          everConnectedRef.current = true;
        }
      },
    });
    clientRef.current = client;
    client.connect();
    return () => {
      flushSave();
      // 关闭文档/切换文档:主动交还当前锁。服务端在断连时也会释放
      // (releaseAllOfConn),但主动释放能让对方立刻看到虚线框消失。
      if (heldLockRef.current) {
        client.unlock(heldLockRef.current);
        heldLockRef.current = null;
      }
      client.close();
      clientRef.current = null;
      setPresence([]);
    };
  }, [doc, editor, flushSave]);

  // 关页/刷新兜底:防抖 10s 内的输入直接 keepalive 提交(fetch 在页面卸载后仍送达);
  // 409 冲突则随它——下次打开按云端对齐,比静默丢 10 秒输入好
  useEffect(() => {
    const onBeforeUnload = (): void => {
      if (!dirtyRef.current || !clientRef.current) return;
      const md = editorRef.current?.getMarkdown() ?? "";
      if (!md || md === syncedMdRef.current) return;
      void fetch(`/api/docs/${docId}/content`, {
        method: "PUT",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseVersion: versionRef.current, contentMd: md }),
      });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [docId]);

  // 冲突处理:内容一致只前进版本;不一致弹条(载入云端 / 以本地覆盖)
  handleConflictRef.current = (cur: { version: number; contentMd: string }): void => {
    const ed = editorRef.current;
    const localMd = ed?.getMarkdown() ?? "";
    if (localMd === cur.contentMd) {
      versionRef.current = cur.version;
      dirtyRef.current = false;
      setConflict(null);
      return;
    }
    setConflict({ cloudVersion: cur.version, cloudMd: cur.contentMd });
    setSaveState("版本冲突,待处理");
  };

  const loadCloud = (): void => {
    if (!conflict) return;
    versionRef.current = conflict.cloudVersion;
    dirtyRef.current = false;
    const ed = editorRef.current;
    if (ed) {
      applyingRef.current = true;
      applyRemoteDocument(ed, conflict.cloudMd);
      applyingRef.current = false;
    }
    setConflict(null);
    syncedMdRef.current = conflict.cloudMd;
    setSaveState(`已载入云端 v${conflict.cloudVersion}`);
  };

  const overwriteCloud = (): void => {
    if (!conflict) return;
    const md = editorRef.current?.getMarkdown() ?? "";
    void api
      .updateContent(docId, conflict.cloudVersion, md)
      .then((r) => {
        versionRef.current = r.version;
        dirtyRef.current = false;
        setConflict(null);
        setSaveState(`已覆盖云端 v${r.version}`);
      })
      .catch(() => {
        void api.getDoc(docId).then((d) => {
          setConflict({ cloudVersion: d.version, cloudMd: d.contentMd });
        });
      });
  };

  const sendComment = (body: string, anchor?: { quote: string; prefix: string; suffix: string }, parentId?: number): void => {
    api.addComment(docId, body, anchor, parentId)
      .then((r) =>
        api.listComments(docId).then((rr) => ({ newId: r.comment.id, list: rr.comments })),
      )
      .then(({ newId, list }) => {
        setComments(list);
        openComments();
        setCommentBody("");
        setCommentOpen(false);
        setSelQuote(null);
        setSelPop(null);
        setReplyTo(null);
        setReplyBody("");
        setCommentErr(null);
        // 新评论可见反馈:面板滚到新卡并闪烁(参考飞书:提交后面板必有可见变化)
        if (parentId == null) focusCommentCard(newId);
      })
      .catch((e2) => {
        const status = (e2 as { status?: number }).status;
        setCommentErr(
          status === 422 ? "锚定文字已不在文档中,请重新选中"
          : status === 401 ? "请先登录后再评论"
          : `评论发送失败(${status ?? "网络错误"}),请稍后重试`,
        );
      });
  };

  /** 删除评论(连同回复;乐观更新,失败全量回滚) */
  const deleteComment = (c: Comment): void => {
    const replies = countReplies(comments, c.id);
    if (!window.confirm(replies > 0 ? `删除这条评论?(连同 ${replies} 条回复)` : "删除这条评论?")) return;
    const prev = comments;
    setComments((list) => removeSubtree(list, c.id));
    void api.deleteComment(docId, c.id).catch(() => setComments(prev));
  };

  /** 标记解决/重新打开(乐观更新;WS 回声幂等,失败回滚) */
  const toggleResolve = (c: Comment, resolved: boolean): void => {
    const prev = comments;
    setComments((list) => list.map((x) => (x.id === c.id ? { ...x, resolved } : x)));
    void api.resolveComment(docId, c.id, resolved).catch(() => setComments(prev));
  };

  /** 全文文本索引(一次遍历,排序与高亮共用;10 万节点级文档逐条 descendants 会重复全树扫) */
  const textIndex = useMemo(() => (editor ? buildDocTextIndex(editor.state.doc) : null), [editor, doc]);

  /** 顶层评论排序:按锚点在文档中的位置(阅读顺序,参考飞书);定位失败的
   *  (跨块 miss / mismatch / 导图锚)排在尾部按时间序——不再因布局被"放逐"到不可见处 */
  const orderedTop = useMemo(() => {
    const tops = comments.filter((c) => c.parentId == null);
    if (!textIndex) return tops;
    const posOf = (c: Comment): number => {
      const a = c.anchor as { kind?: string } | null;
      if (c.mismatch || !a || a.kind === "mind-node" || !c.anchor?.quote) return Number.MAX_SAFE_INTEGER;
      return findQuoteRange(textIndex, c.anchor.quote)?.from ?? Number.MAX_SAFE_INTEGER;
    };
    return tops.map((c) => ({ c, p: posOf(c) })).sort((x, y) => x.p - y.p).map((x) => x.c);
  }, [comments, textIndex]);

  /** 待定位评论:面板滚到该卡并闪烁(新提交/点正文高亮入口) */
  useEffect(() => {
    if (!focusComment || !commentsOpen) return;
    const t = setTimeout(() => {
      const panel = document.querySelector(".w-comments-list");
      const card = panel?.querySelector(`[data-comment-id="${focusComment.id}"]`);
      if (!panel || !card) return;
      // 只滚评论列表自身:scrollIntoView 会连滚所有滚动祖先(正文容器被拽走,
      // 表现为「点评论高亮后文档跳到顶部」)
      const pr = panel.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      panel.scrollBy({ top: cr.top - pr.top - pr.height / 2 + cr.height / 2, behavior: "smooth" });
      card.classList.add("flash");
      setTimeout(() => card.classList.remove("flash"), 1600);
    }, 60);
    return () => clearTimeout(t);
  }, [focusComment, commentsOpen]);

  /** 从选中文字发起评论:记住引文 + 选区坐标(评论卡与选区齐平),打开评论栏 */
  const startComment = (quote: string, at?: { x: number; y: number }): void => {
    if (meId === 0) {
      // 匿名链接读者:可看可选中,评论文案引导登录
      openComments();
      setCommentErr("登录后即可评论与申请编辑权限");
      return;
    }
    setSelQuote(quote);
    setSelPop(at ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 });
    setCommentErr(null);
    setCommentOpen(true);
    openComments();
  };

  /** 输入卡开着时点击卡外任意位置 → 收起(草稿保留,Esc 同效) */
  useEffect(() => {
    if (!commentOpen) return;
    const onDown = (e: MouseEvent): void => {
      const el = composerRef.current;
      if (el && !el.contains(e.target as Node)) setCommentOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [commentOpen]);

  /** 可编辑态选中文字(BubbleMenu 评论按钮) */
  const commentFromSelection = (): void => {
    const ed = editorRef.current;
    if (!ed) return;
    const { from, to } = ed.state.selection;
    const text = ed.state.doc.textBetween(from, to, "\n").trim();
    if (!text) return;
    // 选区首尾视口坐标:评论卡贴选区下方(coordsAtPos 对离屏位置会返回文档绝对坐标,钳制进视口)
    try {
      const a = ed.view.coordsAtPos(from);
      const b = ed.view.coordsAtPos(to);
      const y = Math.min(a.top, b.top);
      const clampedY = y >= 0 && y <= window.innerHeight ? y : Math.max(80, window.innerHeight / 3);
      startComment(text, { x: (a.left + b.right) / 2, y: clampedY });
    } catch {
      startComment(text);
    }
  };

  /** 导图节点评论:带 mind-node 锚点发送。
   *  新建节点还没有 uid:先 commitUids 落进编辑器,等写回+保存到服务端后再发评论,
   *  否则服务端按旧内容校验 uid 会误判 422 */
  const sendMindComment = (body: string): void => {
    if (!mmDraft) return;
    void (async () => {
      mmApiRef.current?.commitUids();
      const ed = editorRef.current;
      for (let i = 0; i < 20 && ed && !(ed.getMarkdown().includes(mmDraft.uid)); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (dirtyRef.current) {
        flushSave();
        for (let i = 0; i < 30 && dirtyRef.current; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      try {
        await api.addComment(docId, body, { kind: "mind-node", uid: mmDraft.uid, quote: mmDraft.quote });
        const r2 = await api.listComments(docId);
        setComments(r2.comments);
        openComments();
        setCommentBody("");
        setCommentOpen(false);
        setMmDraft(null);
        setReplyTo(null);
        setReplyBody("");
        setCommentErr(null);
      } catch (e2) {
        const status = (e2 as { status?: number }).status;
        setCommentErr(status === 422 ? "该节点已不在导图中,请重新选择" : `评论发送失败(${status ?? "网络错误"}),请稍后重试`);
      }
    })();
  };

  /** 评论卡定位:mind-node 锚点 → 画布居中该节点;文本锚点 → 滚动正文 */
  const jumpFromCard = (a: { quote?: string; kind?: string; uid?: string }): void => {
    if (a.kind === "mind-node" && a.uid) setMmFocusUid(a.uid);
    else if (a.quote) jumpToQuote(a.quote);
  };

  /** 点击评论引文 → 滚动正文到所在块(找不到则静默) */
  const jumpToQuote = (quote: string): void => {
    const ed = editorRef.current;
    const main = document.querySelector(".w-doc-scroll") as HTMLElement | null;
    if (!ed || !main || !quote.trim()) return;
    // 与正文高亮同一套定位:块内快路径 / 跨块 / 空白不敏感都由 findQuoteRange 处理。
    // 这里原先自己按顶层块做精确匹配 —— 跨块引文直接 miss,点击毫无反应
    const r = findQuoteRange(buildDocTextIndex(ed.state.doc), quote);
    if (!r) return;
    if (!scrollDocToPos(ed, main, r.from)) return;
    // 抽屉形态:评论栏和遮罩盖住正文,滚了也看不见 —— 顺手收起抽屉(只收抽屉,不动偏好)
    if (drawer === "comments") setDrawer(null);
  };

  /** 锚点失效:按原引文前缀做模糊重定位(取前 20 字,空格不敏感) */
  const relocateComment = useCallback((c: Comment): void => {
    const ed = editorRef.current;
    const quote = c.anchor?.quote ?? "";
    if (!ed || !quote.trim()) {
      window.alert("这条评论没有可用的引文,无法重新定位");
      return;
    }
    const norm = (t: string): string => t.replace(/\s+/g, "").toLowerCase();
    const needle = norm(quote).slice(0, 20);
    if (!needle) return;
    const idx = buildDocTextIndex(ed.state.doc);
    const hay = norm(idx.joined);
    const at = hay.indexOf(needle);
    if (at === -1) {
      window.alert("未找到相似文本,原引文可能已被完全删除");
      return;
    }
    // joined 里定位到块:取包含该偏移的块,滚动过去
    let blockPos: number | null = null;
    for (let i = 0; i < idx.blocks.length; i++) {
      const start = idx.offsets[i] ?? 0;
      const end = start + norm(idx.blocks[i].text).length;
      if (at <= end) {
        blockPos = idx.blocks[i].pos;
        break;
      }
    }
    if (blockPos == null) return;
    const main = document.querySelector(".w-doc-scroll") as HTMLElement | null;
    if (!main) return;
    // 与引文跳转同一套滚动:折叠 Range 在离屏元素边界上量出 (0,0),不能用
    scrollDocToPos(ed, main, blockPos);
  }, []);

  /** 收藏/取消收藏(乐观更新,失败回滚) */
  const toggleStar = (): void => {
    const next = !starred;
    setStarred(next);
    void (next ? api.starDoc(docId) : api.unstarDoc(docId)).catch(() => setStarred(!next));
  };

  /** 导出弹窗:打开时探测附件(有 → zip,无 → md),文件名默认文档标题 */
  const openExport = (): void => {
    setExportName(doc?.title ?? "");
    setExportHasAssets(null);
    setExportOpen(true);
    void api.listAssets(docId)
      .then((r) => setExportHasAssets(r.assets.length > 0))
      .catch(() => setExportHasAssets(false));
  };

  /** 导出走浏览器原生下载:服务端返回 attachment,location.href 即可;
   *  提示 2 秒后关窗,避免用户以为没反应又点一次 */
  const doExport = (): void => {
    const name = (exportName.trim() || doc?.title || "doc").replace(/\.(md|zip)$/i, "");
    setExportProgress(exportHasAssets ? "正在打包附件…" : "正在生成 Markdown…");
    window.location.href = api.exportUrl(docId, name);
    setTimeout(() => {
      setExportProgress(null);
      setExportOpen(false);
    }, 1200);
  };

  /** 块冲突逐块找回:把编辑器中该冲突块(theirs)替换回我的版本(ours)并重新保存 */
  const restoreOursBlock = (idx: number): void => {
    const cf = blockConflicts[idx];
    const ed = editorRef.current;
    if (!cf?.ours || !cf.theirs || !ed) return;
    const md = ed.getMarkdown();
    const found = md.indexOf(cf.theirs);
    if (found === -1) {
      // 块已不在当前内容里(又被改过):放弃该块的找回入口
      setBlockConflicts((list) => list.filter((_, i) => i !== idx));
      return;
    }
    const next = md.slice(0, found) + cf.ours + md.slice(found + cf.theirs.length);
    applyingRef.current = true;
    applyRemoteDocument(ed, next);
    applyingRef.current = false;
    dirtyRef.current = true;
    setSaveState("编辑中…");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    setBlockConflicts((list) => list.filter((_, i) => i !== idx));
  };

  /** 历史面板回滚完成:采纳新版本内容(服务端已广播,版本闸会滤掉自己的回声) */
  const handleRollback = (rolledTo: number, newVersion: number, contentMd: string): void => {
    versionRef.current = newVersion;
    dirtyRef.current = false;
    const ed = editorRef.current;
    if (ed) {
      applyingRef.current = true;
      applyRemoteDocument(ed, contentMd);
      applyingRef.current = false;
    }
    syncedMdRef.current = contentMd;
    setSaveState(`已回滚到 v${rolledTo}(现 v${newVersion})`);
    setRevOpen(false);
  };

  /** 申请编辑权限:申请落库,所有者在站内处理(分享面板);飞书通知只是附加渠道 */
  const requestAccess = (): void => {
    setReqState("sending");
    api.requestAccess(docId)
      .then((r) => {
        setReqState(r.already ? "idle" : "sent");
        // 已经有权限(申请前被升级过):按服务端现状刷新
        if (r.already) window.dispatchEvent(new CustomEvent("velora:doc-access-changed", { detail: { docId } }));
      })
      .catch((e) => {
        setReqState("idle");
        toast("error", "申请失败", { detail: e instanceof Error ? e.message : String(e) });
      });
  };

  // 权限申请有变化(有人申请 / 我的申请被处理):只刷新权限相关的字段,不动正文
  useEffect(() => {
    const onAccess = (e: Event): void => {
      if ((e as CustomEvent<{ docId?: number }>).detail?.docId !== docId) return;
      api.getDoc(docId)
        .then((d) => {
          setDoc((prev) => (prev ? { ...prev, role: d.role, canEdit: d.canEdit, applied: d.applied, pendingRequests: d.pendingRequests } : prev));
          setReqState(d.canEdit ? "idle" : d.applied ? "sent" : "idle");
          if (d.canEdit) setNoPerm(false);
          const ed = editorRef.current;
          if (ed && ed.isEditable !== d.canEdit) ed.setEditable(d.canEdit);
        })
        .catch(() => {});
    };
    window.addEventListener("velora:doc-access-changed", onAccess);
    return () => window.removeEventListener("velora:doc-access-changed", onAccess);
  }, [docId]);

  if (err) return <div className="w-scroll"><ErrorPage code={err.code} message={err.message} navigate={navigate} /></div>;
  if (!doc) return <div className="w-scroll"><div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div></div>;

  const childrenMap = new Map<number, Comment[]>();
  for (const c of comments) {
    if (c.parentId == null) continue;
    const l = childrenMap.get(c.parentId) ?? [];
    l.push(c);
    childrenMap.set(c.parentId, l);
  }
  const sendReply = (body: string, parentId: number): void => {
    sendComment(body, undefined, parentId);
  };

  const canEdit = doc.canEdit;
  const statusTone = saveState.includes("冲突") || saveState.includes("待处理")
    ? "warn"
    : saveState.startsWith("已保存") || saveState.startsWith("已同步")
      ? "ok"
      : "";
  const charCount = editor
    ? editor.state.doc.textBetween(0, editor.state.doc.content.size, "").replace(/\s+/g, "").length
    : 0;

  return (
    <div
      className={`w-doc-root ${mindPage ? "is-mindpage" : ""} ${readingMode.state.focusMode ? "focus-mode" : readingMode.state.enabled ? "reading-mode" : ""} ${!mindPage && !tocHidden ? "toc-shown" : ""} ${commentsOpen ? "comments-shown" : ""} ${drawer === "toc" ? "drawer-toc" : ""} ${drawer === "comments" ? "drawer-comments" : ""}`}
      onClick={(e) => {
        // 抽屉遮罩是根元素的 ::before 伪元素,点它时事件目标是根元素自己;
        // 点到里面任何内容时目标是子元素 —— 以此区分
        if (drawer !== null && e.target === e.currentTarget) closeDrawer();
      }}
    >
      {readingMode.state.focusMode ? (
        <div className="focus-mode-hint">
          <button className="w-btn sm" onClick={readingMode.exit}>退出专注模式 (Esc)</button>
        </div>
      ) : null}
      <div className="w-docbar">
        <span className="docicon">▤</span>
        <div className="titles">
          <div className="w-doctitle">
            <button
              type="button"
              className={`w-docstar ${starred ? "on" : ""}`}
              title={starred ? "取消收藏" : "收藏"}
              onClick={toggleStar}
            >
              <StarIcon filled={starred} size={14} />
            </button>
            {folderChain.length > 0 ? (
              <span className="w-title-path" title={folderChain.map((f) => f.name).join(" / ")}>
                {folderChain.map((f, i) => (
                  <React.Fragment key={f.id}>
                    <a
                      className="w-title-path-seg"
                      title={`定位到「${f.name}」`}
                      onClick={(e) => {
                        e.preventDefault();
                        if (doc.kbId != null) {
                          window.dispatchEvent(new CustomEvent("velora:kb-focus-folder", { detail: { kbId: doc.kbId, folderId: f.id } }));
                        } else {
                          window.dispatchEvent(new CustomEvent("velora:focus-folder", { detail: { folderId: f.id, docId } }));
                        }
                      }}
                    >
                      {f.name}
                    </a>
                    {i < folderChain.length - 1 ? <span className="w-title-path-sep"> / </span> : null}
                  </React.Fragment>
                ))}
                <span className="w-title-path-sep"> / </span>
              </span>
            ) : null}
            {canEdit ? (
              <input
                className="w-title-input"
                style={{ "--title-ch": titleCh } as React.CSSProperties}
                value={titleDraft}
                title="点击修改文档名称(不含目录)"
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  const t = titleDraft.trim();
                  if (t && t !== doc.title) {
                    void api.renameDoc(docId, t)
                      .then(() => {
                        setDoc((d) => (d ? { ...d, title: t } : d));
                        window.dispatchEvent(new Event("velora:docs-changed"));
                      })
                      .catch((e) => setErr({ code: 500, message: e.message }));
                  } else {
                    setTitleDraft(doc.title);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") {
                    setTitleDraft(doc.title);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
            ) : (
              <span title={doc.title}>{doc.title}</span>
            )}
          </div>
          <div className="w-docsub">
            <span className={statusTone === "warn" ? "warn" : "green"}>● {saveState || "已同步"}</span>
            {doc.kbId != null ? (
              <>
                <span className="w-kb-docpath" style={{ cursor: "default" }}>
                  {doc.kbName}
                  {doc.kbPath.length > 0 ? ` / ${doc.kbPath.map((f) => f.name).join(" / ")}` : ""}
                </span>
                <span className="w-kb-lock" title="文档权限继承自知识库">🔒 权限继承</span>
              </>
            ) : null}
            {` · ${doc.ownerName} · ${ROLE_LABEL[doc.role] ?? doc.role} · 更新于 ${new Date(doc.updatedAt).toLocaleString()}`}
            {` · ${estimateReadTime(editor?.state.doc.textBetween(0, editor.state.doc.content.size, " ") ?? "")}`}
          </div>
        </div>
        <div className="spacer" />
        <div className="acts">
          {/* 目录、评论:并排形态(主区 ≥1600)下是开关,抽屉形态下是入口。显示形态由 CSS 按主区宽度决定 */}
          {mindPage ? null : (
            <button
              type="button"
              className={`w-pill w-panel-btn w-toc-btn ${tocBtnOn ? "is-on" : ""}`}
              title="目录(⌘⌥\)"
              aria-label="目录"
              aria-pressed={tocBtnOn}
              onClick={toggleToc}
            >
              <TocIcon /><span className="lbl">目录</span>
            </button>
          )}
          {/* 评论按钮【不能】按"有没有评论"隐藏:没有评论的文档正是最需要入口的
              (选中文字后的输入卡挂在评论面板里,面板不渲染就无处显示输入卡) */}
          <button
            type="button"
            className={`w-pill w-panel-btn w-comments-btn ${commentsBtnOn ? "is-on" : ""}`}
            title="评论"
            aria-label={`评论(${comments.length})`}
            aria-pressed={commentsBtnOn}
            onClick={toggleComments}
          >
            <CommentIcon /><span className="lbl">评论</span>
            {comments.length > 0 ? <span className="w-pill-badge">{comments.length}</span> : null}
          </button>
          <OnlineMembers users={presence} meId={meId} />
          <span className="w-docbar-divider" />
          <div className="w-seg" title="正文宽度:舒适(固定 880) / 标准(随屏幕) / 全宽">
            {CONTENT_PRESETS.map((p) => (
              <button key={p.id} type="button" title={`${p.label}:${p.title}`}
                aria-label={`正文宽度:${p.label}`} aria-pressed={contentPreset === p.id} className={contentPreset === p.id ? "active" : ""} onClick={() => setPreset(p.id)}>
                <WidthIcon level={p.id} className="w-seg-ico" /><span className="lbl">{p.label}</span>
              </button>
            ))}
          </div>
          <span className="w-docbar-divider" />
          <button className="w-pill" title="版本历史与回滚" aria-label="历史版本" onClick={() => setRevOpen(true)}><HistoryIcon /><span className="lbl">历史版本</span></button>
          <button className="w-pill" title="导出 Markdown 与附件" aria-label="导出" onClick={openExport}><DownloadIcon /><span className="lbl">导出</span></button>
          {doc.kbId != null ? (
            <>
              <button
                className="w-pill"
                title="复制文档链接(仅知识库成员可打开)"
                aria-label="复制链接"
                onClick={() => {
                  const url = `${location.origin}/#/doc/${docId}`;
                  void navigator.clipboard.writeText(url)
                    .then(() => toast("success", "链接已复制"))
                    .catch(() => toast("error", "复制失败,请手动复制地址栏链接"));
                }}
              >
                <LinkIcon /><span className="lbl">复制链接</span>
              </button>
              {doc.role === "owner" || doc.role === "manager" ? (
                <div className="w-kb-doc-menu">
                  <button className="w-pill" title="更多" onClick={() => setDocMenuOpen((v) => !v)}>⋯</button>
                  {docMenuOpen ? (
                    <div className="w-kb-doc-pop">
                      <button
                        type="button"
                        onClick={() => {
                          setDocMenuOpen(false);
                          if (!window.confirm(`把「${doc.title}」移出知识库?移动后回到「我的文档」,只有移动者可见。`)) return;
                          api.moveDocOutOfKb(docId)
                            .then(() => {
                              toast("success", "已移出知识库", { detail: "文档回到「我的文档」根目录" });
                              window.dispatchEvent(new Event("velora:docs-changed"));
                              navigate("/docs");
                            })
                            .catch((e) => toast("error", "移出失败", { detail: e instanceof Error ? e.message : String(e) }));
                        }}
                      >
                        ↩ 移出知识库
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <button
              className="w-btn sm primary-soft"
              title={
                (doc.pendingRequests ?? 0) > 0
                  ? `分享链接 / 邀请协作(${doc.pendingRequests} 条编辑权限申请待处理)`
                  : "分享链接 / 邀请协作"
              }
              aria-label="分享"
              onClick={() => setShareOpen(true)}
            >
              <ShareIcon /><span className="lbl">分享</span>
              {(doc.pendingRequests ?? 0) > 0 ? (
                <span className="w-btn-alert" data-testid="share-pending" title={`${doc.pendingRequests} 条编辑权限申请待处理`}>{doc.pendingRequests}</span>
              ) : null}
            </button>
          )}
        </div>
      </div>

      <div className="w-doc-scroll">
      <div className="w-main-inner">
      <div className="w-content-wrap">
        {/* 定位层:和正文容器等高、不占布局,目录在里面 sticky 跟随滚动。
            抽屉形态(主区 <1600)下它是 display: contents,目录直接以 .w-doc-root 为基准 */}
        {mindPage ? null : (
          <div className="w-side-slot w-side-slot-toc">
            <DocToc
              editor={editor}
              hidden={tocHidden}
              // 回调语义是"把 hidden 设成 next"(快捷键 ⌘⌥\ 传 !hidden,面板按钮传 true)。
              // 曾经在这里无视参数、一律设成 true —— 结果抽屉形态下快捷键又只能收不能展
              // (和线上原来的 bug 同一种结果)。必须按 next 设
              onToggleHidden={(next) => {
                setTocHiddenState(next);
                if (next) setDrawer(null);
              }}
            />
          </div>
        )}
        <div className="w-doc-main">

        {conflict ? (
          <div className="w-conflict-bar">
            <span>☁ 云端已有新版本(v{conflict.cloudVersion}),与你本地未保存的修改冲突</span>
            <button className="w-btn sm" onClick={loadCloud}>载入云端</button>
            <button className="w-btn sm primary" onClick={overwriteCloud}>以本地覆盖</button>
          </div>
        ) : null}

        {blockConflicts.length > 0 ? (
          <div className="w-bconflict">
            <div className="w-bconflict-head">
              <span>
                ⚡ 已自动合并,但 {blockConflicts.length} 处块与云端同时修改(当前保留云端版本,你的版本可逐块找回)
              </span>
              <button className="w-noperm-close" title="收起" onClick={() => setBlockConflicts([])}>✕</button>
            </div>
            {blockConflicts.map((cf, i) => (
              <div key={i} className="w-bconflict-item">
                <div className="side theirs">
                  <span className="tag">云端</span>
                  <pre>{cf.theirs ?? "(已删除)"}</pre>
                </div>
                <div className="side ours">
                  <span className="tag">我的</span>
                  <pre>{cf.ours ?? "(已删除)"}</pre>
                </div>
                <div className="ops">
                  <button className="w-btn sm primary" disabled={!cf.ours} onClick={() => restoreOursBlock(i)}>
                    用我的
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {noPerm && !canEdit ? (
          <div className="w-noperm-bar">
            {doc.kbId != null ? (
              <>
                <span>🔒 你在知识库「{doc.kbName}」中的角色为{ROLE_LABEL[doc.role] ?? doc.role},编辑需要管理员升级角色</span>
                <button className="w-noperm-close" title="关闭" onClick={() => setNoPerm(false)}>✕</button>
              </>
            ) : meId === 0 ? (
              <>
                <span>🔗 你在通过分享链接阅读,登录后可评论与申请编辑权限</span>
                <button className="w-btn sm primary" onClick={() => navigate("/docs")}>去登录</button>
              </>
            ) : reqState === "sent" ? (
              <span>✓ 申请已提交,等待{doc.ownerName ? `所有者 ${doc.ownerName} ` : "所有者"}在分享面板里处理</span>
            ) : (
              <>
                <span>🔒 此文档对你只读,编辑需要所有者({doc.ownerName})授权</span>
                <button className="w-btn sm primary" disabled={reqState === "sending"} onClick={requestAccess}>
                  {reqState === "sending" ? "提交中…" : "申请编辑权限"}
                </button>
              </>
            )}
            <button className="w-noperm-close" title="关闭" onClick={() => setNoPerm(false)}>✕</button>
          </div>
        ) : null}

        <div
          className="w-article"
          onClick={(e) => {
            // 点正文中的评论高亮 → 打开面板并定位到对应卡片(参考飞书:高亮即评论入口)
            const hit = (e.target as HTMLElement).closest("[data-comment-id]");
            const id = Number(hit?.getAttribute("data-comment-id"));
            if (hit && Number.isInteger(id)) {
              openComments();
              focusCommentCard(id);
            }
          }}
          onMouseUp={() => {
            // 只读态选中文字 → 评论/复制浮条(可编辑态由 BubbleMenu 承担)
            const ed = editorRef.current;
            if (!ed || ed.isEditable) return;
            const sel = window.getSelection();
            const text = sel?.toString().trim() ?? "";
            if (text && !sel!.isCollapsed) {
              const rect = sel!.getRangeAt(0).getBoundingClientRect();
              setSelQuote(text);
              setSelPop({ x: rect.left + rect.width / 2, y: Math.max(8, rect.top - 44) });
            } else {
              setSelQuote(null);
              setSelPop(null);
            }
          }}
        >
          {/* 独立导图:编辑器隐藏但保持挂载(保存/同步/锁仍走它),画布在其 DOM 之外 */}
          <div className="w-editor-col" ref={editorColRef} style={mindPage ? { display: "none" } : undefined}>
            {editor ? <EditorContent editor={editor} /> : null}
            {editor && canEdit && !mindPage ? <WebBlockHandle editor={editor} containerRef={editorColRef} /> : null}
            {editor && canEdit && !mindPage ? <TableTools editor={editor} /> : null}
          </div>
          {editor && mindPage ? (
            <MindmapPage
              editor={editor}
              title={doc.title}
              badges={mmBadges}
              focusUid={mmFocusUid}
              apiRef={mmApiRef}
              onNodeComment={(n) => {
                setMmDraft({ uid: n.uid, quote: n.text });
                setSelQuote(null);
                setCommentOpen(true);
                openComments();
                setCommentBody("");
                setCommentErr(null);
              }}
              onBadgeClick={setMmFocusUid}
            />
          ) : null}
          {editor && canEdit && !commentOpen && !mindPage ? <SelectionToolbar editor={editor} onComment={commentFromSelection} /> : null}
        </div>

        {selPop && selQuote && !canEdit && !commentOpen ? (
          <div
            className="w-sel-pop"
            style={{ position: "fixed", left: selPop.x, top: selPop.y, transform: "translateX(-50%)" }}
          >
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => startComment(selQuote, selPop)}>评论</button>
          </div>
        ) : null}

        {shareOpen && doc.kbId == null ? (
          <div className="w-rev-overlay" onClick={(e) => e.target === e.currentTarget && setShareOpen(false)}>
            <div className="w-share-pop">
              <div className="w-rev-head">
                <h3>分享与协作</h3>
                <button className="w-noperm-close" title="关闭" onClick={() => setShareOpen(false)}>✕</button>
              </div>
              <SharePanel docId={docId} docTitle={doc.title} role={doc.role} />
            </div>
          </div>
        ) : null}

        {revOpen ? (
          <RevisionPanel
            docId={docId}
            currentVersion={versionRef.current}
            canEdit={canEdit}
            onClose={() => setRevOpen(false)}
            onRollback={handleRollback}
          />
        ) : null}
        </div>

        {/* 定位层:和正文容器等高、不占布局(同目录)。面板显示与否由根元素上的 comments-shown / drawer-comments 类控制,
            不用条件渲染 —— 卸载再挂载会丢掉面板的滚动位置,而且 CSS 需要它一直在才能做滑入过渡。
            【也不要按"有没有评论"条件渲染】:输入卡挂在这里面,零评论的文档会因此完全没法发第一条评论 */}
        <div className="w-side-slot w-side-slot-comments">
          <aside className="w-comments-side" aria-label="评论" aria-hidden={!(commentsOpen || drawer === "comments")}>
            <div className="w-comments-head">
              <h3>评论({comments.length})</h3>
              <button
                type="button"
                className="w-noperm-close"
                title="收起评论栏"
                onClick={() => {
                  setCommentsOpen(false);
                  setDrawer(null);
                  setCommentOpen(false);
                  setSelPop(null);
                  setSelQuote(null);
                  setCommentBody("");
                  setCommentErr(null);
                  setReplyTo(null);
                }}
              >
                ✕
              </button>
            </div>

            {commentOpen && (selQuote ? selPop : mmDraft) ? (
              <div
                className="w-card w-comment-composer"
                ref={composerRef}
                style={{
                  position: "fixed",
                  left: mmDraft
                    ? Math.max(200, window.innerWidth / 2 - 190)
                    : Math.min(Math.max(selPop!.x, 200), window.innerWidth - 420),
                  top: mmDraft ? 120 : Math.max(64, Math.min(selPop!.y + 52, window.innerHeight - 140)),
                  width: 380,
                  zIndex: 40,
                }}
              >
                <div className="meta">评:「{(mmDraft?.quote ?? selQuote ?? "").slice(0, 40)}」</div>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input
                    className="w-input"
                    style={{ flex: 1 }}
                    placeholder="写下你的意见…"
                    value={commentBody}
                    ref={(el) => { el?.focus({ preventScroll: true }); }}
                    onChange={(e) => setCommentBody(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing && commentBody.trim()) {
                        mmDraft ? sendMindComment(commentBody.trim()) : sendComment(commentBody.trim(), { quote: selQuote!, prefix: "", suffix: "" });
                      }
                      if (e.key === "Escape") {
                        setCommentOpen(false);
                        setMmDraft(null);
                      }
                    }}
                  />
                  <button
                    className="w-btn primary"
                    disabled={!commentBody.trim()}
                    onClick={() => {
                      mmDraft ? sendMindComment(commentBody.trim()) : sendComment(commentBody.trim(), { quote: selQuote!, prefix: "", suffix: "" });
                    }}
                  >
                    提交
                  </button>
                </div>
              </div>
            ) : null}

            {commentErr ? (
              <div className="w-comment-err">
                <span>{commentErr}</span>
                <button type="button" className="w-noperm-close" title="关闭" onClick={() => setCommentErr(null)}>✕</button>
              </div>
            ) : null}

            <div className="w-comments-list">
              {orderedTop.filter((c) => !c.resolved).map((c) => (
                <CommentCard
                  key={c.id}
                  c={c}
                  depth={0}
                  childrenMap={childrenMap}
                  replyTo={replyTo}
                  replyBody={replyBody}
                  setReplyTo={setReplyTo}
                  setReplyBody={setReplyBody}
                  onJump={jumpFromCard}
                  onSend={sendReply}
                  onResolve={toggleResolve}
                  onDelete={deleteComment}
                  onRelocate={relocateComment}
                />
              ))}
              {orderedTop.some((c) => c.resolved) ? (
                <div className="w-resolved-group">
                  <button
                    type="button"
                    className="w-resolved-toggle"
                    onClick={() => setResolvedOpen((v) => !v)}
                  >
                    {resolvedOpen ? "▾" : "▸"} 已解决({orderedTop.filter((c) => c.resolved).length})
                  </button>
                  {resolvedOpen
                    ? orderedTop.filter((c) => c.resolved).map((c) => (
                        <CommentCard
                          key={c.id}
                          c={c}
                          depth={0}
                          childrenMap={childrenMap}
                          replyTo={replyTo}
                          replyBody={replyBody}
                          setReplyTo={setReplyTo}
                          setReplyBody={setReplyBody}
                          onJump={jumpFromCard}
                          onSend={sendReply}
                          onResolve={toggleResolve}
                          onDelete={deleteComment}
                          onRelocate={relocateComment}
                        />
                      ))
                    : null}
                </div>
              ) : null}
              {comments.length === 0 ? (
                <div className="w-empty">还没有评论——选中文字或导图节点即可添加</div>
              ) : null}
            </div>
          </aside>
          </div>
      </div>
      </div>
      </div>

      {exportOpen ? (
        <div className="w-rev-overlay" onClick={(e) => e.target === e.currentTarget && setExportOpen(false)}>
          <div className="w-export-pop">
            <div className="w-rev-head">
              <h3>导出文档</h3>
              <button className="w-noperm-close" title="关闭" onClick={() => setExportOpen(false)}>✕</button>
            </div>
            <label className="w-export-field">
              <span>文件名</span>
              <input
                className="w-input"
                value={exportName}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setExportName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && exportName.trim()) doExport();
                }}
              />
            </label>
            <div className="w-export-hint">
              {exportProgress ? exportProgress : (
                exportHasAssets === null
                  ? "正在检查附件…"
                  : exportHasAssets
                    ? "将导出 .zip(Markdown + 附件,保持原相对路径)"
                    : "将导出 .md(纯 Markdown 文件)"
              )}
            </div>
            <div className="w-export-ops">
              <button className="w-btn" onClick={() => setExportOpen(false)} disabled={!!exportProgress}>取消</button>
              <button className="w-btn primary" disabled={!exportName.trim() || !!exportProgress} onClick={doExport}>
                {exportProgress || "导出"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="w-status">
        <span className={statusTone === "warn" ? "warn" : "green"}>● {saveState || "已保存"}</span>
        <span>{canEdit ? "可编辑" : "只读"}</span>
        <span className="w-chars">字数:{charCount}</span>
        <span>版本 v{versionRef.current}</span>
        <div className="spacer" />
        {/* 宽度档位的控件在文档操作条上;这里只显示当前档位 */}
        {!mindPage ? <span className="w-status-preset">正文宽度:{CONTENT_PRESETS.find((p) => p.id === contentPreset)?.label}</span> : null}
      </div>
    </div>
  );
}
