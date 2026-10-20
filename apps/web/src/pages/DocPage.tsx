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
  FormattingKeymap, SourceMarkers, MermaidNode,
} from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { ErrorPage } from "./ErrorPage";
import { SharePanel } from "../components/SharePanel";
import { MermaidWebView } from "../components/MermaidWebView";
import "@velora/editor-core/editor.css";
import "@velora/editor-core/extensions/mermaid/mermaid.css";
import "@velora/editor-core/extensions/details/details.css";
import "@velora/editor-core/extensions/toc/toc.css";
import "@velora/editor-core/extensions/svg/svg.css";
import "@velora/editor-core/extensions/htmlblock/htmlblock.css";
import "katex/dist/katex.min.css";

type Doc = Awaited<ReturnType<typeof api.getDoc>>;
type Comment = Awaited<ReturnType<typeof api.listComments>>["comments"][number];

const SAVE_DEBOUNCE_MS = 1500;

/** Mermaid 带实时渲染的 Web 版节点(替换 base 集中的无视图版本) */
const MermaidWeb = MermaidNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MermaidWebView);
  },
});

/** 选中文本浮动工具栏(格式行,桌面 SelectionAIToolbar 同布局) */
function SelectionToolbar({ editor }: { editor: Editor }): React.ReactNode {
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
        <Btn active={editor.isActive("bold")} title="加粗 ⌘B" onClick={() => chain().toggleBold().run()}><strong>B</strong></Btn>
        <Btn active={editor.isActive("italic")} title="斜体 ⌘I" onClick={() => chain().toggleItalic().run()}><em>I</em></Btn>
        <Btn active={editor.isActive("strike")} title="删除线 ⇧⌘S" onClick={() => chain().toggleStrike().run()}><s>S</s></Btn>
        <Btn active={editor.isActive("code")} title="行内代码" onClick={() => chain().toggleCode().run()}>{"<>"}</Btn>
        <span className="w-bb-sep" />
        <Btn
          title="复制选中文字"
          onClick={() => {
            const { from, to } = editor.state.selection;
            void navigator.clipboard.writeText(editor.state.doc.textBetween(from, to, "\n"));
          }}
        >
          ⧉
        </Btn>
      </div>
    </BubbleMenu>
  );
}

