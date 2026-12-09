/**
 * 新建知识库:名称 / 简介 / 图标 / 可见性 / 可选邀请成员。
 * 创建成功即进入该库;邀请失败不回滚知识库(成员可后补)。
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { KB_ICONS, KbIcon, avatarColor, initials } from "./KbBits";

type Pick = { userId: number; displayName: string; role: string };

export function NewKbDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: number) => void;
}): React.ReactNode {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [icon, setIcon] = useState(KB_ICONS[0]);
  const [visibility, setVisibility] = useState<"private" | "discoverable">("private");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: number; displayName: string }[]>([]);
  const [role, setRole] = useState("editor");
  const [picked, setPicked] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const kw = q.trim();
    if (!kw) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(() => {
      api.searchUsers(kw)
        .then((r) => setResults(r.users.map((u) => ({ id: u.id, displayName: u.displayName }))))
        .catch(() => setResults([]));
    }, 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q]);

  const add = (u: { id: number; displayName: string }): void => {
    if (picked.some((p) => p.userId === u.id)) return;
    setPicked((list) => [...list, { userId: u.id, displayName: u.displayName, role }]);
    setQ("");
    setResults([]);
  };

  const submit = (): void => {
    if (busy) return;
    const n = name.trim();
    if (!n) {
      setErr("请填写知识库名称");
      return;
    }
    setBusy(true);
    setErr(null);
    api.createKb({
      name: n,
      description: desc.trim(),
      icon,
      visibility,
      members: picked.map((p) => ({ userId: p.userId, role: p.role })),
    })
      .then((r) => onCreated(r.id))
      .catch((e) => {
        setErr(e instanceof Error ? e.message : String(e));
        setBusy(false);
      });
  };

  return (
    <div className="w-kb-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-kb-modal" role="dialog" aria-modal="true" aria-label="新建知识库">
        <div className="w-kb-modal-head">
          <div>
            <h3>新建知识库</h3>
            <p className="desc">创建后你是所有者,可以继续邀请成员一起维护。</p>
          </div>
          <button className="w-kb-modal-close" title="关闭" onClick={onClose}>✕</button>
        </div>
        <div className="w-kb-modal-body">
          <div className="w-kb-field">
            <label>图标</label>
            <div className="w-kb-iconrow">
              {KB_ICONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  className={`w-kb-iconopt ${icon === ic ? "on" : ""}`}
                  title={ic}
                  onClick={() => setIcon(ic)}
                >
                  {ic}
                </button>
              ))}
            </div>
          </div>

          <div className="w-kb-field">
            <label htmlFor="kb-name">名称</label>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <KbIcon icon={icon} size={34} />
              <input
                id="kb-name"
                className="w-input"
                placeholder="例如:前端工程手册"
                maxLength={64}
                value={name}
                autoFocus
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
                }}
              />
            </div>
          </div>

          <div className="w-kb-field">
            <label htmlFor="kb-desc">简介</label>
            <textarea
              id="kb-desc"
              className="w-input"
              rows={2}
              maxLength={512}
              placeholder="一句话说明这个知识库收什么,成员在列表页就能看懂"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </div>

          <div className="w-kb-field">
            <label>可见性</label>
            <div className="w-kb-seg">
              <button
                type="button"
                className={`w-kb-seg-opt ${visibility === "private" ? "on" : ""}`}
                onClick={() => setVisibility("private")}
              >
                <div className="t"><span className={`w-kb-radio ${visibility === "private" ? "on" : ""}`} />仅受邀成员</div>
                <div className="d">只有被邀请的人能看到和进入;适合内部草稿与敏感资料。</div>
              </button>
              <button
                type="button"
                className={`w-kb-seg-opt ${visibility === "discoverable" ? "on" : ""}`}
                onClick={() => setVisibility("discoverable")}
              >
                <div className="t"><span className={`w-kb-radio ${visibility === "discoverable" ? "on" : ""}`} />全公司可发现</div>
                <div className="d">所有人能在列表看到简介,申请通过后才能阅读。</div>
              </button>
            </div>
          </div>

          <div className="w-kb-field" style={{ marginBottom: 4 }}>
            <label>邀请成员(可选)</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="w-input"
                style={{ flex: 1 }}
                placeholder="输入姓名或邮箱…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <select className="w-select" style={{ width: 96 }} value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="manager">可管理</option>
                <option value="editor">可编辑</option>
                <option value="reader">可阅读</option>
              </select>
            </div>
            {q.trim() && results.length > 0 ? (
              <div className="w-kb-suggest">
                {results.map((u) => {
                  const added = picked.some((p) => p.userId === u.id);
                  return (
                    <button key={u.id} type="button" className="opt" disabled={added} onClick={() => add(u)}>
                      <span className="w-kb-av" style={{ width: 22, height: 22, border: "none", margin: 0, background: avatarColor(u.displayName) }}>
                        {initials(u.displayName)}
                      </span>
                      {u.displayName}
                      <span className="e">{added ? "已添加" : "添加"}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            {picked.length > 0 ? (
              <div className="w-kb-chips">
                {picked.map((p) => (
                  <span className="w-kb-chip" key={p.userId}>
                    <span className="w-kb-av" style={{ background: avatarColor(p.displayName) }}>{initials(p.displayName)}</span>
                    {p.displayName}
                    <button
                      type="button"
                      className="x"
                      title="移除"
                      onClick={() => setPicked((list) => list.filter((x) => x.userId !== p.userId))}
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {err ? <div className="w-kb-error">{err}</div> : null}
        </div>
        <div className="w-kb-modal-foot">
          <span className="grow" />
          <button className="w-btn" onClick={onClose}>取消</button>
          <button className="w-btn primary" disabled={busy || !name.trim()} onClick={submit}>
            {busy ? "创建中…" : "创建知识库"}
          </button>
        </div>
      </div>
    </div>
  );
}
