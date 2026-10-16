/**
 * 云端文档阅读页:editor-core 只读渲染(md 保真承诺的 Web 兑现)。
 */
import { useEffect, useState } from "react";
import { veloraBaseExtensions } from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { ErrorPage } from "./ErrorPage";
import { SharePanel } from "../components/SharePanel";

export function DocReadPage({ docId, navigate }: { docId: number; navigate: (to: string) => void }): React.ReactNode {
  const [doc, setDoc] = useState<Awaited<ReturnType<typeof api.getDoc>> | null>(null);
  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [html, setHtml] = useState("");
  const [comments, setComments] = useState<Awaited<ReturnType<typeof api.listComments>>["comments"]>([]);
  const [commentBody, setCommentBody] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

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
    // md → HTML:editor-core 同源解析 + tiptap HTML 序列化(浏览器环境)
    void Promise.all([
      import("@velora/editor-core/markdown"),
      import("@tiptap/html"),
    ])
      .then(([{ parseMarkdownStandalone }, htmlMod]) => {
        const html = htmlMod.generateHTML(parseMarkdownStandalone(doc.contentMd) as never, veloraBaseExtensions());
        if (!cancelled) setHtml(html);
      })
      .catch((e) => {
        if (!cancelled) setErr({ code: 500, message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [doc]);

  if (err) return <ErrorPage code={err.code} message={err.message} navigate={navigate} />;
  if (!doc) return <div>加载中…</div>;

  return (
    <div>
      <h1>{doc.title}</h1>
      <p style={{ fontSize: 12, color: "#888" }}>
        {doc.ownerName} · 版本 {doc.version} · 你的角色 {doc.role}
        {doc.canEdit ? (
          <>
            {" · "}
            <a
              href={`#/doc/${docId}/edit`}
              onClick={(ev) => {
                ev.preventDefault();
                navigate(`/doc/${docId}/edit`);
              }}
            >
              编辑
            </a>
          </>
        ) : null}
        {" · "}
        <a href={api.exportUrl(docId)}>导出 md</a>
      </p>
      {/* 正文渲染区(选中文本可评论) */}
      <article
        className="velora-doc"
        style={{ lineHeight: 1.7 }}
        onMouseUp={() => {
          const sel = window.getSelection();
          const text = sel?.toString() ?? "";
          setSelected(text.trim() ? text : null);
        }}
      >
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </article>

      {selected ? (
        <div style={{ margin: "12px 0", padding: 12, border: "1px solid #ddd", borderRadius: 6 }}>
          <div style={{ fontSize: 12, color: "#888" }}>评:「{selected.slice(0, 40)}」</div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input
              style={{ flex: 1 }}
              value={commentBody}
              placeholder="写下你的意见…"
              onChange={(e) => setCommentBody(e.target.value)}
            />
            <button
              onClick={() => {
                if (!commentBody.trim()) return;
                api.addComment(docId, commentBody, { quote: selected, prefix: "", suffix: "" })
                  .then(() => api.listComments(docId))
                  .then((r) => {
                    setComments(r.comments);
                    setCommentBody("");
                    setSelected(null);
                  })
                  .catch((e) => setErr({ code: 500, message: e.message }));
              }}
            >
              提交评论
            </button>
          </div>
        </div>
      ) : null}

      <SharePanel docId={docId} docTitle={doc.title} />
      <section style={{ marginTop: 24, borderTop: "1px solid #eee", paddingTop: 12 }}>
        <h3>评论({comments.length})</h3>
        {comments.map((c) => (
          <div key={c.id} style={{ opacity: c.mismatch ? 0.6 : 1, padding: "6px 0" }}>
            <strong>{c.displayName}</strong>
            <span style={{ fontSize: 12, color: "#888" }}> {new Date(c.createdAt).toLocaleString()}</span>
            <div>{c.body}</div>
            <div style={{ fontSize: 12, color: "#888" }}>「{c.anchor?.quote?.slice(0, 30)}」</div>
            {c.mismatch ? <div style={{ fontSize: 12, color: "#b45309" }}>锚点已失效</div> : null}
          </div>
        ))}
      </section>
    </div>
  );
}


