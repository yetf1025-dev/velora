/**
 * 分享面板:邀请(搜索+角色)/ 协作者列表 / 链接分享开关 / 导出(Task 29)。
 * manager 及以上可见。
 */
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { copyText } from "../lib/clipboard";

export function SharePanel({ docId, docTitle, role: myRole }: { docId: number; docTitle: string; role: string }): React.ReactNode {
  const [fetchedRole, setFetchedRole] = useState<string | null>(null);
  const [collaborators, setCollaborators] = useState<{ userId: number; role: string; displayName: string }[]>([]);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: number; displayName: string; feishuBound: boolean }[]>([]);
  const [inviteRole, setInviteRole] = useState("editor");
  const [linkShare, setLinkShare] = useState<"none" | "read">("none");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getDoc(docId).then((d) => {
      setFetchedRole(d.role);
      setLinkShare(d.linkShare);
    }).catch(() => {});
    api.listCollaborators(docId).then((r) => setCollaborators(r.collaborators)).catch(() => {});
  }, [docId]);

  const canManage = myRole === "owner" || myRole === "manager" || fetchedRole === "owner" || fetchedRole === "manager";
  const shareUrl = `${location.origin}/#/doc/${docId}/read`;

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
