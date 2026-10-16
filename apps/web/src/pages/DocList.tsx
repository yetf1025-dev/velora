/**
 * 文档列表:我创建的 / 分享给我的。
 */
import { useEffect, useState } from "react";
import { api } from "../lib/api";

type Doc = { id: number; title: string; updatedAt: string; role: string };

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
    <div>
      <div style={{ display: "flex", gap: 12, marginBottom: 12 }}>
        <button onClick={() => setTab("mine")} disabled={tab === "mine"}>我创建的</button>
        <button onClick={() => setTab("shared")} disabled={tab === "shared"}>分享给我的</button>
      </div>
      {error ? <div style={{ color: "crimson" }}>{error}</div> : null}
      <ul style={{ listStyle: "none", padding: 0 }}>
        {docs.map((d) => (
          <li key={d.id} style={{ padding: "8px 0", borderBottom: "1px solid #eee", display: "flex", justifyContent: "space-between" }}>
            <a
              href={`#/doc/${d.id}/read`}
              onClick={(ev) => {
                ev.preventDefault();
                navigate(`/doc/${d.id}/read`);
              }}
            >
              {d.title}
            </a>
            <span style={{ fontSize: 12, color: "#888" }}>
              {d.role} · {new Date(d.updatedAt).toLocaleString()}
            </span>
          </li>
        ))}
        {docs.length === 0 ? <li style={{ color: "#888" }}>暂无文档</li> : null}
      </ul>
    </div>
  );
}
