/**
 * 云端文档阅读页:editor-core 只读渲染(md 保真承诺的 Web 兑现)。
 */
import { useEffect, useState } from "react";
import { veloraBaseExtensions } from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { ErrorPage } from "./ErrorPage";
import { SharePanel } from "../components/SharePanel";

type Doc = Awaited<ReturnType<typeof api.getDoc>>;
type Comment = Awaited<ReturnType<typeof api.listComments>>["comments"][number];

export function DocReadPage({ docId, navigate }: { docId: number; navigate: (to: string) => void }): React.ReactNode {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [html, setHtml] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [selQuote, setSelQuote] = useState<string | null>(null);
  const [selPop, setSelPop] = useState<{ x: number; y: number } | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);

  useEffect(() => {
    api.getDoc(docId)
      .then(setDoc)
      .catch((e) => {
        if (e instanceof CloudAuthError) return navigate("/");
        setErr({ code: (e as { status?: number }).status ?? 500, message: e.message });
      });
    api.listComments(docId).then((r) => setComments(r.comments)).catch(() => {});
  }, [docId, navigate]);

  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    void Promise.all([
      import("@velora/editor-core/markdown"),
      import("@tiptap/html"),
      import("mermaid"),
      import("katex"),
    ])
      .then(async ([{ parseMarkdownStandalone }, { generateHTML }, mermaidMod, katexMod]) => {
        const html = generateHTML(parseMarkdownStandalone(doc.contentMd) as never, veloraBaseExtensions());
        if (cancelled) return;
        setHtml(html);
        // DOM 就绪后:代码高亮 / Mermaid(data-source)/ KaTeX(data-latex)
        requestAnimationFrame(async () => {
          if (cancelled) return;
          document.querySelectorAll(".w-article pre code").forEach((el) => {
            try {
              (window as unknown as { hljs?: { highlightElement: (el: Element) => void } }).hljs?.highlightElement(el);
            } catch { /* 高亮失败不影响内容 */ }
          });
          try {
            const mermaid = (mermaidMod as unknown as { default: { initialize: (o: unknown) => void; render: (id: string, src: string) => Promise<{ svg: string }> } }).default;
            mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "loose" });
            const nodes = document.querySelectorAll<HTMLElement>(".w-article [data-type='mermaid'][data-source]");
            let i = 0;
            for (const el of nodes) {
              const src = el.getAttribute("data-source") ?? "";
              const { svg } = await mermaid.render(`mmd-web-${i++}`, src);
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
  }, [doc]);

  if (err) return <ErrorPage code={err.code} message={err.message} navigate={navigate} />;
  if (!doc) return <div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div>;

  return (
    <div className="w-page narrow">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <span className="meta">
          {doc.ownerName} · 更新于 {new Date(doc.updatedAt).toLocaleString()}
        </span>
        <span style={{ display: "flex", gap: 8 }}>
          {doc.canEdit ? (
            <a
              className="w-btn sm"
              href={`#/doc/${docId}/edit`}
              onClick={(ev) => {
                ev.preventDefault();
                navigate(`/doc/${docId}/edit`);
              }}
            >
              编辑
            </a>
          ) : null}
          <a className="w-btn sm" href={api.exportUrl(docId)}>导出 md</a>
        </span>
      </div>

      <h1 style={{ fontSize: 26, fontWeight: 700, margin: "0 0 16px", letterSpacing: "-0.01em" }}>{doc.title}</h1>

      <article
        className="w-article"
        onMouseUp={() => {
          const sel = window.getSelection();
          const text = sel?.toString().trim() ?? "";
          if (text && !sel!.isCollapsed) {
            const range = sel!.getRangeAt(0);
            const rect = range.getBoundingClientRect();
            setSelQuote(text);
            setSelPop({ x: rect.left + rect.width / 2, y: rect.top - 44 });
            setCommentOpen(false);
          } else {
            setSelQuote(null);
            setSelPop(null);
          }
        }}
      >
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </article>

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

      <SharePanel docId={docId} docTitle={doc.title} role={doc.role} />
    </div>
  );
}
