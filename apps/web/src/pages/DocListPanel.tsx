/**
 * 左侧栏:品牌 + 文档列表(我创建的/分享给我的)+ 用户区。
 */
import { useEffect, useState } from "react";
import { api } from "../lib/api";

type Doc = { id: number; title: string; updatedAt: string; role: string };
type Me = { id: number; displayName: string; feishuBound: boolean };

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者",
  manager: "可管理",
  editor: "可编辑",
  reader: "可阅读",
};

export function DocListPanel({
  route,
  me,
  navigate,
}: {
  route: string;
  me: Me;
  navigate: (to: string) => void;
}): React.ReactNode {
  const [mine, setMine] = useState<Doc[]>([]);
  const [shared, setShared] = useState<Doc[]>([]);
  const [tab, setTab] = useState<"mine" | "shared">("mine");

  useEffect(() => {
    Promise.all([api.listDocs(), api.listShared()])
      .then(([a, b]) => {
        setMine(a.docs);
        setShared(b.docs);
      })
      .catch(() => {});
  }, [route]);

  const docs = tab === "mine" ? mine : shared;
  const activeDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;

  // 侧栏宽度拖拽(180~480px,持久化)
  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = document.querySelector(".w-sidebar")?.getBoundingClientRect().width ?? 250;
    const onMove = (ev: MouseEvent): void => {
      const w = Math.min(480, Math.max(180, Math.round(startW + ev.clientX - startX)));
      document.documentElement.style.setProperty("--sidebar-w", `${w}px`);
    };
    const onUp = (): void => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      const w = document.querySelector(".w-sidebar")?.getBoundingClientRect().width ?? 250;
      localStorage.setItem("velora-sidebar-w", String(Math.round(w)));
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  return (
    <aside className="w-sidebar" style={{ position: "relative" }}>
      <div className="brand">
        <span className="logo">V</span> Velora
      </div>

      <div className="w-tabs">
        <button className={tab === "mine" ? "active" : ""} onClick={() => setTab("mine")}>我的</button>
        <button className={tab === "shared" ? "active" : ""} onClick={() => setTab("shared")}>共享</button>
      </div>

      <nav className="w-side-docs">
        {docs.map((d) => (
          <a
            key={d.id}
            className={`w-side-doc ${activeDocId === d.id ? "active" : ""}`}
            title={d.title}
            href={`#/doc/${d.id}/read`}
            onClick={(ev) => {
              ev.preventDefault();
              navigate(`/doc/${d.id}/read`);
            }}
          >
            <span className="t">{d.title}</span>
            <span className="m">{ROLE_LABEL[d.role] ?? d.role}</span>
          </a>
        ))}
        {docs.length === 0 ? <div className="w-empty" style={{ padding: "12px 0" }}>暂无文档</div> : null}
      </nav>

      <div className="w-side-resizer" onMouseDown={startResize} title="拖拽调整宽度" />

      <a className="w-side-dl" href="/downloads/Velora.dmg" title="macOS 安装包">
        <span>⬇ 下载桌面端</span>
        <span className="m">macOS</span>
      </a>

      <div className="w-side-user" title={me.feishuBound ? "" : "飞书未绑定"}>
        <span className="avatar">{me.displayName.slice(0, 1)}</span>
        <span>
          {me.displayName}
          <br />
          <span style={{ fontSize: 11, color: "var(--text-3)" }}>
            {me.feishuBound ? "飞书已绑定" : "飞书未绑定"}
          </span>
        </span>
      </div>
    </aside>
  );
}
