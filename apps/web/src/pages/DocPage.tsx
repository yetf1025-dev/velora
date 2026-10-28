/**
 * 云端文档页(所见即所得,与桌面端同体验):
 * - 无「编辑」按钮:有权限直接可编辑(桌面式 WYSIWYG);排版、源码标记、
 *   Mermaid/SVG/KaTeX 渲染走同一编辑器(velora-editor 主题),阅读/编辑一套管线
 * - 快捷键:⌘1~6 标题 / ⌘0 正文 / ⌘B·I 加粗斜体 / ⌘⌥C 代码块 / ⌘⌥Q 引用 /
 *   ⌘⌥U·O·T 列表 / ⌘⌥M Mermaid;⌘S 立即保存
 * - 只读用户尝试编辑 → 提示「无权限,可申请」→ 飞书通知所有者
 * - 同步:1.5s 防抖推送;远端更新按版本闸过滤自己回声(同账号双端互通);
 *   本地有未推送修改时不被覆盖,冲突条二选一
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  veloraBaseExtensions, CollabLock, CloudWsClient, applyRemoteDocument,
  FormattingKeymap, SourceMarkers, MermaidNode, BLOCK_ID_FILL_META,
} from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { StarIcon } from "../components/icons";
import { touchRecent } from "../lib/recent";
import { copyText } from "../lib/clipboard";
import { CommentHighlights, commentHlKey, findQuoteRange } from "../editor/commentHighlights";
import type { SyncInfo } from "../App";
import { ErrorPage } from "./ErrorPage";
import { SharePanel } from "../components/SharePanel";
import { MermaidWebView } from "../components/MermaidWebView";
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
import "katex/dist/katex.min.css";

type Doc = Awaited<ReturnType<typeof api.getDoc>>;
type Comment = Awaited<ReturnType<typeof api.listComments>>["comments"][number] & { parentId?: number | null };

const SAVE_DEBOUNCE_MS = 1500;

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者", manager: "可管理", editor: "可编辑", reader: "可阅读",
};

/** Mermaid 带实时渲染的 Web 版节点(替换 base 集中的无视图版本) */
const MermaidWeb = MermaidNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MermaidWebView);
  },
});

/** 选中文本浮动工具栏(格式行,桌面 SelectionAIToolbar 同布局) */
function SelectionToolbar({ editor, onComment }: { editor: Editor; onComment: () => void }): React.ReactNode {
  const chain = () => editor.chain().focus();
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
      shouldShow={({ editor: ed, state }) => {
        const { from, to } = state.selection;
        return ed.isEditable && to > from;
      }}
    >
      <div className="w-bubble" onMouseDown={(e) => e.preventDefault()}>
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
        <span className="w-bb-sep" />
        <Btn
          title="复制选中文字"
          onClick={() => {
            const { from, to } = editor.state.selection;
            void copyText(editor.state.doc.textBetween(from, to, "\n"));
          }}
        >
          ⧉
        </Btn>
      </div>
    </BubbleMenu>
  );
}

