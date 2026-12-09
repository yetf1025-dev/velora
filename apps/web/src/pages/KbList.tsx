/**
 * 知识库列表:`/kb`。
 * 我参与的 + 可发现(非成员只看到简介,可申请访问);卡片进入概览。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type KbSummary } from "../lib/api";
import { KbAvatars, KbIcon, RoleBadge } from "../components/kb/KbBits";
import { NewKbDialog } from "../components/kb/NewKbDialog";
import { relTime } from "../lib/relTime";
import { toast } from "../components/Toast";

type Tab = "all" | "joined" | "owned" | "discoverable";

export function KbListPage({ navigate, query = "" }: { navigate: (to: string) => void; query?: string }): React.ReactNode {
  const [kbs, setKbs] = useState<KbSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [applied, setApplied] = useState<Set<number>>(() => new Set());
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback((): void => {
    api.listKbs()
      .then((r) => {
        setKbs(r.kbs);
        setLoadErr(null);
      })
      .catch((e) => setLoadErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const onChange = (): void => load();
    const onNew = (): void => setCreateOpen(true);
    window.addEventListener("velora:kb-changed", onChange);
    window.addEventListener("velora:new-kb", onNew);
    return () => {
      window.removeEventListener("velora:kb-changed", onChange);
      window.removeEventListener("velora:new-kb", onNew);
    };
  }, [load]);

  const counts = useMemo(() => ({
    all: kbs.length,
    joined: kbs.filter((k) => k.role != null).length,
    owned: kbs.filter((k) => k.role === "owner").length,
    discoverable: kbs.filter((k) => k.role == null).length,
  }), [kbs]);

  const list = useMemo(() => {
    const kw = (q || query).trim().toLowerCase();
    return kbs.filter((k) => {
      if (tab === "joined" && k.role == null) return false;
      if (tab === "owned" && k.role !== "owner") return false;
      if (tab === "discoverable" && k.role != null) return false;
      if (kw && !k.name.toLowerCase().includes(kw) && !k.description.toLowerCase().includes(kw)) return false;
      return true;
    });
  }, [kbs, tab, q, query]);

  const apply = (kb: KbSummary): void => {
    if (busyId != null || applied.has(kb.id)) return;
    setBusyId(kb.id);
    api.requestKbAccess(kb.id)
      .then((r) => {
        setApplied((prev) => new Set(prev).add(kb.id));
        toast(
          "success",
          r.already ? "你已经在这个知识库里" : "申请已发送",
          { detail: r.delivered ? "管理员会在飞书收到通知" : "管理员未绑定飞书,建议线下联系" },
        );
      })
      .catch((e) => toast("error", "申请失败", { detail: e instanceof Error ? e.message : String(e) }))
      .finally(() => setBusyId(null));
  };

  return (
    <div className="w-page w-kb-page">
      <div className="w-kb-head">
        <div>
          <h1>知识库</h1>
          <p className="w-kb-sub">把团队的文档、规范与决策收在一起,按需授权给成员。</p>
        </div>
        <button className="w-btn primary" onClick={() => setCreateOpen(true)}>＋ 新建知识库</button>
      </div>

      <div className="w-kb-toolbar">
        <div className="w-tabs">
          <button className={tab === "all" ? "active" : ""} onClick={() => setTab("all")}>全部 {counts.all}</button>
          <button className={tab === "joined" ? "active" : ""} onClick={() => setTab("joined")}>我参与的 {counts.joined}</button>
          <button className={tab === "owned" ? "active" : ""} onClick={() => setTab("owned")}>我创建的 {counts.owned}</button>
          <button className={tab === "discoverable" ? "active" : ""} onClick={() => setTab("discoverable")}>可发现 {counts.discoverable}</button>
        </div>
        <div className="grow" />
        <div className="w-kb-filter">
          <span style={{ fontSize: 13 }}>⌕</span>
          <input
            placeholder="筛选知识库…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQ("")}
          />
        </div>
      </div>

      {loadErr ? <div className="w-kb-error">知识库列表加载失败:{loadErr} <button className="w-btn sm" onClick={load}>重试</button></div> : null}

      {loading ? (
        <div className="w-kb-grid">
          <div className="w-kb-card skeleton" />
          <div className="w-kb-card skeleton" />
          <div className="w-kb-card skeleton" />
        </div>
      ) : list.length === 0 ? (
        <div className="w-kb-empty">
          <span className="big">📚</span>
          {q.trim() || tab !== "all" ? (
            <span>没有匹配的知识库</span>
          ) : (
            <>
              <span style={{ fontSize: 15, color: "var(--text-2)", fontWeight: 600 }}>还没有知识库</span>
              <span>把团队的文档、规范与决策收在一起,再按角色授权给成员。</span>
              <button className="w-btn primary" style={{ marginTop: 6 }} onClick={() => setCreateOpen(true)}>＋ 创建第一个知识库</button>
            </>
          )}
        </div>
      ) : (
        <div className="w-kb-grid">
          {list.map((kb) => {
            const joined = kb.role != null;
            const isApplied = applied.has(kb.id);
            return (
              <article
                key={kb.id}
                className={`w-kb-card ${joined ? "" : "discoverable"}`}
                onClick={() => joined && navigate(`/kb/${kb.id}`)}
                role={joined ? "link" : undefined}
                tabIndex={joined ? 0 : undefined}
                onKeyDown={(e) => {
                  if (joined && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    navigate(`/kb/${kb.id}`);
                  }
                }}
              >
                <div className="w-kb-card-top">
                  <KbIcon icon={kb.icon} size={40} />
                  <span className="w-kb-card-name" title={kb.name}>{kb.name}</span>
                  <RoleBadge role={kb.role} />
                </div>
                <p className="w-kb-desc">{kb.description || "暂无简介"}</p>
                <div className="w-kb-meta">
                  <span>{kb.docCount} 篇文档</span>
                  <span className="w-kb-dot" />
                  <span>{kb.memberCount} 位成员</span>
                </div>
                <div className="w-kb-foot">
                  <KbAvatars names={kb.membersPreview} total={kb.memberCount} />
                  {joined ? (
                    <span className="w-kb-when">{kb.docCount > 0 ? "更新于 " : ""}{relTime(kb.updatedAt)}</span>
                  ) : (
                    <button
                      className="w-kb-apply"
                      disabled={isApplied || busyId === kb.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        apply(kb);
                      }}
                    >
                      {isApplied ? "已申请" : busyId === kb.id ? "申请中…" : "申请访问"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {createOpen ? (
        <NewKbDialog
          onClose={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false);
            window.dispatchEvent(new Event("velora:kb-changed"));
            navigate(`/kb/${id}`);
          }}
        />
      ) : null}
    </div>
  );
}
