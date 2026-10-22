/**
 * 左侧栏:品牌 + 目录树与文档列表 + 新建 + 用户区。
 * - 目录树:根目录(全部)/ 自建目录,点击过滤文档;新建目录/重命名/删除
 * - 拖拽:文档拖到目录(或根)→ 云端移动(不影响本地文件);目录拖到目录
 * - 「API Token」入口在用户区(管理供 AI 工具调用的凭证)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type DocSummary, type Folder } from "../lib/api";
import { TokenPanel } from "../components/TokenPanel";

type Me = { id: number; displayName: string; feishuBound: boolean };

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者", manager: "可管理", editor: "可编辑", reader: "可阅读",
};

/** 目录的子孙集合(防拖拽成环) */
function descendants(folders: Folder[], id: number): Set<number> {
  const out = new Set<number>();
  const walk = (pid: number): void => {
    for (const f of folders) {
      if (f.parentId === pid && !out.has(f.id)) {
        out.add(f.id);
        walk(f.id);
      }
    }
  };
  walk(id);
  return out;
}

export function DocListPanel({
  route,
  me,
  navigate,
}: {
  route: string;
  me: Me;
  navigate: (to: string) => void;
}): React.ReactNode {
  const [mine, setMine] = useState<DocSummary[]>([]);
  const [shared, setShared] = useState<DocSummary[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolder, setActiveFolder] = useState<number | null>(null); // null = 全部
  const [tab, setTab] = useState<"mine" | "shared">("mine");
  const [tokenOpen, setTokenOpen] = useState(false);
  const [dragOver, setDragOver] = useState<number | "root" | null>(null);
  const [menuFolder, setMenuFolder] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const reloadTick = useRef(0);

  const reload = (): void => {
    reloadTick.current += 1;
  };
  useEffect(() => {
    void (async () => {
      try {
        const [a, b, f] = await Promise.all([api.listDocs(), api.listShared(), api.listFolders()]);
        setMine(a.docs);
        setShared(b.docs);
        setFolders(f.folders);
      } catch { /* 网络失败保持旧列表 */ }
    })();
  }, [route, reloadTick.current]);

  const docs = tab === "mine" ? mine : shared;
  const activeDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;

  // 目录树:parent → children
  const childrenOf = useMemo(() => {
    const m = new Map<number | null, Folder[]>();
    for (const f of folders) {
      const list = m.get(f.parentId) ?? [];
      list.push(f);
      m.set(f.parentId, list);
    }
    return m;
  }, [folders]);

  const visibleDocs = activeFolder === null ? docs : docs.filter((d) => d.folderId === activeFolder);

  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = document.querySelector(".w-sidebar")?.getBoundingClientRect().width ?? 250;
    const onMove = (ev: MouseEvent): void => {
      const w = Math.min(480, Math.max(200, Math.round(startW + ev.clientX - startX)));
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

  const newDoc = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.createDoc("# 未命名文档\n\n", undefined, activeFolder);
      navigate(`/doc/${r.id}/read`);
      reload();
    } catch { /* 失败静默,列表不变 */ } finally {
      setBusy(false);
    }
  };

  /** 导入本地 md:多选,标题取文件名(首个 heading 优先由服务端提取) */
  const importFiles = (files: FileList | null): void => {
    if (!files || files.length === 0) return;
    void (async () => {
      let okCount = 0;
      const failures: string[] = [];
      for (const f of Array.from(files)) {
        if (!/\.(md|markdown|txt)$/i.test(f.name)) {
          failures.push(`${f.name}(非 Markdown)`);
          continue;
        }
        try {
          const md = await f.text();
          const title = f.name.replace(/\.(md|markdown|txt)$/i, "");
          await api.createDoc(md, title, activeFolder);
          okCount += 1;
        } catch (e) {
          failures.push(`${f.name}:${e instanceof Error ? e.message : String(e)}`);
        }
      }
      reload();
      window.alert(
        `导入完成:成功 ${okCount} 篇${failures.length > 0 ? `\n失败:\n${failures.join("\n")}` : ""}`,
      );
    })();
  };

  const newFolder = async (): Promise<void> => {
    const name = window.prompt("目录名称");
    if (!name || !name.trim()) return;
    try {
      await api.createFolder(name.trim(), activeFolder);
      reload();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };

  /** 拖拽落下:文档或目录 → 目标目录(null = 根) */
  const dropInto = async (target: number | null, data: string): Promise<void> => {
    setDragOver(null);
    const [kind, idStr] = data.split(":");
    const id = Number(idStr);
    if (!Number.isInteger(id)) return;
    try {
      if (kind === "doc") {
        const doc = docs.find((d) => d.id === id);
        if ((doc?.folderId ?? null) === target) return;
        await api.moveDoc(id, target);
      } else if (kind === "folder") {
        if (id === target) return;
        if (target !== null && descendants(folders, id).has(target)) {
          window.alert("不能移动到自己的子目录");
          return;
        }
        await api.moveFolder(id, target);
      } else {
        return;
      }
      reload();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };

  const folderRow = (f: Folder, depth: number): React.ReactNode => {
    const isOpen = expanded.has(f.id);
    const isActive = activeFolder === f.id;
    const isOver = dragOver === f.id;
    return (
      <div key={f.id}>
        <div
          className={`w-side-folder ${isActive ? "active" : ""} ${isOver ? "over" : ""}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          draggable
          onDragStart={(e) => e.dataTransfer.setData("text/velora", `folder:${f.id}`)}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(f.id);
          }}
          onDragLeave={() => setDragOver((v) => (v === f.id ? null : v))}
          onDrop={(e) => {
            e.preventDefault();
            void dropInto(f.id, e.dataTransfer.getData("text/velora"));
          }}
        >
          <button
            type="button"
            className="w-side-caret"
            onClick={() => setExpanded((s) => {
              const n = new Set(s);
              if (n.has(f.id)) n.delete(f.id); else n.add(f.id);
              return n;
            })}
          >
            {(childrenOf.get(f.id)?.length ?? 0) > 0 ? (isOpen ? "▾" : "▸") : "·"}
          </button>
          <button type="button" className="w-side-folder-name" onClick={() => setActiveFolder(isActive ? null : f.id)}>
            📁 {f.name}
          </button>
          <button
            type="button"
            className="w-side-folder-menu"
            title="重命名 / 删除"
            onClick={() => setMenuFolder(menuFolder === f.id ? null : f.id)}
          >
            ⋯
          </button>
          {menuFolder === f.id ? (
            <span className="w-side-folder-pop" onMouseLeave={() => setMenuFolder(null)}>
              <button type="button" onClick={async () => {
                setMenuFolder(null);
                const name = window.prompt("新目录名", f.name);
                if (!name?.trim()) return;
                await api.renameFolder(f.id, name.trim()).catch(() => {});
                reload();
              }}>重命名</button>
              <button type="button" onClick={async () => {
                setMenuFolder(null);
                if (!window.confirm(`删除目录「${f.name}」?(仅空目录可删)`)) return;
                try {
                  await api.deleteFolder(f.id);
                  if (activeFolder === f.id) setActiveFolder(null);
                  reload();
                } catch (e) {
                  window.alert(e instanceof Error ? e.message : String(e));
                }
              }}>删除</button>
            </span>
          ) : null}
        </div>
        {isOpen ? (childrenOf.get(f.id) ?? []).map((c) => folderRow(c, depth + 1)) : null}
      </div>
    );
  };

  return (
    <aside className="w-sidebar" style={{ position: "relative" }}>
      <div className="brand">
        <span className="logo">V</span> Velora
      </div>

      <div className="w-side-toolbar">
        <div className="w-tabs">
          <button className={tab === "mine" ? "active" : ""} onClick={() => setTab("mine")}>我的</button>
          <button className={tab === "shared" ? "active" : ""} onClick={() => setTab("shared")}>共享</button>
        </div>
        <button className="w-btn sm" disabled={busy} title="新建文档(当前目录)" onClick={() => void newDoc()}>＋ 文档</button>
        <button className="w-btn sm" title="新建目录" onClick={() => void newFolder()}>＋ 目录</button>
        <label className="w-btn sm w-import-btn" title="导入本地 Markdown 文件(可多选)">
          ⬆ 导入
          <input
            type="file"
            accept=".md,.markdown,.txt"
            multiple
            hidden
            onChange={(e) => {
              importFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      <div
        className={`w-side-root ${activeFolder === null ? "active" : ""} ${dragOver === "root" ? "over" : ""}`}
        onClick={() => setActiveFolder(null)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver("root");
        }}
        onDragLeave={() => setDragOver((v) => (v === "root" ? null : v))}
        onDrop={(e) => {
          e.preventDefault();
          void dropInto(null, e.dataTransfer.getData("text/velora"));
        }}
      >
        {tab === "mine" ? "📚 全部文档" : "🤝 与我共享"}
      </div>

      {tab === "mine" ? (childrenOf.get(null) ?? []).map((f) => folderRow(f, 0)) : null}

      <nav className="w-side-docs">
        {visibleDocs.map((d) => (
          <a
            key={d.id}
            className={`w-side-doc ${activeDocId === d.id ? "active" : ""} ${dragOver === "root" && d.folderId !== null ? "" : ""}`}
            title={d.title}
            href={`#/doc/${d.id}/read`}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/velora", `doc:${d.id}`)}
            onClick={(ev) => {
              ev.preventDefault();
              navigate(`/doc/${d.id}/read`);
            }}
          >
            <span className="t">📄 {d.title}</span>
            <span className="m">
              {ROLE_LABEL[d.role] ?? d.role}
              {d.folderId != null ? " · 已归类" : ""}
            </span>
          </a>
        ))}
        {docs.length === 0 ? <div className="w-empty" style={{ padding: "12px 0" }}>暂无文档</div> : null}
        {docs.length > 0 && visibleDocs.length === 0 ? (
          <div className="w-empty" style={{ padding: "12px 0" }}>此目录暂无文档</div>
        ) : null}
      </nav>

      <div className="w-side-resizer" onMouseDown={startResize} title="拖拽调整宽度" />

      <a className="w-side-dl" href="/downloads/Velora.dmg" title="macOS 安装包">
        <span>⬇ 下载桌面端</span>
        <span className="m">macOS</span>
      </a>

      <div className="w-side-user" title={me.feishuBound ? "" : "飞书未绑定"}>
        <span className="avatar">{me.displayName.slice(0, 1)}</span>
        <span className="w-side-user-info">
          {me.displayName}
          <span className="m">{me.feishuBound ? "飞书已绑定" : "飞书未绑定"}</span>
        </span>
        <button type="button" className="w-side-token-btn" title="API Token(供 AI 工具调用)" onClick={() => setTokenOpen(true)}>
          ⚿
        </button>
      </div>

      {tokenOpen ? <TokenPanel onClose={() => setTokenOpen(false)} /> : null}
    </aside>
  );
}