/** 评论卡片:与正文引文齐平;回复嵌套渲染,任意层级可继续回复 */
function CommentCard({
  c,
  depth,
  top,
  childrenMap,
  replyTo,
  replyBody,
  setReplyTo,
  setReplyBody,
  onJump,
  onSend,
  onHeight,
}: {
  c: Comment;
  depth: number;
  /** 顶层卡片在锚定区的纵向位置(undefined = 流式排列在底部) */
  top?: number;
  childrenMap: Map<number, Comment[]>;
  replyTo: number | null;
  replyBody: string;
  setReplyTo: (id: number | null) => void;
  setReplyBody: (s: string) => void;
  onJump: (quote: string) => void;
  onSend: (body: string, parentId: number) => void;
  onHeight?: (id: number, h: number) => void;
}): React.ReactNode {
  const name = (c as Comment & { displayName?: string }).displayName;
  const kids = childrenMap.get(c.id) ?? [];
  const cardRef = useRef<HTMLDivElement | null>(null);
  // 顶层卡实测高度上报(含嵌套回复):父级据此精确压栈,避免卡片重叠
  useEffect(() => {
    if (depth !== 0 || onHeight == null) return;
    const el = cardRef.current;
    if (!el) return;
    const report = (): void => onHeight(c.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [c.id, depth, onHeight]);
  const style: React.CSSProperties = depth === 0
    ? { position: "absolute", top, left: 0, right: 0 }
    : {};
  return (
    <div
      ref={cardRef}
      className={`w-cmt-card ${depth > 0 ? "is-reply" : ""} ${c.mismatch ? "mismatch" : ""}`}
      style={style}
      data-comment-id={c.id}
    >
      <div className="w-cmt-head">
        <span className="avatar">{name?.slice(0, 1) ?? "?"}</span>
        <strong>{name}</strong>
      </div>
      <div className="body">{c.body}</div>
      {depth === 0 && c.anchor?.quote && !c.mismatch ? (
        <button type="button" className="w-cmt-quote" title="定位到正文" onClick={() => onJump(c.anchor.quote)}>
          「{c.anchor.quote.slice(0, 40)}」
        </button>
      ) : null}
      {c.mismatch ? <div className="mismatch-tag">⚠ 锚点已失效(原文字被修改)</div> : null}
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
              if (e.key === "Enter" && replyBody.trim()) onSend(replyBody.trim(), c.id);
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
}: {
  docId: number;
  navigate: (to: string) => void;
  meId: number;
  /** 向顶栏/侧栏上报保存与连接状态 */
  onSync?: (s: SyncInfo) => void;
}): React.ReactNode {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [folderPath, setFolderPath] = useState("");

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
  const [reqState, setReqState] = useState<"idle" | "sending" | "sent" | "offline">("idle");
  const [revOpen, setRevOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportName, setExportName] = useState("");
  /** null = 探测中;true 有附件 → 导 zip,否则 md */
  const [exportHasAssets, setExportHasAssets] = useState<boolean | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [tocHidden, setTocHidden] = useState(() => localStorage.getItem("velora-toc-hidden") === "1");
  const [starred, setStarred] = useState(false);
  /** 顶层评论卡片在右栏中的纵向位置(与正文引文齐平) */
  const [cardTops, setCardTops] = useState<Map<number, number>>(new Map());
  /** 顶层卡片实测高度(ResizeObserver 上报;含嵌套回复) */
  const [cardHeights, setCardHeights] = useState<Map<number, number>>(new Map());
  const reportCardHeight = useCallback((id: number, h: number): void => {
    setCardHeights((m) => {
      if (Math.abs((m.get(id) ?? 0) - h) < 0.5) return m;
      const n = new Map(m);
      n.set(id, h);
      return n;
    });
  }, []);
  const [contentW, setContentW] = useState(() => Number(localStorage.getItem("velora-content-w")) || 880);
  const clientRef = useRef<CloudWsClient | null>(null);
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
  /** 展开态评论栏实测高度:收起时占位沿用,滚动内容总高不变(防 scrollTop 被钳到顶) */
  const sideHeightRef = useRef(0);
  const [sideH, setSideH] = useState(0);
  const noPermAtRef = useRef(0);
  const noPermTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleConflictRef = useRef<(cur: { version: number; contentMd: string }) => void>(() => {});

  const setW = (w: number): void => {
    setContentW(w);
    document.documentElement.style.setProperty("--content-w", `${w}px`);
    localStorage.setItem("velora-content-w", String(w));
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

  /** 只读用户尝试编辑 → 出提示(8s 冷却,6s 自动收起) */
  const maybeNoPerm = useCallback((view: EditorView): void => {
    if (!docLoadedRef.current || view.editable) return;
    if (Date.now() - noPermAtRef.current < 8000) return;
    noPermAtRef.current = Date.now();
    setNoPerm(true);
    setReqState("idle");
    if (noPermTimerRef.current) clearTimeout(noPermTimerRef.current);
    noPermTimerRef.current = setTimeout(() => setNoPerm(false), 6000);
  }, []);

  const editor = useEditor({
    // base 集中的 mermaid 是无视图版本,换成 Web 实时渲染版
    extensions: [
      ...veloraBaseExtensions().filter((e) => e.name !== "mermaid"),
      MermaidWeb,
      CommentHighlights,
      CollabLock.configure({
        meUserId: meId,
        onLockRequest: (blockId) => clientRef.current?.lock(blockId),
      }),
      FormattingKeymap,
      SourceMarkers,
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
        // 拼目录全路径(改名只改文件名,路径展示只读)
        if (d.folderId == null) {
          setFolderPath("");
        } else {
          void api.listFolders().then((r) => {
            const byId = new Map(r.folders.map((f) => [f.id, f]));
            const segs: string[] = [];
            let cur = byId.get(d.folderId!);
            while (cur) {
              segs.unshift(cur.name);
              cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
            }
            setFolderPath(segs.join(" / "));
          }).catch(() => setFolderPath(""));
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
  }, [docId, navigate, editor]);

  // TOC 显隐唯一来源在此(⌘⌥\ 快捷键在 Toc 内触发回调;☰ 按钮直改)
  const setTocHiddenState = (next: boolean): void => {
    setTocHidden(next);
    localStorage.setItem("velora-toc-hidden", next ? "1" : "0");
  };

  // 评论列表(有评论时自动展开右侧评论栏)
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
      .filter((c) => c.parentId == null && !c.mismatch && c.anchor?.quote)
      .map((c) => ({ id: c.id, quote: c.anchor.quote }));
    ed.view.dispatch(ed.state.tr.setMeta(commentHlKey, { type: "set", quotes }));
  }, []);

  useEffect(() => {
    if (!editor || !docLoadedRef.current) return;
    highlightQuotes(comments);
  }, [comments, editor, highlightQuotes]);

  // WS 协同(只读/链接访问者也连:实时收评论与他人更新;只读不会触发提交/锁)
  useEffect(() => {
    if (!doc || !editor) return;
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
        setCommentsOpen(true);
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
      client.close();
      clientRef.current = null;
    };
  }, [doc, editor, flushSave]);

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
      .then(() => api.listComments(docId))
      .then((r) => {
        setComments(r.comments);
        setCommentsOpen(true);
        setCommentBody("");
        setCommentOpen(false);
        setSelQuote(null);
        setReplyTo(null);
        setReplyBody("");
        setCommentErr(null);
      })
      .catch((e2) => {
        const status = (e2 as { status?: number }).status;
        setCommentErr(status === 422 ? "锚定文字已不在文档中,请重新选中" : `评论发送失败(${status ?? "网络错误"}),请稍后重试`);
      });
  };

  /** 卡片固定在文档位置(与引文同一起点,随正文滚动,滚出视野即离开):
   *  top 用滚动容器的内容坐标(视口坐标 − 容器视口 top + scrollTop),不随滚动重算;
   *  重叠按实测高度压栈(高度由 ResizeObserver 上报,数据驱动收敛)。 */
  const recomputeCardTops = useCallback((): void => {
    const ed = editorRef.current;
    const main = document.querySelector(".w-doc-scroll") as HTMLElement | null;
    if (!ed || !main) return;
    const mRect = main.getBoundingClientRect();
    const zone = document.querySelector(".w-cmt-anchored") as HTMLElement | null;
    // 锚定区在文档内容坐标系中的起点(head/composer 之下)
    const zoneY = zone
      ? zone.getBoundingClientRect().top - mRect.top + main.scrollTop
      : 0;
    const target: { id: number; y: number }[] = [];
    for (const c of comments) {
      if (c.parentId != null || c.mismatch || !c.anchor?.quote) continue;
      const r = findQuoteRange(ed.state.doc, c.anchor.quote);
      if (!r) continue;
      try {
        // 用 DOM Range 取布局坐标:coordsAtPos 对视口外的文字返回视口顶近似值,
        // 深文档里评论锚定在未滚动区域时卡片全被错误地钳到顶部(要翻顶找评论的根因)
        const a = ed.view.domAtPos(r.from);
        const b = ed.view.domAtPos(r.to);
        const range = document.createRange();
        range.setStart(a.node, a.offset);
        range.setEnd(b.node, b.offset);
        const rect = range.getBoundingClientRect();
        const contentY = rect.top - mRect.top + main.scrollTop;
        target.push({ id: c.id, y: Math.max(0, contentY - zoneY) });
      } catch { /* 位置失效 */ }
    }
    target.sort((a, b) => a.y - b.y);
    const m = new Map<number, number>();
    let prevBottom = -8;
    for (const t of target) {
      const h = cardHeights.get(t.id) ?? 90;
      const top = Math.max(t.y, prevBottom + 8);
      m.set(t.id, top);
      prevBottom = top + h;
    }
    setCardTops(m);
  }, [comments, cardHeights]);

  const commentOpenRef = useRef(false);
  commentOpenRef.current = commentOpen && selQuote != null;
  useEffect(() => {
    if (!commentsOpen) return;
    recomputeCardTops();
    let raf = 0;
    const onChange = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(recomputeCardTops);
    };
    // 内容坐标不随滚动变化;编辑正文(防抖 300ms,输入中不跳动)/窗口尺寸/输入卡开合才重算
    const onUpdate = (): void => {
      if (commentOpenRef.current) return;
      setTimeout(() => {
        if (!commentOpenRef.current) onChange();
      }, 300);
    };
    editor?.on("update", onUpdate);
    window.addEventListener("resize", onChange);
    return () => {
      editor?.off("update", onUpdate);
      window.removeEventListener("resize", onChange);
      cancelAnimationFrame(raf);
    };
  }, [commentsOpen, commentOpen, recomputeCardTops, editor, doc]);

  /** 从选中文字发起评论:记住引文 + 选区坐标(评论卡与选区齐平),打开评论栏 */
  const startComment = (quote: string, at?: { x: number; y: number }): void => {
    setSelQuote(quote);
    if (at) setSelPop(at);
    setCommentOpen(true);
    setCommentsOpen(true);
  };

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

  /** 点击评论引文 → 滚动正文到所在块(找不到则静默) */
  const jumpToQuote = (quote: string): void => {
    const ed = editorRef.current;
    const main = document.querySelector(".w-doc-scroll") as HTMLElement | null;
    if (!ed || !main) return;
    const norm = (t: string): string => t.replace(/\s+/g, "");
    const target = norm(quote);
    if (!target) return;
    let found = -1;
    ed.state.doc.forEach((node, offset: number) => {
      if (found >= 0 || !node.isTextblock) return;
      if (norm(node.textContent).includes(target)) found = offset;
    });
    if (found < 0) return;
    try {
      // DOM Range 布局坐标(视口外文字 coordsAtPos 返回视口顶近似,深文档跳转会跳错)
      const a = ed.view.domAtPos(found + 1);
      const rect = document.createRange();
      rect.setStart(a.node, a.offset);
      const box = rect.getBoundingClientRect();
      main.scrollTo({
        top: main.scrollTop + box.top - main.getBoundingClientRect().top - 16,
        behavior: "smooth",
      });
    } catch { /* 位置失效 */ }
  };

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

  const doExport = (): void => {
    const name = (exportName.trim() || doc?.title || "doc").replace(/\.(md|zip)$/i, "");
    window.location.href = api.exportUrl(docId, name);
    setExportOpen(false);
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

  /** 申请编辑权限:飞书通知所有者 */
  const requestAccess = (): void => {
    setReqState("sending");
    api.requestAccess(docId)
      .then((r) => {
        setReqState(r.delivered || r.throttled ? "sent" : "offline");
      })
      .catch(() => setReqState("offline"));
  };

  if (err) return <div className="w-scroll"><ErrorPage code={err.code} message={err.message} navigate={navigate} /></div>;
  if (!doc) return <div className="w-scroll"><div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div></div>;

  const childrenMap = new Map<number, Comment[]>();
  for (const c of comments) {
    if (c.parentId == null) continue;
    const l = childrenMap.get(c.parentId) ?? [];
    l.push(c);
    childrenMap.set(c.parentId, l);
  }
  const topComments = comments.filter((c) => c.parentId == null);
  const anchoredComments = topComments.filter((c) => cardTops.has(c.id));
  const unanchoredComments = topComments.filter((c) => !cardTops.has(c.id));
  // 锚定区高度 = 最下方卡片的实际底边(top+height),不留空白余量
  const anchoredH = anchoredComments.length > 0
    ? Math.max(...anchoredComments.map((c) => (cardTops.get(c.id) ?? 0) + (cardHeights.get(c.id) ?? 90)))
    : 0;
  const sendReply = (body: string, parentId: number): void => {
    sendComment(body, undefined, parentId);
  };

  const hasComments = comments.length > 0;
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
    <div className="w-doc-root">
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
            {folderPath ? (
              <span className="w-title-path" title={folderPath}>{folderPath} / </span>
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
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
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
            {` · ${doc.ownerName} · ${ROLE_LABEL[doc.role] ?? doc.role} · 更新于 ${new Date(doc.updatedAt).toLocaleString()}`}
          </div>
        </div>
        <div className="spacer" />
        <div className="acts">
          {tocHidden ? (
            <button
              className="w-pill"
              title="展开文档目录(⌘⌥\)"
              onClick={() => setTocHiddenState(false)}
            >
              ☰ 目录
            </button>
          ) : null}
          <button className="w-pill" title="版本历史与回滚" onClick={() => setRevOpen(true)}>⟲ 历史版本</button>
          <button className="w-pill" title="导出 Markdown 与附件" onClick={openExport}>⬇ 导出</button>
          <button
            className="w-btn sm primary-soft"
            title="分享链接 / 邀请协作"
            onClick={() => setShareOpen(true)}
          >
            ↗ 分享
          </button>
        </div>
      </div>

      <div className="w-doc-scroll">
      <div className="w-main-inner">
      <div className="w-content-wrap">
        <DocToc editor={editor} hidden={tocHidden} onToggleHidden={setTocHiddenState} />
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
            {reqState === "sent" ? (
              <span>✓ 申请已发送,请等待所有者({doc.ownerName})开通编辑权限</span>
            ) : reqState === "offline" ? (
              <span>所有者({doc.ownerName})未绑定飞书,请线下联系开通权限</span>
            ) : (
              <>
                <span>🔒 此文档对你只读,编辑需要所有者({doc.ownerName})授权</span>
                <button className="w-btn sm primary" disabled={reqState === "sending"} onClick={requestAccess}>
                  {reqState === "sending" ? "发送中…" : "申请编辑权限"}
                </button>
              </>
            )}
            <button className="w-noperm-close" title="关闭" onClick={() => setNoPerm(false)}>✕</button>
          </div>
        ) : null}

        <div
          className="w-article"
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
          <div className="w-editor-col" ref={editorColRef}>
            {editor ? <EditorContent editor={editor} /> : null}
            {editor && canEdit ? <WebBlockHandle editor={editor} containerRef={editorColRef} /> : null}
            {editor && canEdit ? <TableTools editor={editor} /> : null}
          </div>
          {editor && canEdit ? <SelectionToolbar editor={editor} onComment={commentFromSelection} /> : null}
        </div>

        {selPop ? (
          <div
            className="w-sel-pop"
            style={{ position: "fixed", left: selPop.x, top: selPop.y, transform: "translateX(-50%)" }}
          >
            <button onClick={() => { setCommentOpen(true); setSelPop(null); }}>💬 评论</button>
            <button onClick={() => { void copyText(selQuote!); setSelPop(null); }}>复制</button>
          </div>
        ) : null}

        {shareOpen ? (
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

        {commentsOpen || hasComments ? (
          commentsOpen ? (
          <aside
            className="w-comments-side"
            aria-label="评论"
            ref={(el) => {
              if (el && el.offsetHeight > 0 && el.offsetHeight !== sideHeightRef.current) {
                sideHeightRef.current = el.offsetHeight;
                setSideH(el.offsetHeight);
              }
            }}
          >
            <div className="w-comments-head">
              <h3>评论({comments.length})</h3>
              <button
                type="button"
                className="w-noperm-close"
                title="收起评论栏"
                onClick={() => {
                  setCommentsOpen(false);
                  setCommentOpen(false);
                  setReplyTo(null);
                }}
              >
                ✕
              </button>
            </div>

            {commentOpen && selQuote && selPop ? (
              <div
                className="w-card w-comment-composer"
                style={{
                  position: "fixed",
                  left: Math.min(Math.max(selPop.x, 200), window.innerWidth - 420),
                  top: Math.max(64, Math.min(selPop.y + 52, window.innerHeight - 140)),
                  width: 380,
                  zIndex: 40,
                }}
              >
                <div className="meta">评:「{selQuote.slice(0, 40)}」</div>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input
                    className="w-input"
                    style={{ flex: 1 }}
                    placeholder="写下你的意见…"
                    value={commentBody}
                    ref={(el) => { el?.focus({ preventScroll: true }); }}
                    onChange={(e) => setCommentBody(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && commentBody.trim()) {
                        sendComment(commentBody.trim(), { quote: selQuote!, prefix: "", suffix: "" });
                      }
                    }}
                  />
                  <button
                    className="w-btn primary"
                    disabled={!commentBody.trim()}
                    onClick={() => {
                      sendComment(commentBody.trim(), { quote: selQuote!, prefix: "", suffix: "" });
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
              {anchoredComments.length > 0 ? (
                <div className="w-cmt-anchored" style={{ height: anchoredH }}>
                  {anchoredComments.map((c) => (
                    <CommentCard
                      key={c.id}
                      c={c}
                      depth={0}
                      top={cardTops.get(c.id)}
                      childrenMap={childrenMap}
                      replyTo={replyTo}
                      replyBody={replyBody}
                      setReplyTo={setReplyTo}
                      setReplyBody={setReplyBody}
                      onJump={jumpToQuote}
                      onSend={sendReply}
                      onHeight={reportCardHeight}
                    />
                  ))}
                </div>
              ) : null}
              {unanchoredComments.map((c) => (
                <CommentCard
                  key={c.id}
                  c={c}
                  depth={0}
                  childrenMap={childrenMap}
                  replyTo={replyTo}
                  replyBody={replyBody}
                  setReplyTo={setReplyTo}
                  setReplyBody={setReplyBody}
                  onJump={jumpToQuote}
                  onSend={sendReply}
                  onHeight={reportCardHeight}
                />
              ))}
              {comments.length === 0 ? (
                <div className="w-empty">还没有评论——选中正文文字即可添加</div>
              ) : null}
            </div>
          </aside>
        ) : (
          /* 收起态:等宽空占位,正文列宽恒定(展开/收起不再挤压布局导致跳顶);FAB 悬浮其上 */
          hasComments ? (
            <>
              <div
                className="w-comments-side is-placeholder"
                aria-hidden="true"
                style={{ height: sideH || undefined }}
              />
              <button
                type="button"
                className="w-comments-fab"
                title="展开评论栏"
                onClick={() => setCommentsOpen(true)}
              >
                💬 {comments.length}
              </button>
            </>
          ) : null
        )) : null}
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
                  if (e.key === "Enter" && exportName.trim()) doExport();
                }}
              />
            </label>
            <div className="w-export-hint">
              {exportHasAssets === null
                ? "正在检查附件…"
                : exportHasAssets
                  ? "将导出 .zip(Markdown + 附件,保持原相对路径)"
                  : "将导出 .md(纯 Markdown 文件)"}
            </div>
            <div className="w-export-ops">
              <button className="w-btn" onClick={() => setExportOpen(false)}>取消</button>
              <button className="w-btn primary" disabled={!exportName.trim()} onClick={doExport}>导出</button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="w-status">
        <span className={statusTone === "warn" ? "warn" : "green"}>● {saveState || "已保存"}</span>
        <span>{canEdit ? "可编辑" : "只读"}</span>
        <span>字数:{charCount}</span>
        <span>版本 v{versionRef.current}</span>
        <div className="spacer" />
        <div className="w-width-ctl" title="正文宽度">
          {([[720, "窄"], [880, "中"], [1100, "宽"], [1400, "全宽"]] as const).map(([w, label]) => (
            <button key={w} className={contentW === w ? "active" : ""} onClick={() => setW(w)}>{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
