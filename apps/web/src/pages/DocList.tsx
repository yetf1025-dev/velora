/**
 * 文档列表:我创建的 / 分享给我的。
 */
import { useEffect, useState } from "react";
import { api } from "../lib/api";

type Doc = { id: number; title: string; updatedAt: string; role: string };

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者",
  manager: "可管理",
  editor: "可编辑",
  reader: "可阅读",
};

export function DocListPage({ navigate }: { navigate: (to: string) => void }): React.ReactNode {
  const [mine, setMine] = useState<Doc[]>([]);
  const [shared, setShared] = useState<Doc[]>([]);
  const [tab, setTab] = useState<"mine" | "shared">("mine");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listDocs(), api.listShared()])
      .then(([a, b]) => {
        setMine(a.docs);
        setShared(b.docs);
      })
      .catch((e) => setError(e.message));
  }, []);

  const docs = tab === "mine" ? mine : shared;
  return (
    <div className="w-page">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div className="w-tabs">
          <button className={tab === "mine" ? "active" : ""} onClick={() => setTab("mine")}>我创建的</button>
          <button className={tab === "shared" ? "active" : ""} onClick={() => setTab("shared")}>分享给我的</button>
        </div>
        <span className="w-badge">{docs.length} 篇</span>
      </div>

      {error ? <div className="w-empty" style={{ color: "var(--danger)" }}>{error}</div> : null}

      <div className="w-doc-list">
        {docs.map((d) => (
          <a
            className="w-card"
            key={d.id}
            href={`#/doc/${d.id}/read`}
            onClick={(ev) => {
              ev.preventDefault();
              navigate(`/doc/${d.id}/read`);
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="title">{d.title}</span>
              <span className={`w-badge ${d.role}`}>{ROLE_LABEL[d.role] ?? d.role}</span>
            </div>
            <div className="meta" style={{ marginTop: 4 }}>更新于 {new Date(d.updatedAt).toLocaleString()}</div>
          </a>
        ))}
        {docs.length === 0 ? (
          <div className="w-empty">暂无文档——桌面端 Velora 写好后点「同步上云」即可出现在这里</div>
        ) : null}
      </div>
    </div>
  );
}
