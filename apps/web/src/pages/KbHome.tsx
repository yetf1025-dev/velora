/**
 * 知识库概览:`/kb/:id`。
 * Hero + 目录入口 + 最近更新 + 成员/信息侧栏;没权限时只给「申请访问」。
 * owner/manager 在成员卡片上方看到「待处理的加入申请」。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type KbDetail, type KbDoc, type KbFolder, type KbMember } from "../lib/api";
import { KbAvatars, KbIcon, RoleBadge, avatarColor, initials, roleLabel } from "../components/kb/KbBits";
import { KbAccessRequests } from "../components/kb/KbAccessRequests";
import { applyNotice } from "../lib/kbAccess";
import { relTime } from "../lib/relTime";
import { FileIcon, FolderIcon, MindmapIcon } from "../components/icons";
import { toast } from "../components/Toast";

export function KbHomePage({ kbId, navigate }: { kbId: number; navigate: (to: string) => void }): React.ReactNode {
  const [kb, setKb] = useState<KbDetail | null>(null);
  const [folders, setFolders] = useState<KbFolder[]>([]);
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [members, setMembers] = useState<KbMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);

  const load = useCallback((): void => {
    setLoading(true);
    api.getKb(kbId)
      .then((detail) => {
        setKb(detail);
        setErr(null);
        setApplied(detail.applied);
        if (detail.role == null) return;
        void Promise.all([
          api.listKbFolders(kbId),
          api.listKbDocs(kbId),
          api.listKbMembers(kbId),
        ]).then(([f, d, m]) => {
          setFolders(f.folders);
          setDocs(d.docs);
          setMembers(m.members);
        }).catch(() => {});
      })
      .catch((e) => setErr({ code: (e as { status?: number }).status ?? 500, message: e instanceof Error ? e.message : String(e) }))
      .finally(() => setLoading(false));
  }, [kbId]);

  useEffect(() => {
    load();
    const onChange = (): void => load();
    window.addEventListener("velora:docs-changed", onChange);
    window.addEventListener("velora:kb-changed", onChange);
    return () => {
      window.removeEventListener("velora:docs-changed", onChange);
      window.removeEventListener("velora:kb-changed", onChange);
    };
  }, [load]);

  const rootFolders = useMemo(
    () => folders.filter((f) => f.parentId == null).sort((a, b) => a.name.localeCompare(b.name, "zh")),
    [folders],
  );
  const folderName = useCallback(
    (id: number | null): string => {
      if (id == null) return "库根目录";
      const f = folders.find((x) => x.id === id);
      if (!f) return "库根目录";
      return f.parentId == null ? f.name : `${folders.find((x) => x.id === f.parentId)?.name ?? ""} / ${f.name}`;
    },
    [folders],
  );
  const recent = docs.slice(0, 6);

  const openSettings = (): void => {
    window.dispatchEvent(new CustomEvent("velora:kb-settings-open", { detail: { kbId } }));
  };

  const newDoc = (): void => {
    if (busy) return;
    setBusy(true);
    api.createDoc("# 未命名文档\n\n", "未命名文档", null, kbId, null)
      .then((r) => {
        window.dispatchEvent(new Event("velora:docs-changed"));
        navigate(`/doc/${r.id}`);
      })
      .catch((e) => toast("error", "新建文档失败", { detail: e instanceof Error ? e.message : String(e) }))
      .finally(() => setBusy(false));
  };

  const apply = (): void => {
    api.requestKbAccess(kbId)
      .then((r) => {
        setApplied(!r.already);
        const notice = applyNotice(r);
        toast("success", notice.title, notice.detail ? { detail: notice.detail } : {});
        // 以服务端为准刷新"已申请"(刷新页面后也还在)
        load();
      })
      .catch((e) => toast("error", "申请失败", { detail: e instanceof Error ? e.message : String(e) }));
  };

  const focusFolder = (folderId: number): void => {
    window.dispatchEvent(new CustomEvent("velora:kb-focus-folder", { detail: { kbId, folderId } }));
  };

  if (loading && !kb) return <div className="w-scroll"><div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div></div>;
  if (err && !kb) {
    return (
      <div className="w-scroll">
        <div className="w-kb-restricted">
          <span className="big">🔒</span>
          <h2>无法打开这个知识库</h2>
          <div>{err.message}</div>
          <button className="w-btn" onClick={() => navigate("/kb")}>返回知识库列表</button>
        </div>
      </div>
    );
  }
  if (!kb) return null;

  if (kb.role == null) {
    return (
      <div className="w-scroll">
        <div className="w-kb-restricted">
          <KbIcon icon={kb.icon} size={58} />
          <h2>{kb.name}</h2>
          <div style={{ color: "var(--text-3)", fontSize: 12.5 }}>{kb.ownerName} · {kb.memberCount} 位成员 · {kb.docCount} 篇文档</div>
          <p style={{ maxWidth: 420, lineHeight: 1.7 }}>{kb.description || "这个知识库还没有简介。"}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="w-btn" onClick={() => navigate("/kb")}>返回知识库列表</button>
            <button className="w-btn primary" disabled={applied} onClick={apply}>{applied ? "已申请,等待管理员处理" : "申请访问"}</button>
          </div>
          {applied ? (
            <div style={{ fontSize: 12.5, color: "var(--text-3)" }}>
              管理员{kb.ownerName ? ` ${kb.ownerName}` : ""}会在知识库里看到这条申请并处理
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const canEdit = kb.role !== "reader";
  return (
    <div className="w-scroll">
      <div className="w-page w-kb-page">
        <div className="w-kb-crumbs">
          <a onClick={() => navigate("/kb")}>知识库</a>
          <span>/</span>
          <span style={{ color: "var(--text-2)" }}>{kb.name}</span>
        </div>

        <div className="w-kb-hero">
          <KbIcon icon={kb.icon} size={58} />
          <div className="w-kb-hero-main">
            <div className="w-kb-hero-title">{kb.name} <RoleBadge role={kb.role} /></div>
            <p className="w-kb-hero-desc">{kb.description || "暂无简介 —— 管理员可以在「知识库设置」里补一句,成员一眼就知道这里收什么。"}</p>
            <div className="w-kb-hero-meta">
              <KbAvatars names={members.slice(0, 4).map((m) => m.displayName)} total={kb.memberCount} />
              <span>{kb.memberCount} 位成员</span>
              <span className="w-kb-dot" />
              <span>{kb.docCount} 篇文档</span>
              <span className="w-kb-dot" />
              <span>最近更新 {relTime(kb.updatedAt)}</span>
            </div>
          </div>
          <div className="w-kb-hero-acts">
            {kb.canManage ? (
              <button className="w-btn" onClick={openSettings}>邀请成员</button>
            ) : null}
            {canEdit ? (
              <button className="w-btn primary" disabled={busy} onClick={newDoc}>＋ 新建文档</button>
            ) : null}
          </div>
        </div>

        <div className="w-kb-split">
          <div>
            <div className="w-kb-section" style={{ marginTop: 16 }}>
              <div className="w-kb-section-head">
                <h2>目录</h2>
                {kb.canManage ? <a onClick={openSettings}>管理目录</a> : null}
              </div>
              {rootFolders.length === 0 ? (
                <div className="w-kb-empty" style={{ padding: "26px 12px", fontSize: 12.5 }}>
                  还没有目录 —— 用左侧「＋ 目录」建立第一个目录,或在库根直接写文档。
                </div>
              ) : (
                <div className="w-kb-dir-grid">
                  {rootFolders.map((f) => {
                    const count = docs.filter((d) => {
                      if (d.kbFolderId === f.id) return true;
                      let cur = folders.find((x) => x.id === d.kbFolderId);
                      while (cur?.parentId != null) {
                        if (cur.parentId === f.id) return true;
                        cur = folders.find((x) => x.id === cur!.parentId);
                      }
                      return false;
                    }).length;
                    return (
                      <button key={f.id} type="button" className="w-kb-dir" onClick={() => focusFolder(f.id)} title={`在侧栏定位「${f.name}」`}>
                        <FolderIcon />
                        <span className="n">{f.name}</span>
                        <span className="c">{count}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="w-kb-section">
              <div className="w-kb-section-head">
                <h2>最近更新</h2>
                <a onClick={() => focusFolder(-1)}>在侧栏查看</a>
              </div>
              {recent.length === 0 ? (
                <div className="w-kb-empty" style={{ padding: "26px 12px", fontSize: 12.5 }}>
                  这个知识库还没有文档{canEdit ? ",点右上角「＋ 新建文档」开始写。" : "。"}
                </div>
              ) : (
                <div className="w-kb-doclist">
                  {recent.map((d) => (
                    <button key={d.id} type="button" className="w-kb-docline" onClick={() => navigate(`/doc/${d.id}`)}>
                      <span className="fico">{d.kind === "mindmap" ? <MindmapIcon /> : <FileIcon />}</span>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <span className="t" style={{ display: "block" }}>{d.title}</span>
                        <span className="c">{folderName(d.kbFolderId)}</span>
                      </span>
                      <span className="time">{relTime(d.updatedAt)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="w-kb-aside" style={{ marginTop: 16 }}>
              {kb.canManage ? (
                <KbAccessRequests kbId={kbId} isOwner={kb.role === "owner"} compact onOpen={openSettings} />
              ) : null}
              <h3>成员 · {kb.memberCount}</h3>
              {members.slice(0, 4).map((m) => (
                <div className="w-kb-member" key={m.userId}>
                  <span className="w-kb-av" style={{ background: avatarColor(m.displayName) }}>{initials(m.displayName)}</span>
                  <span className="who">{m.displayName}</span>
                  <span className={`w-badge ${m.role}`}>{roleLabel(m.role)}</span>
                </div>
              ))}
              {members.length === 0 ? <div className="w-kb-hint">成员加载中…</div> : null}
              <div style={{ marginTop: 8 }}>
                <a style={{ fontSize: 12, cursor: "pointer" }} onClick={openSettings}>查看全部成员 →</a>
              </div>
            </div>

            <div className="w-kb-aside" style={{ marginTop: 12 }}>
              <h3>关于</h3>
              <div className="w-kb-info-row"><span className="k">创建者</span><span>{kb.ownerName}</span></div>
              <div className="w-kb-info-row"><span className="k">可见性</span><span>{kb.visibility === "discoverable" ? "全公司可发现" : "仅受邀成员"}</span></div>
              <div className="w-kb-info-row"><span className="k">创建于</span><span>{new Date(kb.createdAt).toLocaleDateString("zh-CN")}</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