/** 格式工具栏(可编辑用户常驻置顶;标题注明快捷键) */
function FormatToolbar({ editor }: { editor: Editor }): React.ReactNode {
  const chain = () => editor.chain().focus();
  const Btn = ({ active, onClick, title, children }: { active?: boolean; onClick: () => void; title: string; children: React.ReactNode }) => (
    <button type="button" className={`w-tbtn ${active ? "active" : ""}`} title={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </button>
  );
  const Sep = () => <span className="w-tsep" />;
  const levels = ["1", "2", "3"] as const;
  const current = levels.find((l) => editor.isActive("heading", { level: Number(l) }));

  return (
    <div className="w-ftoolbar">
      <select
        className="w-tselect"
        value={current ? `h${current}` : "p"}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") chain().setParagraph().run();
          else chain().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">正文 ⌘0</option>
        <option value="h1">标题 1 ⌘1</option>
        <option value="h2">标题 2 ⌘2</option>
        <option value="h3">标题 3 ⌘3</option>
      </select>
      <Sep />
      <Btn active={editor.isActive("bold")} title="加粗 ⌘B" onClick={() => chain().toggleBold().run()}><strong>B</strong></Btn>
      <Btn active={editor.isActive("italic")} title="斜体 ⌘I" onClick={() => chain().toggleItalic().run()}><em>I</em></Btn>
      <Btn active={editor.isActive("strike")} title="删除线 ⇧⌘S" onClick={() => chain().toggleStrike().run()}><s>S</s></Btn>
      <Btn active={editor.isActive("code")} title="行内代码" onClick={() => chain().toggleCode().run()}>{"<>"}</Btn>
      <Sep />
      <Btn active={editor.isActive("bulletList")} title="无序列表 ⌘⌥U" onClick={() => chain().toggleBulletList().run()}>•≡</Btn>
      <Btn active={editor.isActive("orderedList")} title="有序列表 ⌘⌥O" onClick={() => chain().toggleOrderedList().run()}>1≡</Btn>
      <Btn active={editor.isActive("taskList")} title="任务列表 ⌘⌥T" onClick={() => chain().toggleTaskList().run()}>☑</Btn>
      <Btn active={editor.isActive("blockquote")} title="引用 ⌘⌥Q" onClick={() => chain().toggleBlockquote().run()}>❝</Btn>
      <Sep />
      <Btn active={editor.isActive("codeBlock")} title="代码块 ⌘⌥C" onClick={() => chain().toggleCodeBlock().run()}>{"{ }"}</Btn>
      <Btn title="Mermaid 图 ⌘⌥M" onClick={() => chain().insertMermaid().run()}>◇</Btn>
      <Btn title="分割线" onClick={() => chain().setHorizontalRule().run()}>—</Btn>
      <Btn title="表格" onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>⊞</Btn>
      <Sep />
      <Btn title="撤销" onClick={() => chain().undo().run()}>↶</Btn>
      <Btn title="重做" onClick={() => chain().redo().run()}>↷</Btn>
    </div>
  );
}

export function DocPage({
  docId,
  navigate,
  meId,
}: {
  docId: number;
  navigate: (to: string) => void;
  meId: number;
}): React.ReactNode {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [saveState, setSaveState] = useState<string>("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [selQuote, setSelQuote] = useState<string | null>(null);
  const [selPop, setSelPop] = useState<{ x: number; y: number } | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [conflict, setConflict] = useState<{ cloudVersion: number; cloudMd: string } | null>(null);
  const [noPerm, setNoPerm] = useState(false);
  const [reqState, setReqState] = useState<"idle" | "sending" | "sent" | "offline">("idle");
  const [contentW, setContentW] = useState(() => Number(localStorage.getItem("velora-content-w")) || 880);
  const clientRef = useRef<CloudWsClient | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const versionRef = useRef(0);
  const dirtyRef = useRef(false);
  const applyingRef = useRef(false);
  const docLoadedRef = useRef(false);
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
    void clientRef.current.submitCurrent().catch((e: unknown) => {
      const errE = e as { code?: string; payload?: { current?: { version: number; contentMd: string } } };
      if (errE?.code === "VERSION_CONFLICT" && errE.payload?.current) {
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
    onUpdate: () => {
      if (applyingRef.current) return; // 远端应用/载入文档,不是用户编辑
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

  // 载入文档:有权限直接可编辑(无「编辑」按钮,桌面式 WYSIWYG)
  useEffect(() => {
    api.getDoc(docId)
      .then((d) => {
        setDoc(d);
        versionRef.current = d.version;
        const ed = editorRef.current;
        if (ed) {
          applyingRef.current = true;
          ed.commands.setContent(d.contentMd, { contentType: "markdown" });
          applyingRef.current = false;
          ed.setEditable(d.canEdit);
        }
        docLoadedRef.current = true;
      })
      .catch((e) => {
        if (e instanceof CloudAuthError) return navigate("/");
        setErr({ code: (e as { status?: number }).status ?? 500, message: e.message });
      });
    return () => {
      docLoadedRef.current = false;
    };
  }, [docId, navigate, editor]);

  // 评论列表
  useEffect(() => {
    api.listComments(docId).then((r) => setComments(r.comments)).catch(() => {});
  }, [docId]);

  // WS 协同
  useEffect(() => {
    if (!doc || !editor || !doc.canEdit) return;
    const client = new CloudWsClient({
      url: `${location.protocol.replace("http", "ws")}//${location.host}/api/ws?docId=${docId}`,
      submit: async (baseVersion, contentMd) => {
        const r = await api.updateContent(docId, baseVersion, contentMd);
        versionRef.current = r.version;
        dirtyRef.current = false;
        setSaveState(`已保存 v${r.version}`);
        return r.version;
      },
      getLocalMd: () => editorRef.current?.getMarkdown() ?? "",
      getLocalVersion: () => versionRef.current,
      onDocUpdated: (contentMd, version) => {
        // 版本闸:自己提交的回声 version 不超前,直接忽略;
        // 超前 = 他人或自己另一台设备更新 → 应用(本地干净时)
        if (version <= versionRef.current) return;
        if (dirtyRef.current) {
          // 本地有未推送修改:不覆盖编辑器,交冲突条由用户决定
          setConflict({ cloudVersion: version, cloudMd: contentMd });
          setSaveState("云端有新版本,待处理");
          return;
        }
        versionRef.current = version;
        applyingRef.current = true;
        applyRemoteDocument(editor, contentMd);
        applyingRef.current = false;
        setSaveState(`已同步 v${version}`);
      },
      onLockState: (locks) => editor.commands.setCollabLockState(locks),
      onLockResult: (blockId, ok) => {
        if (ok) editor.commands.markMyHold(blockId);
      },
      onCommentsInvalidated: () => {
        api.listComments(docId).then((r) => setComments(r.comments)).catch(() => {});
      },
      onStatus: (s) => setSaveState(s === "open" ? "" : s === "connecting" ? "连接中…" : "离线(自动重连)"),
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

  /** 申请编辑权限:飞书通知所有者 */
  const requestAccess = (): void => {
    setReqState("sending");
    api.requestAccess(docId)
      .then((r) => {
        setReqState(r.delivered || r.throttled ? "sent" : "offline");
      })
      .catch(() => setReqState("offline"));
  };

  if (err) return <ErrorPage code={err.code} message={err.message} navigate={navigate} />;
  if (!doc) return <div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div>;

  const canEdit = doc.canEdit;
  const statusTone = saveState.includes("冲突") || saveState.includes("待处理")
    ? "warn"
    : saveState.startsWith("已保存") || saveState.startsWith("已同步")
      ? "ok"
      : "";

  return (
    <div className="w-page" style={{ maxWidth: "none" }}>
      <div className="w-content-wrap">
        <div className="w-doc-header">
          <div className="w-doc-title-wrap">
            <h1 className="w-doc-title">{doc.title}</h1>
            <span className="meta">
              {doc.ownerName} · {saveState || `更新于 ${new Date(doc.updatedAt).toLocaleString()}`}
            </span>
          </div>
          <div className="w-doc-actions">
            {saveState ? <span className={`w-save-chip ${statusTone}`}>{saveState}</span> : null}
            <div className="w-width-ctl">
              {([[720, "窄"], [880, "中"], [1100, "宽"], [1400, "全宽"]] as const).map(([w, label]) => (
                <button key={w} className={contentW === w ? "active" : ""} onClick={() => setW(w)}>{label}</button>
              ))}
            </div>
            <a className="w-btn sm" href={api.exportUrl(docId)}>导出</a>
          </div>
        </div>

        {conflict ? (
          <div className="w-conflict-bar">
            <span>☁ 云端已有新版本(v{conflict.cloudVersion}),与你本地未保存的修改冲突</span>
            <button className="w-btn sm" onClick={loadCloud}>载入云端</button>
            <button className="w-btn sm primary" onClick={overwriteCloud}>以本地覆盖</button>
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

        {canEdit && editor ? <FormatToolbar editor={editor} /> : null}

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
              setSelPop({ x: rect.left + rect.width / 2, y: rect.top - 44 });
            } else {
              setSelQuote(null);
              setSelPop(null);
            }
          }}
        >
          {editor ? <EditorContent editor={editor} /> : null}
          {editor && canEdit ? <SelectionToolbar editor={editor} /> : null}
        </div>

        {selPop ? (
          <div
            className="w-sel-pop"
            style={{ position: "fixed", left: selPop.x, top: selPop.y, transform: "translateX(-50%)" }}
          >
            <button onClick={() => { setCommentOpen(true); setSelPop(null); }}>💬 评论</button>
            <button onClick={() => { void navigator.clipboard.writeText(selQuote!); setSelPop(null); }}>复制</button>
          </div>
        ) : null}

        {commentOpen && selQuote ? (
          <div className="w-card" style={{ margin: "12px 0" }}>
            <div className="meta">评:「{selQuote.slice(0, 40)}」</div>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <input
                className="w-input"
                style={{ flex: 1 }}
                placeholder="写下你的意见…"
                value={commentBody}
                autoFocus
                onChange={(e) => setCommentBody(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && commentBody.trim()) {
                    api.addComment(docId, commentBody, { quote: selQuote!, prefix: "", suffix: "" })
                      .then(() => api.listComments(docId))
                      .then((r) => {
                        setComments(r.comments);
                        setCommentBody("");
                        setCommentOpen(false);
                        setSelQuote(null);
                      })
                      .catch((e2) => setErr({ code: 500, message: e2.message }));
                  }
                }}
              />
              <button
                className="w-btn primary"
                disabled={!commentBody.trim()}
                onClick={() => {
                  api.addComment(docId, commentBody, { quote: selQuote!, prefix: "", suffix: "" })
                    .then(() => api.listComments(docId))
                    .then((r) => {
                      setComments(r.comments);
                      setCommentBody("");
                      setCommentOpen(false);
                      setSelQuote(null);
                    })
                    .catch((e2) => setErr({ code: 500, message: e2.message }));
                }}
              >
                提交
              </button>
            </div>
          </div>
        ) : null}

        <div className="w-comments">
          <h3>评论({comments.length})</h3>
          {comments.length === 0 ? <div className="w-empty">还没有评论——选中正文文字即可添加</div> : null}
          {comments.map((c) => (
            <div key={c.id} className={`w-comment ${c.mismatch ? "mismatch" : ""}`}>
              <span className="avatar">{c.displayName.slice(0, 1)}</span>
              <div style={{ flex: 1 }}>
                <div>
                  <strong style={{ fontSize: 13 }}>{c.displayName}</strong>
                  <span className="meta"> {new Date(c.createdAt).toLocaleString()}</span>
                </div>
                <div className="body">{c.body}</div>
                {c.anchor?.quote ? <span className="quote">「{c.anchor.quote.slice(0, 40)}」</span> : null}
                {c.mismatch ? <div className="mismatch-tag">⚠ 锚点已失效(原文字被修改)</div> : null}
              </div>
            </div>
          ))}
        </div>

        <SharePanel docId={docId} docTitle={doc.title} role={doc.role} />
      </div>
    </div>
  );
}
