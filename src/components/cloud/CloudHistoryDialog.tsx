/**
 * 云端版本历史对话框:左侧版本列表(作者/时间/当前标记),右侧该版 Markdown 源码预览;
 * 选中后可回滚(回滚 = 以历史版新建版本,历史链不断,可再回滚)。
 * 回滚完成后本地立即采纳(编辑器+磁盘),其他端经广播对齐。
 */
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { History, RotateCcw, X } from "lucide-react";
import { useCloudStore } from "../../state/cloudStore";
import { rollbackCloudVersion } from "../../platform/cloudSyncBridge";

type Rev = { version: number; userId: number; displayName: string; createdAt: string };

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
  const [loading, setLoading] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    const svc = useCloudStore.getState().svc;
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

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="vl-dialog-overlay" />
        <Dialog.Content
          className="vl-dialog"
          style={{ width: 820, maxWidth: "94vw", height: 560, maxHeight: "90vh", display: "flex", flexDirection: "column" }}
          aria-describedby={undefined}
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-1.5 text-sm font-semibold">
              <History size={14} /> 云端版本历史 · 当前 v{currentVersion}
            </Dialog.Title>
            <Dialog.Close className="vl-dialog-close">
              <X size={14} />
            </Dialog.Close>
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

            {/* 源码预览 */}
            <div className="min-w-0 flex-1 overflow-y-auto rounded-md p-3" style={{ background: "var(--vl-panel)" }}>
              {content == null ? (
                <div className="text-xs" style={{ color: "var(--vl-text-faint)" }}>
                  {selected == null ? "选择左侧版本查看内容" : "加载中…"}
                </div>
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
              回滚会以所选版本内容创建新版本,历史保留(回滚可再回滚)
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
