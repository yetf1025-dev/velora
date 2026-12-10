/**
 * 分享面板:待处理的编辑权限申请 / 邀请(搜索+角色)/ 协作者列表 / 链接分享开关 / 导出(Task 29)。
 * manager 及以上可见。
 */
import { useCallback, useEffect, useState } from "react";
import { api, type DocAccessRequest } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { avatarColor, initials } from "./kb/KbBits";
import { relTime } from "../lib/relTime";

export function SharePanel({ docId, docTitle, role: myRole }: { docId: number; docTitle: string; role: string }): React.ReactNode {
  const [fetchedRole, setFetchedRole] = useState<string | null>(null);
  const [collaborators, setCollaborators] = useState<{ userId: number; role: string; displayName: string }[]>([]);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: number; displayName: string; feishuBound: boolean }[]>([]);
  const [inviteRole, setInviteRole] = useState("editor");
  const [linkShare, setLinkShare] = useState<"none" | "read">("none");
  const [msg, setMsg] = useState<string | null>(null);
  const [requests, setRequests] = useState<DocAccessRequest[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  const canManage = myRole === "owner" || myRole === "manager" || fetchedRole === "owner" || fetchedRole === "manager";
  const shareUrl = `${location.origin}/#/doc/${docId}/read`;

  useEffect(() => {
    api.getDoc(docId).then((d) => {
      setFetchedRole(d.role);
      setLinkShare(d.linkShare);
    }).catch(() => {});
    api.listCollaborators(docId).then((r) => setCollaborators(r.collaborators)).catch(() => {});
  }, [docId]);

  const loadRequests = useCallback((): void => {
    // 没权限(404)时静默:这一块只在 manager 及以上时渲染
    api.listDocAccessRequests(docId).then((r) => setRequests(r.requests)).catch(() => {});
  }, [docId]);

  // 待处理的编辑权限申请;有人新申请、或别处处理了同一篇文档的申请时跟着变
  useEffect(() => {
    if (!canManage) return;
    const onAccess = (e: Event): void => {
      if ((e as CustomEvent<{ docId?: number }>).detail?.docId === docId) loadRequests();
    };
    loadRequests();
    window.addEventListener("velora:doc-access-changed", onAccess);
    return () => window.removeEventListener("velora:doc-access-changed", onAccess);
  }, [canManage, docId, loadRequests]);

  const settle = (req: DocAccessRequest, action: "approve" | "reject"): void => {
    if (busyId != null) return;
    setBusyId(req.id);
    const call =
      action === "approve" ? api.approveDocAccessRequest(docId, req.id) : api.rejectDocAccessRequest(docId, req.id);
    call
      .then(() => {
        setRequests((prev) => prev.filter((r) => r.id !== req.id));
        setMsg(action === "approve" ? `已同意 ${req.displayName} 编辑` : `已拒绝 ${req.displayName} 的申请`);
        // 侧栏计数、分享按钮上的角标、申请人那边的页面都据此刷新
        window.dispatchEvent(new CustomEvent("velora:doc-access-changed", { detail: { docId } }));
        window.dispatchEvent(new Event("velora:docs-changed"));
        return api.listCollaborators(docId).then((r) => setCollaborators(r.collaborators));
      })
      .catch((e) => {
        setMsg(e instanceof Error ? e.message : String(e));
        // 可能已被别的管理员处理:以服务端为准重拉
        loadRequests();
      })
      .finally(() => setBusyId(null));
  };

  if (!canManage) {
    return (
      <p className="meta" style={{ fontSize: 12, color: "#888" }}>
        导出:<a href={api.exportUrl(docId)}>{docTitle}.md</a>
      </p>
    );
  }

  return (
    <section className="w-share">
      <h3>分享与协作</h3>

      {requests.length > 0 ? (
        // 样式复用知识库「待处理的加入申请」那一组(.w-kb-req*)
        <div className="w-kb-reqs">
          <div className="w-kb-reqs-head">
            <span className="t">🙋 申请编辑权限</span>
            <span className="c">{requests.length}</span>
          </div>
          {requests.map((r) => (
            <div className="w-kb-req" key={r.id}>
              <span className="w-kb-av" style={{ background: avatarColor(r.displayName) }}>{initials(r.displayName)}</span>
              <div className="who">
                <div className="n">{r.displayName}</div>
                <div className="e">{relTime(r.createdAt)}申请</div>
              </div>
              <button type="button" className="w-btn sm primary" disabled={busyId != null} onClick={() => settle(r, "approve")}>同意</button>
              <button type="button" className="w-btn sm" disabled={busyId != null} onClick={() => settle(r, "reject")}>拒绝</button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="row">
        链接分享:
        <select className="w-select"
          value={linkShare}
          onChange={(e) => {
            const v = e.target.value as "none" | "read";
            api.setShare(docId, v).then(() => setLinkShare(v)).catch((e) => setMsg(e.message));
          }}
          style={{ marginLeft: 8 }}
        >
          <option value="none">关闭</option>
          <option value="read">知道链接的人可阅读</option>
        </select>
        {linkShare === "read" ? (
          <button className="w-btn sm" style={{ marginLeft: 8 }} onClick={() => { void copyText(shareUrl).then((ok) => setMsg(ok ? "链接已复制" : "复制失败,请手动复制")); }}>
            复制链接
          </button>
        ) : null}
      </div>
      <div className="row">
        <input className="w-input"
          placeholder="搜索用户名邀请…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value.trim()) {
              api.searchUsers(e.target.value).then((r) => setResults(r.users)).catch(() => setResults([]));
            } else {
              setResults([]);
            }
          }}
        />
        <select className="w-select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
          <option value="manager">可管理</option>
          <option value="editor">可编辑</option>
          <option value="reader">可阅读</option>
        </select>
      </div>
      {results.map((u) => (
        <div className="result" key={u.id}>
          <span>
            {u.displayName}
            {u.feishuBound ? " ✓飞书" : ""}
          </span>
          <button
            className="w-btn sm"
            onClick={() => {
              api.invite(docId, u.id, inviteRole)
                .then(() => api.listCollaborators(docId))
                .then((r) => {
                  setCollaborators(r.collaborators);
                  setQ("");
                  setResults([]);
                  setMsg(`已邀请 ${u.displayName}`);
                })
                .catch((e) => setMsg(e.message));
            }}
          >
            邀请({inviteRole})
          </button>
        </div>
      ))}
      <div style={{ marginTop: 8 }}>
        {collaborators.map((c) => (
          <div className="collab" key={c.userId}>
            <span>{c.displayName}</span>
            <span className={`w-badge ${c.role}`}>{c.role}</span>
          </div>
        ))}
      </div>
      {msg ? <div style={{ color: "#888" }}>{msg}</div> : null}
      <div style={{ marginTop: 8 }}>
        导出:<a href={api.exportUrl(docId)}>{docTitle}.md(含资产)</a>
      </div>
    </section>
  );
}
