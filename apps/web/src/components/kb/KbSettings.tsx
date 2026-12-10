/**
 * 知识库设置:基本信息 / 成员与权限 / 高级(删库)。
 * 仅 manager 及以上能打开;owner 行不可改、不可移除。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type KbDetail, type KbMember } from "../../lib/api";
import { KB_ICONS, KbIcon, avatarColor, initials, roleLabel } from "./KbBits";
import { KbAccessRequests } from "./KbAccessRequests";
import { toast } from "../Toast";

type Tab = "info" | "members" | "advanced";

export function KbSettings({
  kbId,
  initialTab = "info",
  onClose,
  onChanged,
  onDeleted,
}: {
  kbId: number;
  initialTab?: Tab;
  onClose: () => void;
  onChanged?: () => void;
  onDeleted: () => void;
}): React.ReactNode {
  const [kb, setKb] = useState<KbDetail | null>(null);
  const [members, setMembers] = useState<KbMember[]>([]);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [icon, setIcon] = useState(KB_ICONS[0]);
  const [visibility, setVisibility] = useState<"private" | "discoverable">("private");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: number; displayName: string; feishuBound: boolean }[]>([]);
  const [inviteRole, setInviteRole] = useState("editor");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback((): void => {
    api.getKb(kbId)
      .then((d) => {
        setKb(d);
        setName(d.name);
        setDesc(d.description);
        setIcon(d.icon);
        setVisibility(d.visibility);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
    api.listKbMembers(kbId)
      .then((r) => setMembers(r.members))
      .catch(() => {});
  }, [kbId]);

  useEffect(() => {
    load();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [load, onClose]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const kw = q.trim();
    if (!kw) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(() => {
      api.searchUsers(kw).then((r) => setResults(r.users)).catch(() => setResults([]));
    }, 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q]);

  const actor = kb?.role ?? null;
  const canManage = actor === "owner" || actor === "manager";
  const isOwner = actor === "owner";

  const canTouch = (target: string): boolean => {
    if (target === "owner") return false;
    if (isOwner) return true;
    return actor === "manager" && (target === "editor" || target === "reader");
  };

  const saveInfo = (): void => {
    if (!name.trim() || busy) return;
    setBusy(true);
    api.updateKb(kbId, { name: name.trim(), description: desc.trim(), icon, visibility })
      .then(() => {
        toast("success", "知识库信息已更新");
        load();
        onChanged?.();
        window.dispatchEvent(new Event("velora:kb-changed"));
        setBusy(false);
      })
      .catch((e) => {
        toast("error", "保存失败", { detail: e instanceof Error ? e.message : String(e) });
        setBusy(false);
      });
  };

  const addMember = (u: { id: number; displayName: string }): void => {
    api.addKbMember(kbId, u.id, inviteRole)
      .then(() => {
        setQ("");
        setResults([]);
        load();
        onChanged?.();
        toast("success", `已邀请 ${u.displayName}`);
      })
      .catch((e) => toast("error", "邀请失败", { detail: e instanceof Error ? e.message : String(e) }));
  };

  const changeRole = (m: KbMember, role: string): void => {
    api.updateKbMember(kbId, m.userId, role)
      .then(() => {
        load();
        toast("success", `${m.displayName} → ${roleLabel(role)}`);
      })
      .catch((e) => {
        toast("error", "修改角色失败", { detail: e instanceof Error ? e.message : String(e) });
        load();
      });
  };

  const remove = (m: KbMember): void => {
    if (!window.confirm(`把 ${m.displayName} 移出知识库?对方将立刻失去访问。`)) return;
    api.removeKbMember(kbId, m.userId)
      .then(() => {
        load();
        toast("success", `已移除 ${m.displayName}`);
      })
      .catch((e) => toast("error", "移除失败", { detail: e instanceof Error ? e.message : String(e) }));
  };

  const removeKb = (): void => {
    if (!window.confirm(`删除知识库「${kb?.name ?? ""}」?库内文档会一并删除(软删除),不可恢复。`)) return;
    api.deleteKb(kbId)
      .then(() => {
        window.dispatchEvent(new Event("velora:kb-changed"));
        onClose();
        onDeleted();
      })
      .catch((e) => toast("error", "删除失败", { detail: e instanceof Error ? e.message : String(e) }));
  };

  if (!kb) {
    return (
      <div className="w-kb-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className="w-kb-modal">
          <div className="w-kb-modal-body">{err ?? "加载中…"}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-kb-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-kb-modal wide" role="dialog" aria-modal="true" aria-label="知识库设置">
        <div className="w-kb-modal-head">
          <div>
            <h3>知识库设置</h3>
            <p className="desc">{kb.name} · {kb.docCount} 篇文档 · {kb.memberCount} 位成员</p>
          </div>
          <button className="w-kb-modal-close" title="关闭" onClick={onClose}>✕</button>
        </div>

        <div className="w-kb-tabs">
          <button className={tab === "info" ? "on" : ""} onClick={() => setTab("info")}>基本信息</button>
          <button className={tab === "members" ? "on" : ""} onClick={() => setTab("members")}>成员与权限</button>
          {isOwner ? <button className={tab === "advanced" ? "on" : ""} onClick={() => setTab("advanced")}>高级</button> : null}
        </div>

        <div className="w-kb-modal-body">
          {tab === "info" ? (
            <>
              <div className="w-kb-field">
                <label>图标</label>
                <div className="w-kb-iconrow">
                  {KB_ICONS.map((ic) => (
                    <button key={ic} type="button" className={`w-kb-iconopt ${icon === ic ? "on" : ""}`} onClick={() => setIcon(ic)}>{ic}</button>
                  ))}
                </div>
              </div>
              <div className="w-kb-field">
                <label htmlFor="kb-set-name">名称</label>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <KbIcon icon={icon} size={34} />
                  <input id="kb-set-name" className="w-input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} disabled={!canManage} />
                </div>
              </div>
              <div className="w-kb-field">
                <label htmlFor="kb-set-desc">简介</label>
                <textarea id="kb-set-desc" className="w-input" rows={2} value={desc} maxLength={512} onChange={(e) => setDesc(e.target.value)} disabled={!canManage} />
              </div>
              <div className="w-kb-field">
                <label>可见性</label>
                <div className="w-kb-seg">
                  <button type="button" className={`w-kb-seg-opt ${visibility === "private" ? "on" : ""}`} onClick={() => canManage && setVisibility("private")}>
                    <div className="t"><span className={`w-kb-radio ${visibility === "private" ? "on" : ""}`} />仅受邀成员</div>
                    <div className="d">只有被邀请的人能看到和进入。</div>
                  </button>
                  <button type="button" className={`w-kb-seg-opt ${visibility === "discoverable" ? "on" : ""}`} onClick={() => canManage && setVisibility("discoverable")}>
                    <div className="t"><span className={`w-kb-radio ${visibility === "discoverable" ? "on" : ""}`} />全公司可发现</div>
                    <div className="d">所有人能在列表看到简介,申请通过后才能阅读。</div>
                  </button>
                </div>
              </div>
            </>
          ) : null}

          {tab === "members" ? (
            <>
              {canManage ? (
                <KbAccessRequests kbId={kbId} isOwner={isOwner} onChanged={load} />
              ) : null}
              {canManage ? (
                <div style={{ padding: 12, margin: "2px 0 8px", background: "#f8faff", border: "1px solid var(--border)", borderRadius: 10 }}>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--text-2)", marginBottom: 6 }}>邀请成员</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      className="w-input"
                      style={{ flex: 1 }}
                      placeholder="搜索姓名或邮箱…"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                    />
                    <select className="w-select" style={{ width: 96 }} value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                      {isOwner ? <option value="manager">可管理</option> : null}
                      <option value="editor">可编辑</option>
                      <option value="reader">可阅读</option>
                    </select>
                  </div>
                  {q.trim() && results.length > 0 ? (
                    <div className="w-kb-suggest">
                      {results.map((u) => {
                        const already = members.some((m) => m.userId === u.id);
                        return (
                          <button key={u.id} type="button" className="opt" disabled={already} onClick={() => addMember(u)}>
                            <span className="w-kb-av" style={{ width: 22, height: 22, border: "none", margin: 0, background: avatarColor(u.displayName) }}>{initials(u.displayName)}</span>
                            {u.displayName}
                            <span className="e">{already ? "已加入" : "邀请"}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  <p className="w-kb-hint">邀请后立即生效;对方绑定了飞书的话会收到通知。</p>
                </div>
              ) : null}

              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", margin: "12px 0 0" }}>
                <h3 style={{ margin: 0, fontSize: 12, color: "var(--text-3)", letterSpacing: ".03em" }}>成员 · {members.length}</h3>
              </div>
              <div className="w-kb-members">
                {members.map((m) => {
                  const editable = canTouch(m.role);
                  return (
                    <div className="w-kb-mrow" key={m.userId}>
                      <span className="w-kb-av" style={{ background: avatarColor(m.displayName) }}>{initials(m.displayName)}</span>
                      <div className="who">
                        <div className="n">{m.displayName}{m.role === "owner" ? <span className="w-badge owner" style={{ fontSize: 10 }}>所有者</span> : null}</div>
                        <div className="e">{m.email}</div>
                      </div>
                      {m.role === "owner" ? (
                        <span className="owner-tag">唯一所有者</span>
                      ) : (
                        <>
                          <select
                            className="w-select"
                            value={m.role}
                            disabled={!editable}
                            onChange={(e) => changeRole(m, e.target.value)}
                          >
                            {isOwner ? <option value="manager">可管理</option> : null}
                            <option value="editor">可编辑</option>
                            <option value="reader">可阅读</option>
                          </select>
                          {editable ? (
                            <button className="rm" title="移出知识库" onClick={() => remove(m)}>⋯</button>
                          ) : <span style={{ width: 26 }} />}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="w-kb-notice">
                <span>ⓘ</span>
                <span>成员可访问知识库下的全部目录与文档;目录 / 单篇文档的独立权限不在本期范围,一律继承知识库角色。</span>
              </div>
            </>
          ) : null}

          {tab === "advanced" ? (
            <>
              <div className="w-kb-danger-row">
                <div className="grow">
                  <div className="n">删除知识库</div>
                  <div className="d">库内文档会一并删除(软删除),成员立即失去访问。此操作不可撤销。</div>
                </div>
                <button className="w-btn w-kb-danger" onClick={removeKb}>删除知识库</button>
              </div>
            </>
          ) : null}
        </div>

        <div className="w-kb-modal-foot">
          <span className="note">对方绑定飞书时,变更会通过飞书通知</span>
          <span className="grow" />
          <button className="w-btn" onClick={onClose}>关闭</button>
          {tab === "info" && canManage ? (
            <button className="w-btn primary" disabled={busy || !name.trim()} onClick={saveInfo}>{busy ? "保存中…" : "保存"}</button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
