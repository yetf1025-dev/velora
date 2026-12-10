/**
 * 知识库「待处理的加入申请」(owner/manager):逐条选角色 → 同意 / 拒绝。
 * 自己拉列表,没有待处理的申请时什么都不渲染。
 * 同一个库的申请可能在别处也列着(概览页 / 设置弹窗 / 列表页):处理成功后广播
 * `velora:kb-changed`,各处的计数、角标和这份列表都据此重拉。
 */
import { useCallback, useEffect, useState } from "react";
import { api, type KbAccessRequest } from "../../lib/api";
import { KbAvatars, avatarColor, initials } from "./KbBits";
import { relTime } from "../../lib/relTime";
import { toast } from "../Toast";

export function KbAccessRequests({
  kbId,
  kbName,
  isOwner,
  compact = false,
  onOpen,
  onChanged,
}: {
  kbId: number;
  /** 同一页面列出多个库的申请时用来区分(知识库列表页) */
  kbName?: string;
  /** manager 不能借"同意"授予可管理,这个选项只给 owner */
  isOwner: boolean;
  /** 窄容器(概览页侧栏卡片)用:只列头像和姓名 + 一个「处理」按钮,逐条操作去 onOpen 打开的面板里做 */
  compact?: boolean;
  onOpen?: () => void;
  /** 处理成功后的额外回调(设置弹窗用它刷新成员列表);跨组件同步走 velora:kb-changed */
  onChanged?: () => void;
}): React.ReactNode {
  const [items, setItems] = useState<KbAccessRequest[]>([]);
  /** 每条申请选定的角色,默认可阅读 */
  const [roles, setRoles] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback((): void => {
    // 没权限(403/404)时静默:调用方只在 owner/manager 时渲染,角色可能在打开期间被改
    api.listKbAccessRequests(kbId).then((r) => setItems(r.requests)).catch(() => {});
  }, [kbId]);

  useEffect(() => {
    load();
    // 别处处理了同一个库的申请 → 这份列表也要跟着变
    window.addEventListener("velora:kb-changed", load);
    return () => window.removeEventListener("velora:kb-changed", load);
  }, [load]);

  if (items.length === 0) return null;

  if (compact) {
    const names = items.slice(0, 2).map((r) => r.displayName).join("、") + (items.length > 2 ? ` 等 ${items.length} 人` : "");
    return (
      <div className="w-kb-reqs compact">
        <div className="w-kb-reqs-head">
          <span className="t">🙋 加入申请待处理</span>
          <span className="c">{items.length}</span>
        </div>
        <div className="w-kb-reqs-foot">
          <KbAvatars names={items.slice(0, 3).map((r) => r.displayName)} total={items.length} />
          <span className="names" title={names}>{names}</span>
          <button type="button" className="w-btn sm" onClick={onOpen}>处理</button>
        </div>
      </div>
    );
  }

  const settle = (req: KbAccessRequest, action: "approve" | "reject"): void => {
    if (busyId != null) return;
    setBusyId(req.id);
    const call =
      action === "approve"
        ? api.approveKbAccessRequest(kbId, req.id, roles[req.id] ?? "reader")
        : api.rejectKbAccessRequest(kbId, req.id);
    call
      .then(() => {
        setItems((prev) => prev.filter((r) => r.id !== req.id));
        toast("success", action === "approve" ? `已同意 ${req.displayName} 加入` : `已拒绝 ${req.displayName} 的申请`);
        // 角标、计数、同一库在别处的申请列表都监听这个事件重拉
        window.dispatchEvent(new Event("velora:kb-changed"));
        onChanged?.();
      })
      .catch((e) => {
        toast("error", action === "approve" ? "同意失败" : "拒绝失败", { detail: e instanceof Error ? e.message : String(e) });
        // 可能已被别的管理员处理:以服务端为准重拉
        load();
      })
      .finally(() => setBusyId(null));
  };

  return (
    <section className="w-kb-reqs" aria-label="待处理的加入申请">
      <div className="w-kb-reqs-head">
        <span className="t">🙋 待处理的加入申请{kbName ? ` · ${kbName}` : ""}</span>
        <span className="c">{items.length}</span>
      </div>
      {items.map((r) => (
        <div className="w-kb-req" key={r.id}>
          <span className="w-kb-av" style={{ background: avatarColor(r.displayName) }}>{initials(r.displayName)}</span>
          <div className="who">
            <div className="n">{r.displayName}</div>
            <div className="e">{relTime(r.createdAt)}申请{r.email ? ` · ${r.email}` : ""}</div>
          </div>
          <select
            className="w-select"
            aria-label={`授予 ${r.displayName} 的角色`}
            value={roles[r.id] ?? "reader"}
            disabled={busyId === r.id}
            onChange={(e) => setRoles((prev) => ({ ...prev, [r.id]: e.target.value }))}
          >
            <option value="reader">可阅读</option>
            <option value="editor">可编辑</option>
            {isOwner ? <option value="manager">可管理</option> : null}
          </select>
          <button type="button" className="w-btn sm primary" disabled={busyId != null} onClick={() => settle(r, "approve")}>同意</button>
          <button type="button" className="w-btn sm" disabled={busyId != null} onClick={() => settle(r, "reject")}>拒绝</button>
        </div>
      ))}
    </section>
  );
}
