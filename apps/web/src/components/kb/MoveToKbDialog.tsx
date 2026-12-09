/**
 * 把个人文档移入知识库:选择目标库 + 目录,并明确告知权限变化。
 * 归属转移后原单篇协作者失效(不在库成员里的会失去访问)。
 */
import { useEffect, useMemo, useState } from "react";
import { api, type KbFolder, type KbSummary } from "../../lib/api";
import { KbIcon } from "./KbBits";
import { toast } from "../Toast";

export function MoveToKbDialog({
  doc,
  onClose,
  onMoved,
}: {
  doc: { id: number; title: string };
  onClose: () => void;
  onMoved: () => void;
}): React.ReactNode {
  const [kbs, setKbs] = useState<KbSummary[]>([]);
  const [kbId, setKbId] = useState<number | null>(null);
  const [folders, setFolders] = useState<KbFolder[]>([]);
  const [folderId, setFolderId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.listKbs()
      .then((r) => {
        const editable = r.kbs.filter((k) => k.role != null && k.role !== "reader");
        setKbs(editable);
        setKbId(editable[0]?.id ?? null);
      })
      .catch(() => setKbs([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (kbId == null) {
      setFolders([]);
      return;
    }
    setFolderId(null);
    api.listKbFolders(kbId).then((r) => setFolders(r.folders)).catch(() => setFolders([]));
  }, [kbId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const current = useMemo(() => kbs.find((k) => k.id === kbId) ?? null, [kbs, kbId]);

  const submit = (): void => {
    if (kbId == null || busy) return;
    setBusy(true);
    api.moveDocToKb(doc.id, kbId, folderId)
      .then(() => {
        toast("success", "已移入知识库", { detail: "文档权限已改由知识库成员决定" });
        window.dispatchEvent(new Event("velora:docs-changed"));
        onMoved();
      })
      .catch((e) => {
        toast("error", "移动失败", { detail: e instanceof Error ? e.message : String(e) });
        setBusy(false);
      });
  };

  return (
    <div className="w-kb-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-kb-modal" role="dialog" aria-modal="true" aria-label="移入知识库">
        <div className="w-kb-modal-head">
          <div>
            <h3>移入知识库</h3>
            <p className="desc">「{doc.title}」将离开「我的文档」,访问权限改由知识库成员决定。</p>
          </div>
          <button className="w-kb-modal-close" title="关闭" onClick={onClose}>✕</button>
        </div>
        <div className="w-kb-modal-body">
          {loading ? (
            <div className="w-kb-hint">加载中…</div>
          ) : kbs.length === 0 ? (
            <div className="w-kb-empty" style={{ padding: "30px 10px" }}>
              <span>你还没有可编辑的知识库。</span>
              <span className="w-kb-hint">先创建一个知识库,或让管理员给你编辑权限。</span>
            </div>
          ) : (
            <>
              <div className="w-kb-field">
                <label htmlFor="mv-kb">目标知识库</label>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {current ? <KbIcon icon={current.icon} size={30} /> : null}
                  <select
                    id="mv-kb"
                    className="w-select"
                    value={kbId ?? ""}
                    onChange={(e) => setKbId(Number(e.target.value))}
                  >
                    {kbs.map((k) => (
                      <option key={k.id} value={k.id}>{k.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="w-kb-field">
                <label htmlFor="mv-folder">目录</label>
                <select
                  id="mv-folder"
                  className="w-select"
                  value={folderId ?? ""}
                  onChange={(e) => setFolderId(e.target.value === "" ? null : Number(e.target.value))}
                >
                  <option value="">库根目录</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </select>
                <p className="w-kb-hint">目录可稍后在知识库里拖拽调整。</p>
              </div>
              <div className="w-kb-notice">
                <span>⚠</span>
                <span>
                  移动后:文档从「我的文档」消失;原有单篇协作者记录清除,不在该知识库成员里的人将立刻失去访问;
                  链接保持不变,但只有库成员能打开。
                </span>
              </div>
            </>
          )}
        </div>
        <div className="w-kb-modal-foot">
          <span className="note">移动可逆:manager 可在知识库内把文档移出</span>
          <span className="grow" />
          <button className="w-btn" onClick={onClose}>取消</button>
          <button className="w-btn primary" disabled={kbId == null || busy} onClick={submit}>{busy ? "移动中…" : "移动"}</button>
        </div>
      </div>
    </div>
  );
}
