/**
 * 云端文档页(阅读/编辑统一视图):
 * - 有编辑权限:同一排版内直接编辑(编辑即自动保存,2s 防抖+立即保存),可切「完成」回只读
 * - 只读权限:同排版渲染;选中文字可评论;分享面板
 * 渲染后处理:代码高亮 / Mermaid(data-source)/ KaTeX(data-latex)
 */
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { veloraBaseExtensions, CollabLock, CloudWsClient, applyRemoteDocument } from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { ErrorPage } from "./ErrorPage";
import { SharePanel } from "../components/SharePanel";

type Doc = Awaited<ReturnType<typeof api.getDoc>>;
type Comment = Awaited<ReturnType<typeof api.listComments>>["comments"][number];

/** 格式工具栏(编辑态显示) */
function FormatToolbar({ editor }: { editor: Editor }): React.ReactNode {
  const chain = () => editor.chain().focus();
  const Btn = ({
    active, onClick, title, children,
  }: { active?: boolean; onClick: () => void; title: string; children: React.ReactNode }) => (
    <button
      type="button"
      className={`w-tbtn ${active ? "active" : ""}`}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
  const Sep = () => <span className="w-tsep" />;
  const levels = ["1", "2", "3"] as const;

  return (
    <div className="w-ftoolbar">
      <select
        className="w-tselect"
        value={levels.find((l) => editor.isActive("heading", { level: Number(l) }))
          ? `h${levels.find((l) => editor.isActive("heading", { level: Number(l) }))}`
          : "p"}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") chain().setParagraph().run();
          else chain().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">正文</option>
        <option value="h1">标题 1</option>
        <option value="h2">标题 2</option>
        <option value="h3">标题 3</option>
      </select>
      <Sep />
      <Btn active={editor.isActive("bold")} title="加粗" onClick={() => chain().toggleBold().run()}>
        <strong>B</strong>
      </Btn>
      <Btn active={editor.isActive("italic")} title="斜体" onClick={() => chain().toggleItalic().run()}>
        <em>I</em>
      </Btn>
      <Btn active={editor.isActive("strike")} title="删除线" onClick={() => chain().toggleStrike().run()}>
        <s>S</s>
      </Btn>
      <Btn active={editor.isActive("code")} title="行内代码" onClick={() => chain().toggleCode().run()}>
        {"<>"}
      </Btn>
      <Sep />
      <Btn active={editor.isActive("bulletList")} title="无序列表" onClick={() => chain().toggleBulletList().run()}>
        •≡
      </Btn>
      <Btn active={editor.isActive("orderedList")} title="有序列表" onClick={() => chain().toggleOrderedList().run()}>
        1≡
      </Btn>
      <Btn active={editor.isActive("taskList")} title="任务列表" onClick={() => chain().toggleTaskList().run()}>
        ☑
      </Btn>
      <Btn active={editor.isActive("blockquote")} title="引用" onClick={() => chain().toggleBlockquote().run()}>
        ❝
      </Btn>
      <Sep />
      <Btn active={editor.isActive("codeBlock")} title="代码块" onClick={() => chain().toggleCodeBlock().run()}>
        {"{ }"}
      </Btn>
      <Btn title="分割线" onClick={() => chain().setHorizontalRule().run()}>
        —
      </Btn>
      <Btn
        title="表格"
        onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
      >
        ⊞
      </Btn>
      <Sep />
      <Btn title="撤销" onClick={() => chain().undo().run()}>↶</Btn>
      <Btn title="重做" onClick={() => chain().redo().run()}>↷</Btn>
    </div>
  );
}

export function DocPage({ docId, initialEdit, navigate }: { docId: number; initialEdit: boolean; navigate: (to: string) => void }): React.ReactNode {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [savedVersion, setSavedVersion] = useState(0);
  const [saveState, setSaveState] = useState<string>("");
  const [editing, setEditing] = useState(initialEdit);
  const [html, setHtml] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [selQuote, setSelQuote] = useState<string | null>(null);
  const [selPop, setSelPop] = useState<{ x: number; y: number } | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [contentW, setContentW] = useState(() => Number(localStorage.getItem("velora-content-w")) || 880);
  const clientRef = useRef<CloudWsClient | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const pendingContent = useRef<string | null>(null);
  const pendingEditable = useRef<boolean>(false);

  const setW = (w: number): void => {
    setContentW(w);
    document.documentElement.style.setProperty("--content-w", `${w}px`);
    localStorage.setItem("velora-content-w", String(w));
  };

  // 编辑器(挂载一次;内容与可编辑态经 ref 就绪后注入)
  const editor = useEditor({
    extensions: [...veloraBaseExtensions(), CollabLock.configure({})],
    content: "",
    contentType: "markdown",
    editable: false,
    onUpdate: () => {
      // 本地编辑 → 自动推送(乐观锁;冲突在 submitCurrent catch 处理)
      if (clientRef.current) {
        setSaveState("编辑中…");
        void clientRef.current.submitCurrent().catch((e: unknown) => {
          const errE = e as { code?: string; payload?: { current?: { version: number; contentMd: string } } };
          if (errE?.code === "VERSION_CONFLICT" && errE.payload?.current) {
            setSavedVersion(errE.payload.current.version);
            const ed = editorRef.current;
            if (ed) applyRemoteDocument(ed, errE.payload.current.contentMd);
            setSaveState("冲突:已载入云端最新版");
          }
        });
      }
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // 载入文档
  useEffect(() => {
    api.getDoc(docId)
      .then((d) => {
        setDoc(d);
        setSavedVersion(d.version);
        pendingContent.current = d.contentMd;
        pendingEditable.current = d.canEdit && initialEdit;
        const ed = editorRef.current;
        if (ed) {
          ed.commands.setContent(d.contentMd, { contentType: "markdown" });
          ed.setEditable(pendingEditable.current);
        }
      })
      .catch((e) => {
        if (e instanceof CloudAuthError) return navigate("/");
        setErr({ code: (e as { status?: number }).status ?? 500, message: e.message });
      });
  }, [docId, initialEdit, navigate, editor]);

  // 编辑器就绪:注入待载内容 / 注册 ws 协同
  useEffect(() => {
    if (!editor) return;
    if (pendingContent.current !== null) {
      editor.commands.setContent(pendingContent.current, { contentType: "markdown" });
      editor.setEditable(pendingEditable.current);
      pendingContent.current = null;
    }
  }, [editor]);

  useEffect(() => {
    if (!doc || !editor || !doc.canEdit) return;
    const client = new CloudWsClient({
      url: `${location.protocol.replace("http", "ws")}//${location.host}/api/ws?docId=${docId}`,
      submit: async (baseVersion, contentMd) => {
        const r = await api.updateContent(docId, baseVersion, contentMd);
        setSavedVersion(r.version);
        setSaveState(`已保存 v${r.version}`);
        return r.version;
      },
      getLocalMd: () => editor.getMarkdown(),
      getLocalVersion: () => savedVersion,
      onDocUpdated: (contentMd, version) => {
        setSavedVersion(version);
        applyRemoteDocument(editor, contentMd);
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
      client.close();
      clientRef.current = null;
    };
  }, [doc, editor]);

  // 渲染(只读态或初次):md → HTML + 后处理
  useEffect(() => {
    if (!doc || editing || !editor) {
      return;
    }
    let cancelled = false;
    void Promise.all([
      import("@velora/editor-core/markdown"),
      import("@tiptap/html"),
      import("mermaid"),
      import("katex"),
    ])
      .then(async ([{ parseMarkdownStandalone }, { generateHTML }, mermaidMod, katexMod]) => {
        const rendered = generateHTML(parseMarkdownStandalone(doc.contentMd) as never, veloraBaseExtensions());
        if (cancelled) return;
        setHtml(rendered);
        requestAnimationFrame(async () => {
          if (cancelled) return;
          document.querySelectorAll(".w-article pre code").forEach((el) => {
            try {
              (window as unknown as { hljs?: { highlightElement: (el: Element) => void } }).hljs?.highlightElement(el);
            } catch { /* 忽略 */ }
          });
          try {
            const mermaid = (mermaidMod as unknown as { default: { initialize: (o: unknown) => void; render: (id: string, src: string) => Promise<{ svg: string }> } }).default;
            mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "loose" });
            const nodes = document.querySelectorAll<HTMLElement>(".w-article [data-type='mermaid'][data-source]");
            let i = 0;
            for (const el of nodes) {
              const { svg } = await mermaid.render(`mmd-web-${i++}`, el.getAttribute("data-source") ?? "");
              el.innerHTML = svg;
            }
          } catch (e) {
            console.warn("mermaid 渲染失败:", e instanceof Error ? e.message : e);
          }
          try {
            const katex = (katexMod as unknown as { default: { renderToString: (s: string, o?: unknown) => string } }).default;
            document.querySelectorAll<HTMLElement>(".w-article [data-latex]").forEach((el) => {
              el.innerHTML = katex.renderToString(el.getAttribute("data-latex") ?? "", {
                displayMode: el.tagName === "DIV",
                throwOnError: false,
              });
            });
          } catch (e) {
            console.warn("katex 渲染失败:", e instanceof Error ? e.message : e);
          }
        });
      })
      .catch((e) => {
        if (!cancelled) setErr({ code: 500, message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [doc, editing, editor]);

  // 切换编辑/只读
  const toggleEdit = (): void => {
    const next = !editing;
    setEditing(next);
    editor?.setEditable(next && (doc?.canEdit ?? false));
    if (!next) {
      // 回只读:用当前编辑器内容渲染(保证展示最新)
      const md = editor?.getMarkdown() ?? doc?.contentMd ?? "";
      setHtml("");
      void import("@tiptap/html").then(({ generateHTML }) => {
        void import("@velora/editor-core/markdown").then(({ parseMarkdownStandalone }) => {
          setHtml(generateHTML(parseMarkdownStandalone(md) as never, veloraBaseExtensions()));
        });
      });
    }
  };

  if (err) return <ErrorPage code={err.code} message={err.message} navigate={navigate} />;
  if (!doc) return <div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div>;

  const canEdit = doc.canEdit;
  const showEditor = editing && canEdit;

  return (
    <div className="w-page" style={{ maxWidth: "none" }}>
      <div className="w-content-wrap">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span className="meta">
            {doc.ownerName} · {saveState || `更新于 ${new Date(doc.updatedAt).toLocaleString()}`}
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            {canEdit ? (
              <button className="w-btn sm primary" onClick={toggleEdit}>
                {editing ? "完成" : "编辑"}
              </button>
            ) : null}
            <a className="w-btn sm" href={api.exportUrl(docId)}>导出 md</a>
          </span>
        </div>

        <h1 style={{ fontSize: 26, fontWeight: 700, margin: "0 0 16px", letterSpacing: "-0.01em" }}>{doc.title}</h1>

        {showEditor && editor ? <FormatToolbar editor={editor} /> : null}

        {showEditor && editor ? (
          <div className="w-article w-editor-shell" style={{ padding: "32px 40px" }}>
            <EditorContent editor={editor} style={{ lineHeight: 1.7 }} />
          </div>
        ) : (
          <article
            className="w-article"
            onMouseUp={() => {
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
            <div dangerouslySetInnerHTML={{ __html: html }} />
          </article>
        )}

        {selPop ? (
          <div
            className="w-sel-pop"
            style={{ position: "fixed", left: selPop.x, top: selPop.y + window.scrollY, transform: "translateX(-50%)" }}
          >
            <button
              onClick={() => {
                setCommentOpen(true);
                setSelPop(null);
              }}
            >
              💬 添加评论
            </button>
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
          <h3 style={{ fontSize: 15 }}>评论({comments.length})</h3>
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

        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, marginTop: 20 }}>
          <span className="meta">阅读宽度</span>
          <div className="w-width-ctl">
            {([[720, "窄"], [880, "中"], [1100, "宽"], [1400, "全宽"]] as const).map(([w, label]) => (
              <button key={w} className={contentW === w ? "active" : ""} onClick={() => setW(w)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <SharePanel docId={docId} docTitle={doc.title} role={doc.role} />
      </div>
    </div>
  );
}
