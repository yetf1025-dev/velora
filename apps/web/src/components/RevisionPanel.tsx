/**
 * 版本历史面板:左版本列表(作者/时间/当前标记),右渲染预览,可回滚。
 * 预览走静态渲染管线(generateHTML + mermaid/katex 后处理),
 * 排版与编辑器同主题(.velora-editor)。回滚 = 以历史版新建版本,历史不断。
 */
import { useEffect, useState } from "react";
import { veloraBaseExtensions } from "@velora/editor-core";
import { api } from "../lib/api";

type Rev = { version: number; displayName: string; createdAt: string };

export function RevisionPanel({
  docId,
  currentVersion,
  canEdit,
  onClose,
  onRollback,
}: {
  docId: number;
  currentVersion: number;
  canEdit: boolean;
  onClose: () => void;
  /** 回滚完成后由 DocPage 采纳内容 */
  onRollback: (version: number, rolledTo: number, contentMd: string) => void;
}): React.ReactNode {
  const [revisions, setRevisions] = useState<Rev[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [html, setHtml] = useState("");
  const [loadingRev, setLoadingRev] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listRevisions(docId)
      .then((r) => {
        setRevisions(r.revisions);
        // 默认选中当前版本的前一版(最常见的回滚目标)
        const prev = r.revisions.find((x) => x.version < currentVersion);
        setSelected(prev?.version ?? r.revisions[0]?.version ?? null);
      })
      .catch((e) => setError(e.message));
  }, [docId, currentVersion]);

  // 选中版本 → 拉正文 → 静态渲染(mermaid/katex 后处理)
  useEffect(() => {
    if (selected == null) return;
    let cancelled = false;
    setLoadingRev(true);
    setHtml("");
    void api.getRevision(docId, selected)
      .then(async (r) => {
        const [{ parseMarkdownStandalone }, { generateHTML }] = await Promise.all([
          import("@velora/editor-core/markdown"),
          import("@tiptap/html"),
        ]);
        if (cancelled) return;
        setHtml(generateHTML(parseMarkdownStandalone(r.contentMd) as never, veloraBaseExtensions()));
        setLoadingRev(false);
        // 后处理(容器渲染完成后)
        requestAnimationFrame(async () => {
          if (cancelled) return;
          const root = document.querySelector(".w-rev-preview");
          if (!root) return;
          try {
            const mermaidMod = await import("mermaid");
            const mermaid = mermaidMod.default;
            mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "loose" });
            const nodes = root.querySelectorAll<HTMLElement>("[data-type='mermaid'][data-source]");
            let i = 0;
            for (const el of nodes) {
              const { svg } = await mermaid.render(`mmd-rev-${i++}`, el.getAttribute("data-source") ?? "");
              el.innerHTML = svg;
            }
          } catch { /* 图渲染失败不阻塞预览 */ }
          try {
            const katexMod = await import("katex");
            const katex = katexMod.default;
            root.querySelectorAll<HTMLElement>("[data-latex]").forEach((el) => {
              el.innerHTML = katex.renderToString(el.getAttribute("data-latex") ?? "", {
                displayMode: el.tagName === "DIV",
                throwOnError: false,
              });
            });
          } catch { /* 同上 */ }
        });
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e.message);
          setLoadingRev(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [docId, selected]);

  const doRollback = (): void => {
    if (selected == null || rolling) return;
    setRolling(true);
    setError(null);
    api.rollback(docId, selected)
      .then((r) => {
        onRollback(r.rolledBackTo, r.version, r.contentMd);
      })
      .catch((e) => {
        setError(e.message);
        setRolling(false);
      });
  };

  return (
    <div className="w-rev-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-rev-panel">
        <div className="w-rev-head">
          <h3>版本历史</h3>
          <span className="meta">当前 v{currentVersion} · 回滚会以此版内容创建新版本,历史保留</span>
          <button className="w-noperm-close" title="关闭" onClick={onClose}>✕</button>
        </div>
        <div className="w-rev-body">
          <div className="w-rev-list">
            {revisions.map((r) => (
              <button
                key={r.version}
                type="button"
                className={`w-rev-item ${selected === r.version ? "active" : ""}`}
                onClick={() => setSelected(r.version)}
              >
                <span className="v">v{r.version}{r.version === currentVersion ? " · 当前" : ""}</span>
                <span className="meta">{r.displayName} · {new Date(r.createdAt).toLocaleString()}</span>
              </button>
            ))}
            {revisions.length === 0 ? <div className="w-empty" style={{ padding: 16 }}>暂无历史</div> : null}
          </div>
          <div className="w-rev-preview velora-editor">
            {loadingRev ? <div className="meta" style={{ padding: 16 }}>加载中…</div> : null}
            {error ? <div className="meta" style={{ padding: 16, color: "var(--danger)" }}>{error}</div> : null}
            {!loadingRev && !error ? <div dangerouslySetInnerHTML={{ __html: html }} /> : null}
          </div>
        </div>
        <div className="w-rev-foot">
          <span className="meta">
            {selected != null ? `将回滚到 v${selected}(内容以此版为准)` : ""}
          </span>
          <button
            className="w-btn primary"
            disabled={selected == null || selected === currentVersion || rolling || !canEdit}
            title={canEdit ? "" : "无编辑权限"}
            onClick={doRollback}
          >
            {rolling ? "回滚中…" : `回滚到 v${selected ?? "-"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
