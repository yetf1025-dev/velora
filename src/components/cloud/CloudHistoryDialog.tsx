/**
 * 云端版本历史对话框:左侧版本列表(作者/时间/当前标记),右侧两视图——
 * - 差异视图(默认):所选版本 vs 当前版本逐块对比(回滚将恢复/将移除),
 *   与服务端合并引擎同源(editor-core diff.ts),帮助决定是否回滚
 * - 源码视图:该版 Markdown 全文
 * 回滚 = 以历史版新建版本,历史链不断;完成后本地立即采纳,其他端广播对齐。
 */
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { History, RotateCcw, X } from "lucide-react";
import { diffBlocks, type DiffRow } from "@velora/editor-core";
import { useCloudStore } from "../../state/cloudStore";
import { rollbackCloudVersion } from "../../platform/cloudSyncBridge";

type Rev = { version: number; userId: number; displayName: string; createdAt: string };

function DiffRows({ rows }: { rows: DiffRow[] }): React.ReactNode {
  const changes = rows.filter((r) => r.kind !== "same");
  if (changes.length === 0) {
    return <div className="p-4 text-xs" style={{ color: "var(--vl-text-faint)" }}>所选版本与当前版本内容一致</div>;
  }
  return (
    <div className="flex flex-col gap-2">
      {changes.map((r, i) => {
        if (r.kind === "added") {
          return (
            <div key={i} className="rounded-md border" style={{ borderColor: "#fecaca" }}>
              <span className="rounded-td inline-block px-2 py-0.5 text-[11px] font-semibold" style={{ background: "#fef2f2", color: "#b91c1c", borderRadius: "5px 0 6px 0" }}>+ 回滚将移除</span>
              <pre className="m-0 max-h-52 overflow-y-auto whitespace-pre-wrap break-words p-2 text-[11.5px] leading-relaxed" style={{ fontFamily: "var(--vl-font-mono)", background: "#fff5f5" }}>{r.text}</pre>
            </div>
          );
        }
        if (r.kind === "removed") {
          return (
            <div key={i} className="rounded-md border" style={{ borderColor: "#bbf7d0" }}>
              <span className="inline-block px-2 py-0.5 text-[11px] font-semibold" style={{ background: "#f0fdf4", color: "#15803d", borderRadius: "5px 0 6px 0" }}>− 回滚将恢复</span>
              <pre className="m-0 max-h-52 overflow-y-auto whitespace-pre-wrap break-words p-2 text-[11.5px] leading-relaxed" style={{ fontFamily: "var(--vl-font-mono)", background: "#f0fdf4" }}>{r.text}</pre>
            </div>
          );
        }
        if (r.kind === "modified") {
          return (
            <div key={i} className="rounded-md border" style={{ borderColor: "#fde68a" }}>
              <div>
                <span className="inline-block px-2 py-0.5 text-[11px] font-semibold" style={{ background: "#fef2f2", color: "#b91c1c", borderRadius: "5px 0 0 0" }}>− 当前(回滚后移除)</span>
                <pre className="m-0 max-h-44 overflow-y-auto whitespace-pre-wrap break-words p-2 text-[11.5px] leading-relaxed" style={{ fontFamily: "var(--vl-font-mono)", background: "#fff5f5" }}>{r.newText}</pre>
              </div>
              <div style={{ borderTop: "1px dashed var(--vl-border)" }}>
                <span className="inline-block px-2 py-0.5 text-[11px] font-semibold" style={{ background: "#f0fdf4", color: "#15803d" }}>+ 所选版本(回滚后恢复)</span>
                <pre className="m-0 max-h-44 overflow-y-auto whitespace-pre-wrap break-words p-2 text-[11.5px] leading-relaxed" style={{ fontFamily: "var(--vl-font-mono)", background: "#f0fdf4" }}>{r.oldText}</pre>
              </div>
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

export function CloudHistoryDialog({
  open,
  onOpenChange,
  docId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  docId: number;
}): React.ReactNode {
  const currentVersion = useCloudStore((s) => s.cloudDoc?.version ?? 0);
  const [revisions, setRevisions] = useState<Rev[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [currentMd, setCurrentMd] = useState<string | null>(null);
  const [view, setView] = useState<"diff" | "source">("diff");
  const [loading, setLoading] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    const svc = useCloudStore.getState().svc;
    void svc
      .getDoc(docId)
      .then((d) => setCurrentMd(d.contentMd))
      .catch(() => {});
    svc
      .request<{ revisions: Rev[] }>(`/api/docs/${docId}/revisions`)
      .then((r) => {
        setRevisions(r.revisions);
        const prev = r.revisions.find((x) => x.version < currentVersion);
        setSelected(prev?.version ?? r.revisions[0]?.version ?? null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [open, docId, currentVersion]);

  useEffect(() => {
    if (selected == null) return;
    setContent(null);
    const svc = useCloudStore.getState().svc;
    void svc
      .request<{ contentMd: string }>(`/api/docs/${docId}/revisions/${selected}`)
      .then((r) => setContent(r.contentMd))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [docId, selected]);

  const doRollback = async (): Promise<void> => {
    if (selected == null || rolling) return;
    setRolling(true);
    setError(null);
    const r = await rollbackCloudVersion(docId, selected);
    setRolling(false);
    if (r.ok) onOpenChange(false);
    else setError(r.error);
  };

  const diffRows = content != null && currentMd != null ? diffBlocks(content, currentMd) : null;
  const changeCount = diffRows ? diffRows.filter((r) => r.kind !== "same").length : 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="vl-dialog-overlay" />
        <Dialog.Content
          className="vl-dialog"
          style={{ width: 860, maxWidth: "94vw", height: 580, maxHeight: "90vh", display: "flex", flexDirection: "column" }}
          aria-describedby={undefined}
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-1.5 text-sm font-semibold">
              <History size={14} /> 云端版本历史 · 当前 v{currentVersion}
            </Dialog.Title>
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="vl-btn text-[11px]"
                style={{ padding: "2px 10px", background: view === "diff" ? "var(--vl-accent-soft)" : undefined, color: view === "diff" ? "var(--vl-accent)" : undefined }}
                onClick={() => setView("diff")}
              >
                与当前差异
              </button>
              <button
                type="button"
                className="vl-btn text-[11px]"
                style={{ padding: "2px 10px", background: view === "source" ? "var(--vl-accent-soft)" : undefined, color: view === "source" ? "var(--vl-accent)" : undefined }}
                onClick={() => setView("source")}
              >
                源码
              </button>
              <Dialog.Close className="vl-dialog-close">
                <X size={14} />
              </Dialog.Close>
            </div>
          </div>

          <div className="mt-3 flex min-h-0 flex-1 gap-3">
            {/* 版本列表 */}
            <div className="w-60 shrink-0 overflow-y-auto" style={{ borderRight: "1px solid var(--vl-border)" }}>
              {loading && <div className="p-3 text-xs" style={{ color: "var(--vl-text-faint)" }}>加载中…</div>}
              {error && !loading && <div className="p-3 text-xs" style={{ color: "var(--vl-danger)" }}>{error}</div>}
              {revisions.map((r) => {
                const active = selected === r.version;
                return (
                  <button
                    key={r.version}
                    type="button"
                    className="block w-full border-b px-3 py-2 text-left transition-colors hover:bg-[var(--vl-panel-active)]"
                    style={{
                      borderColor: "var(--vl-border)",
                      background: active ? "var(--vl-accent-soft)" : "transparent",
                    }}
                    onClick={() => setSelected(r.version)}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      v{r.version}
                      {r.version === currentVersion ? (
                        <span className="rounded-full px-1.5 py-px text-[10px] font-normal" style={{ background: "var(--vl-panel-active)", color: "var(--vl-text-muted)" }}>
                          当前
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: "var(--vl-text-faint)" }}>
                      {r.displayName} · {new Date(r.createdAt).toLocaleString()}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 差异 / 源码 */}
            <div className="min-w-0 flex-1 overflow-y-auto rounded-md p-3" style={{ background: "var(--vl-panel)" }}>
              {content == null ? (
                <div className="text-xs" style={{ color: "var(--vl-text-faint)" }}>
                  {selected == null ? "选择左侧版本查看差异" : "加载中…"}
                </div>
              ) : view === "diff" ? (
                <DiffRows rows={diffRows ?? []} />
              ) : (
                <pre
                  className="whitespace-pre-wrap break-words text-xs leading-relaxed"
                  style={{ fontFamily: "var(--vl-font-mono)", margin: 0 }}
                >
                  {content}
                </pre>
              )}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-end gap-2 border-t pt-3" style={{ borderColor: "var(--vl-border)" }}>
            <span className="mr-auto text-[11px]" style={{ color: "var(--vl-text-faint)" }}>
              {selected == null
                ? "回滚会以所选版本内容创建新版本,历史保留(回滚可再回滚)"
                : selected === currentVersion
                  ? "所选版本即当前版本"
                  : view === "diff"
                    ? `回滚将应用 ${changeCount} 处差异`
                    : "回滚会以所选版本内容创建新版本,历史保留"}
            </span>
            <button
              type="button"
              className="vl-btn vl-btn-primary flex items-center gap-1.5 text-xs"
              disabled={selected == null || selected === currentVersion || rolling}
              onClick={() => void doRollback()}
            >
              <RotateCcw size={12} />
              {rolling ? "回滚中…" : `回滚到 v${selected ?? "-"}`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
