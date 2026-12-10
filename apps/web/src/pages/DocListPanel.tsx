/**
 * 左侧栏(macOS Finder 风格):
 * - 导航:我的文档 / 最近 / 收藏 / 与我共享
 * - 我的文档:mac 文件夹图标目录树(缩进 + 引导线展示层级)+ 文档列表
 * - 收藏:星标文档(落库 doc_stars,跨设备);行内 hover 星标即切
 * - 最近:本机最近打开(localStorage,最多 20 条;按打开时间倒序)
 * - 拖拽:文档拖到目录(或根)→ 云端移动;目录拖到目录(防成环)
 * - 搜索:顶栏输入关键字 → 只列命中(标题或所属目录名)的文档
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type DocSummary, type Folder, type KbSummary } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { defaultMindDoc, importXmind, standaloneMindMarkdown } from "@velora/editor-core";
import { buildDocForm, importSummary, planImports, readDroppedFiles, type DroppedFile } from "../lib/dropImport";
import { relTime } from "../lib/relTime";
import { ChevronIcon, ClockIcon, FileIcon, FolderIcon, MindmapIcon, PeopleIcon, StackIcon, StarIcon } from "../components/icons";
import { readRecent } from "../lib/recent";
import { MoveToKbDialog } from "../components/kb/MoveToKbDialog";
import { KbIcon } from "../components/kb/KbBits";
import { pendingKbRequests } from "../lib/kbAccess";
import { pendingDocRequests } from "../lib/docAccess";
import { SideMenu } from "../components/SideMenu";

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者", manager: "可管理", editor: "可编辑", reader: "可阅读",
};

type Tab = "mine" | "recent" | "starred" | "shared";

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


/** 行内命名输入(新建目录/重命名):Enter 提交、Esc 取消、失焦提交 */
function InlineNameInput({
  value,
  onChange,
  onCommit,
  onCancel,
  depth = 0,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onCancel: () => void;
  depth?: number;
  placeholder?: string;
}): React.ReactNode {
  return (
    <div className="w-inline-edit-row" style={{ paddingLeft: depth * 16 }}>
      <span className="ico"><FolderIcon /></span>
      <input
        className="w-inline-edit"
        value={value}
        placeholder={placeholder}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) onCommit();
          if (e.key === "Escape") onCancel();
          e.stopPropagation();
        }}
        onBlur={onCommit}
      />
    </div>
  );
}

export function DocListPanel({
  route,
  query,
  navigate,
  kbListMode = false,
}: {
  route: string;
  query: string;
  navigate: (to: string) => void;
  /** /kb 路由:侧栏只展示知识库列表(不渲染个人目录树) */
  kbListMode?: boolean;
}): React.ReactNode {
  const [mine, setMine] = useState<DocSummary[]>([]);
  const [shared, setShared] = useState<DocSummary[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [kbs, setKbs] = useState<KbSummary[]>([]);
  const [moveDoc, setMoveDoc] = useState<{ id: number; title: string } | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolder, setActiveFolder] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("mine");
  const [dragOver, setDragOver] = useState<number | "root" | null>(null);
  const [menuFolder, setMenuFolder] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [recentTick, setRecentTick] = useState(0); // 最近列表刷新信号
  const [dlOpen, setDlOpen] = useState(false); // 桌面端下载弹窗(安装说明)
  const [docMenu, setDocMenu] = useState<{ id: number; move: boolean } | null>(null);
  /** 行内编辑(新建目录/重命名目录/重命名文档):prompt 的替代,Enter 确认 Esc 取消 */
  type EditState =
    | { kind: "newFolder"; parentId: number | null; value: string }
    | { kind: "renameFolder"; id: number; value: string }
    | { kind: "renameDoc"; id: number; value: string };
  const [editing, setEditing] = useState<EditState | null>(null);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 「⋯」触发按钮的元素,按 id 存:弹出菜单按它的屏幕坐标定位(见 SideMenu)。
   *  用 Map 而不是每行一个 useRef —— 行数会变,hook 数量不能跟着变 */
  const docMoreRefs = useRef(new Map<number, HTMLButtonElement>());
  const folderMenuRefs = useRef(new Map<number, HTMLButtonElement>());
  const showNote = (text: string, tone: "ok" | "err" = "ok"): void => {
    setNote({ text, tone });
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 4000);
  };
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("velora-sidebar-collapsed") === "1");
  useEffect(() => {
    const onCollapse = (): void => setCollapsed(localStorage.getItem("velora-sidebar-collapsed") === "1");
    window.addEventListener("velora:sidebar-collapse", onCollapse);
    return () => window.removeEventListener("velora:sidebar-collapse", onCollapse);
  }, []);

  const reload = (): void => {
    setReloadTick((tick) => tick + 1);
  };

  // 知识库侧栏切回个人视图时,由事件指定 tab(最近/收藏/与我共享)
  useEffect(() => {
    const onTab = (e: Event): void => {
      const t = (e as CustomEvent<{ tab: Tab }>).detail?.tab;
      if (t) setTab(t);
    };
    window.addEventListener("velora:docs-tab", onTab);
    return () => window.removeEventListener("velora:docs-tab", onTab);
  }, []);

  // 文档变更(改名/新建/删除等)全局事件 → 刷新列表
  // 文档列表变化(本地操作 / WS 广播的 MCP 上传、他端操作)→ 立即重拉
  useEffect(() => {
    const onDocsChanged = (): void => {
      reload();
      setRecentTick((t) => t + 1);
    };
    window.addEventListener("velora:docs-changed", onDocsChanged);
    return () => window.removeEventListener("velora:docs-changed", onDocsChanged);
  }, []);

  // 侧栏菜单(文档 ⋯ / 目录 ⋯):点击外部关闭——菜单弹在行右侧外,
  // 靠 hover 维持时鼠标移向菜单穿过 6px 间隙即触发 mouseleave 瞬间
  // 关闭(表现为「点了没菜单」)。改为 mousedown 判定 target 不在
  // 任何菜单/触发器内才关闭。
  useEffect(() => {
    if (docMenu == null && menuFolder == null) return;
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Element | null;
      if (
        t?.closest(".w-side-doc-pop") ||
        t?.closest(".w-side-folder-pop") ||
        t?.closest(".w-side-doc-more") ||
        t?.closest(".w-side-folder-menu")
      ) {
        return;
      }
      setDocMenu(null);
      setMenuFolder(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [docMenu, menuFolder]);
  useEffect(() => {
    void (async () => {
      try {
        const [a, b, f, k] = await Promise.all([api.listDocs(), api.listShared(), api.listFolders(), api.listKbs()]);
        setMine(a.docs);
        setShared(b.docs);
        setFolders(f.folders);
        setKbs(k.kbs);
        setOffline(false);
      } catch {
        setOffline(true); // 网络失败保持旧列表,底部标红提示
      }
    })();
  }, [route, reloadTick]);

  // 「知识库」入口的待处理角标:知识库有变化(申请被处理 / 成员变动)、或切回这个标签页时,重拉知识库列表
  useEffect(() => {
    const refreshKbs = (): void => {
      api.listKbs().then((r) => setKbs(r.kbs)).catch(() => {});
    };
    const onVisible = (): void => {
      if (document.visibilityState === "visible") refreshKbs();
    };
    window.addEventListener("velora:kb-changed", refreshKbs);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("velora:kb-changed", refreshKbs);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 进入面板/路由变化时刷新「最近」(DocPage 打开文档会写 localStorage)
  useEffect(() => {
    setRecentTick((t) => t + 1);
  }, [route]);

  /** 展开目录链上所有节点并选中目标目录(打开文档 / 点标题路径共用) */
  const expandFolderChain = useCallback((chain: number[], focusFolder: number | null): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const id of chain) next.add(id);
      return next;
    });
    if (focusFolder !== null) setActiveFolder(focusFolder);
    // 确保落在「我的文档」视图(其它 tab 没有目录树)
    setTab("mine");
  }, []);

  // 当前打开的文档变化 → 默认展开其目录链(用户手动折叠后不强制;点标题路径可恢复)
  const openDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;
  const openDoc = useMemo(() => mine.find((d) => d.id === openDocId) ?? shared.find((d) => d.id === openDocId), [mine, shared, openDocId]);
  const prevOpenDocRef = useRef<number | null>(null);
  useEffect(() => {
    if (!openDoc || openDoc.id === prevOpenDocRef.current) return;
    prevOpenDocRef.current = openDoc.id;
    if (openDoc.folderId == null) return;
    // 从 folders 反推根→叶链(文档数据里只有直属 folderId)
    const byId = new Map(folders.map((f) => [f.id, f]));
    const chain: number[] = [];
    let cur = byId.get(openDoc.folderId);
    while (cur) {
      chain.unshift(cur.id);
      cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
    }
    if (chain.length > 0) expandFolderChain(chain, null);
  }, [openDoc, folders, expandFolderChain]);

  // 点标题路径段 → 展开到该目录并选中(目录被手动折叠后从此处恢复)
  useEffect(() => {
    const onFocusFolder = (e: Event): void => {
      const { folderId, docId } = (e as CustomEvent<{ folderId: number; docId: number }>).detail;
      // 展开链须从 folders 现算(文档可能与目录数据不同步)
      const byId = new Map(folders.map((f) => [f.id, f]));
      const chain: number[] = [];
      let cur = byId.get(folderId);
      while (cur) {
        chain.unshift(cur.id);
        cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
      }
      expandFolderChain(chain, folderId);
      void docId;
    };
    window.addEventListener("velora:focus-folder", onFocusFolder);
    return () => window.removeEventListener("velora:focus-folder", onFocusFolder);
  }, [folders, expandFolderChain]);

  const allDocs = useMemo(() => [...mine, ...shared], [mine, shared]);
  const activeDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;

  // 目录树:parent → children(按名称排序)
  const childrenOf = useMemo(() => {
    const m = new Map<number | null, Folder[]>();
    for (const f of folders) {
      const list = m.get(f.parentId) ?? [];
      list.push(f);
      m.set(f.parentId, list);
    }
    for (const list of m.values()) list.sort((a, b) => a.name.localeCompare(b.name, "zh"));
    return m;
  }, [folders]);

  const q = query.trim().toLowerCase();
  const searching = q !== "";
  const matchedFolders = useMemo(
    () => new Set(folders.filter((f) => f.name.toLowerCase().includes(q)).map((f) => f.id)),
    [folders, q],
  );
  const toggleFolder = (id: number): void => {
    setActiveFolder(id);
    setMenuFolder(null);
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  /** 「最近」:本机打开顺序 → 现存文档(打开时间倒序) */
  const recentDocs = useMemo(() => {
    void recentTick;
    const order = new Map(readRecent().map((r, i) => [r.id, i]));
    return allDocs
      .filter((d) => order.has(d.id))
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }, [allDocs, recentTick]);

  const starredDocs = useMemo(() => allDocs.filter((d) => d.starred), [allDocs]);

  /** 星标切换:乐观更新,失败回滚 */
  const toggleStar = (doc: DocSummary): void => {
    const next = !doc.starred;
    const patch = (list: DocSummary[]): DocSummary[] =>
      list.map((x) => (x.id === doc.id ? { ...x, starred: next } : x));
    setMine((l) => patch(l));
    setShared((l) => patch(l));
    void (next ? api.starDoc(doc.id) : api.unstarDoc(doc.id)).catch(() => {
      setMine((l) => patch(l));
      setShared((l) => patch(l));
    });
  };

  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = document.querySelector(".w-sidebar")?.getBoundingClientRect().width ?? 238;
    const onMove = (ev: MouseEvent): void => {
      const w = Math.min(480, Math.max(190, Math.round(startW + ev.clientX - startX)));
      document.documentElement.style.setProperty("--sidebar-w", `${w}px`);
    };
    const onUp = (): void => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      const w = document.querySelector(".w-sidebar")?.getBoundingClientRect().width ?? 238;
      localStorage.setItem("velora-sidebar-w", String(Math.round(w)));
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  /** 收起态点击入口 → 展开侧栏(与 App.tsx 的切换逻辑同源) */
  const expandSidebar = (): void => {
    localStorage.setItem("velora-sidebar-collapsed", "0");
    document.documentElement.style.setProperty(
      "--sidebar-w",
      `${Number(localStorage.getItem("velora-sidebar-w")) || 238}px`,
    );
    setCollapsed(false);
    window.dispatchEvent(new Event("velora:sidebar-collapse"));
  };

  /** 新建即建即打开(标题默认「未命名」,打开后在标题栏改;不再弹 prompt) */
  const newDoc = async (mindmap = false): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const name = mindmap ? "未命名导图" : "未命名文档";
      const md = mindmap ? standaloneMindMarkdown(defaultMindDoc(name)) : `# ${name}\n\n`;
      const r = await api.createDoc(md, name, searching ? null : activeFolder);
      navigate(`/doc/${r.id}/read`);
      reload();
    } catch (e) {
      showNote(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  /** 统一导入管道:md 建 文档(multipart 带资产)、xmind 转独立导图;结果走侧栏通知 */
  const runImport = async (dropped: DroppedFile[]): Promise<void> => {
    const plan = planImports(dropped);
    if (plan.docs.length === 0) {
      showNote("没有可导入的 Markdown / XMind 文件", "err");
      return;
    }
    setImporting(true);
    const folderId = searching ? null : activeFolder;
    const failures: string[] = [];
    let ok = 0;
    for (const doc of plan.docs) {
      try {
        if (doc.kind === "xmind") {
          const md = standaloneMindMarkdown(await importXmind(new Uint8Array(await doc.file.file.arrayBuffer())));
          await api.createDoc(md, doc.title, folderId);
        } else {
          const contentMd = await doc.file.file.text();
          await api.createDocMultipart(buildDocForm(doc, contentMd, plan.assets, folderId));
        }
        ok += 1;
      } catch {
        failures.push(doc.title);
      }
    }
    setImporting(false);
    reload();
    showNote(importSummary(ok, failures, plan.skipped.length), failures.length > 0 ? "err" : "ok");
  };

  /** 文件选择器入口(散文件,无相对路径) */
  const importFiles = (files: FileList | null): void => {
    if (!files || files.length === 0) return;
    void runImport(Array.from(files).map((f) => ({ path: f.name, file: f })));
  };

  /** 拖入外部文件 → 递归读相对路径后走统一导入管道 */
  const dropImport = (dt: DataTransfer): void => {
    setFileOver(false);
    void readDroppedFiles(dt).then(runImport);
  };

  /** 行内编辑提交(新建目录/重命名);空值/未变更 = 取消 */
  const commitEdit = (): void => {
    const cur = editing;
    if (!cur) return;
    setEditing(null);
    const value = cur.value.trim();
    if (!value) return;
    void (async () => {
      try {
        if (cur.kind === "newFolder") {
          await api.createFolder(value, cur.parentId);
          const pid = cur.parentId;
          if (pid !== null) setExpanded((s) => new Set(s).add(pid));
        } else if (cur.kind === "renameFolder") {
          const old = folders.find((f) => f.id === cur.id)?.name;
          if (value === old) return;
          await api.renameFolder(cur.id, value);
        } else {
          const old = mine.find((d) => d.id === cur.id)?.title;
          if (value === old) return;
          await api.renameDoc(cur.id, value);
        }
        reload();
      } catch (e) {
        showNote(e instanceof Error ? e.message : String(e), "err");
      }
    })();
  };

  const newFolder = (parentId: number | null): void => {
    setEditing({ kind: "newFolder", parentId, value: "" });
  };

  /** 拖拽落下:文档或目录 → 目标目录(null = 根) */
  const dropInto = async (target: number | null, data: string): Promise<void> => {
    setDragOver(null);
    const [kind, idStr] = data.split(":");
    const id = Number(idStr);
    if (!Number.isInteger(id)) return;
    try {
      if (kind === "doc") {
        const doc = mine.find((d) => d.id === id);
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

  /** mac 风格目录行:chevron + 文件夹图标 + 名称 + 递归计数 + 菜单;子级缩进 + 引导线 */
  const folderRow = (f: Folder, depth: number): React.ReactNode => {
    const isOpen = expanded.has(f.id);
    const isActive = activeFolder === f.id;
    const isOver = dragOver === f.id;
    const kids = childrenOf.get(f.id) ?? [];
    const docs = mine.filter((d) => d.folderId === f.id);
    /** 递归文档数(含子目录) */
    const count = (id: number): number => {
      let n = mine.filter((d) => d.folderId === id).length;
      for (const c of childrenOf.get(id) ?? []) n += count(c.id);
      return n;
    };
    return (
      <div key={f.id}>
        <div
          className={`w-side-folder ${isActive ? "active" : ""} ${isOver ? "over" : ""}`}
          style={{ paddingLeft: 4 + depth * 16 }}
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
            title={isOpen ? "收起" : "展开"}
            aria-label={`${isOpen ? "收起" : "展开"}${f.name}`}
            aria-expanded={isOpen}
            aria-controls={`folder-children-${f.id}`}
            onClick={() => toggleFolder(f.id)}
          >
            <ChevronIcon expanded={isOpen} />
          </button>
          {editing?.kind === "renameFolder" && editing.id === f.id ? (
            <input
              className="w-inline-edit in-row"
              value={editing.value}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setEditing({ kind: "renameFolder", id: f.id, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) commitEdit();
                if (e.key === "Escape") setEditing(null);
                e.stopPropagation();
              }}
              onBlur={commitEdit}
            />
          ) : (
            <button
              type="button"
              className="w-side-folder-name"
              title={f.name}
              aria-expanded={isOpen}
              aria-controls={`folder-children-${f.id}`}
              onClick={() => toggleFolder(f.id)}
            >
              <span className="w-side-fico"><FolderIcon open={isOpen} /></span>
              <span className="w-side-folder-label">{f.name}</span>
            </button>
          )}
          <span className="w-side-folder-cnt">{count(f.id)}</span>
          <button
            type="button"
            className={`w-side-folder-menu ${menuFolder === f.id ? "open" : ""}`}
            title="新建子目录 / 重命名 / 删除"
            ref={(el) => {
              if (el) folderMenuRefs.current.set(f.id, el);
              else folderMenuRefs.current.delete(f.id);
            }}
            onClick={() => setMenuFolder(menuFolder === f.id ? null : f.id)}
          >
            ⋯
          </button>
          {menuFolder === f.id ? (
            <SideMenu
              getAnchor={() => folderMenuRefs.current.get(f.id) ?? null}
              side="folder"
              onClose={() => setMenuFolder(null)}
            >
              <button type="button" onClick={() => {
                setMenuFolder(null);
                setExpanded((st) => new Set(st).add(f.id));
                newFolder(f.id);
              }}>新建子目录</button>
              <button type="button" onClick={() => {
                setMenuFolder(null);
                setEditing({ kind: "renameFolder", id: f.id, value: f.name });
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
            </SideMenu>
          ) : null}
        </div>
        {isOpen ? (
          <div
            id={`folder-children-${f.id}`}
            className="w-side-children"
            style={{ "--tree-guide-left": `${12 + depth * 16}px` } as React.CSSProperties}
          >
            {editing?.kind === "newFolder" && editing.parentId === f.id ? (
              <InlineNameInput
                value={editing.value}
                onChange={(v) => setEditing({ kind: "newFolder", parentId: f.id, value: v })}
                onCommit={commitEdit}
                onCancel={() => setEditing(null)}
                depth={depth + 1}
                placeholder="新目录名"
              />
            ) : null}
            {kids.map((c) => folderRow(c, depth + 1))}
            {docs.map((d) => docRow(d, undefined, depth + 1))}
            {kids.length === 0 && docs.length === 0 ? (
              <div className="w-side-empty" style={{ paddingLeft: 21 + (depth + 1) * 16 }}>此目录为空</div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  const doDelete = (d: DocSummary): void => {
    setDocMenu(null);
    if (!window.confirm(`删除文档「${d.title}」?云端移入回收语义(软删除),确认后列表即时消失。`)) return;
    void api
      .request(`/api/docs/${d.id}`, { method: "DELETE" })
      .then(() => {
        if (activeDocId === d.id) navigate("/docs");
        reload();
      })
      .catch((e) => window.alert(e instanceof Error ? e.message : String(e)));
  };

  const doRename = (d: DocSummary): void => {
    setDocMenu(null);
    setEditing({ kind: "renameDoc", id: d.id, value: d.title });
  };

  const doMove = (d: DocSummary, folderId: number | null): void => {
    setDocMenu(null);
    void api
      .moveDoc(d.id, folderId)
      .then(() => reload())
      .catch((e) => window.alert(e instanceof Error ? e.message : String(e)));
  };

  const docRow = (d: DocSummary, meta?: string, depth = 0): React.ReactNode => (
    <div key={d.id} className={`w-side-doc-wrap ${activeDocId === d.id ? "active" : ""}`} style={{ paddingLeft: depth * 16 }}>
      <a
        className="w-side-doc"
        title={d.title}
        href={`#/doc/${d.id}/read`}
        draggable={tab === "mine"}
        onDragStart={(e) => {
          if (tab !== "mine") return;
          e.dataTransfer.setData("text/velora", `doc:${d.id}`);
        }}
        onClick={(ev) => {
          ev.preventDefault();
          navigate(`/doc/${d.id}/read`);
        }}
      >
        {editing?.kind === "renameDoc" && editing.id === d.id ? (
          <input
            className="w-inline-edit in-row"
            value={editing.value}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onClick={(ev) => ev.preventDefault()}
            onChange={(e) => setEditing({ kind: "renameDoc", id: d.id, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) commitEdit();
              if (e.key === "Escape") setEditing(null);
              e.stopPropagation();
            }}
            onBlur={commitEdit}
          />
        ) : (
          <span className="t">{d.kind === "mindmap" ? <MindmapIcon /> : <FileIcon />}{d.title}</span>
        )}
        {/* 行尾区(不占布局,绝对定位在行尾;整块共用一层渐变底,从最左边的元素起盖住标题尾部):
            · 徽标 —— 角色(所有者/可编辑…)悬停才显示:「我的文档」里全是自己的文档,"所有者"是零信息量,
              却占掉 33px 让深层目录下的标题只剩两个字。「最近」标签这里显示的是打开时间
              (有信息量),所以常显。
            · 收藏星标(已收藏的常显)、⋯(悬停才显示)。
            徽标必须放在这一块【里面】:各自绝对定位再手动对齐的话,徽标与按钮之间会露出一截标题 */}
        <span className="w-side-doc-ops">
          {(d.pendingRequests ?? 0) > 0 ? (
            // 有编辑权限申请待处理:行尾常显的徽标(机制同「最近」的打开时间)。
            // 它比悬停才出的角色徽标、比打开时间都更该被看到,所以占了它们的位置
            <span className="m m-req" title={`${d.pendingRequests} 条编辑权限申请待处理`}>🙋 {d.pendingRequests}</span>
          ) : (
            <span className={`m ${meta != null ? "m-time" : "m-role"}`} title={meta != null ? "上次打开" : ROLE_LABEL[d.role] ?? d.role}>
              {meta ?? ROLE_LABEL[d.role] ?? d.role}
            </span>
          )}
          <button
            type="button"
            className={`w-side-doc-star ${d.starred ? "on" : ""}`}
            title={d.starred ? "取消收藏" : "收藏"}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              toggleStar(d);
            }}
          >
            <StarIcon filled={d.starred} />
          </button>
          <button
            type="button"
            className="w-side-doc-more"
            title="重命名 / 移动 / 导出 / 删除"
            ref={(el) => {
              if (el) docMoreRefs.current.set(d.id, el);
              else docMoreRefs.current.delete(d.id);
            }}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              setDocMenu(docMenu?.id === d.id ? null : { id: d.id, move: false });
            }}
          >
            ⋯
          </button>
        </span>
      </a>
      {docMenu?.id === d.id ? (
        <SideMenu getAnchor={() => docMoreRefs.current.get(d.id) ?? null} side="doc" onClose={() => setDocMenu(null)}>
          <button type="button" onClick={() => doRename(d)}>✎ 重命名</button>
          <button type="button" onClick={() => setDocMenu({ id: d.id, move: !docMenu.move })}>
            📁 移动到{docMenu.move ? " ▴" : " ▸"}
          </button>
          {docMenu.move ? (
            <div className="w-move-sub">
              <button type="button" onClick={() => doMove(d, null)}>根目录</button>
              {folders.map((f) => (
                <button key={f.id} type="button" onClick={() => doMove(d, f.id)}>
                  {"　".repeat(depthOf(folders, f.id))}{f.name}
                </button>
              ))}
            </div>
          ) : null}
          {d.role === "owner" ? (
            <button
              type="button"
              onClick={() => {
                setDocMenu(null);
                setMoveDoc({ id: d.id, title: d.title });
              }}
            >
              📚 移入知识库
            </button>
          ) : null}
          <a href={api.exportUrl(d.id)} onClick={() => setDocMenu(null)}>⬇ 导出</a>
          <button type="button" className="danger" onClick={() => doDelete(d)}>🗑 删除</button>
        </SideMenu>
      ) : null}
    </div>
  );

  const connText = "云端连接失败,显示缓存列表";

  const recentAt = (id: number): Date | null => {
    const at = readRecent().find((r) => r.id === id)?.at;
    return at ? new Date(at) : null;
  };

  /** 各 tab 的文档清单与空态 */
  const tabDocs: DocSummary[] = searching
    ? (tab === "shared" ? shared : tab === "recent" ? recentDocs : tab === "starred" ? starredDocs : mine)
      .filter((d) => d.title.toLowerCase().includes(q) || (d.folderId != null && matchedFolders.has(d.folderId)))
    : tab === "shared" ? shared : tab === "recent" ? recentDocs : tab === "starred" ? starredDocs : mine;
  const emptyHint = searching
    ? "没有匹配的文档"
    : tab === "recent" ? "还没有打开过文档" : tab === "starred" ? "暂无收藏——把鼠标放到文档上点 ☆" : tab === "shared" ? "暂无共享文档" : "暂无文档——点上方按钮,或把 .md 文件拖进侧栏";

  const showTree = tab === "mine" && !searching;
  /** 我管理的知识库里,还在等处理的加入申请总数:「知识库」入口的角标 */
  const pendingReq = pendingKbRequests(kbs);
  /** 我 owner / manager 的文档里,还在等处理的编辑申请总数:「我的文档」入口的角标 */
  const pendingDocReq = pendingDocRequests(mine);

  /* ── 知识库列表模式:侧栏只列「我的知识库」 ── */
  if (kbListMode && !collapsed) {
    const joinedKbs = kbs.filter((k) => k.role != null);
    const navRow = (active: boolean, icon: React.ReactNode, label: string, count: number, onClick: () => void, alert = 0): React.ReactNode => (
      <button type="button" className={`w-navitem ${active ? "active" : ""}`} onClick={onClick}>
        <span className="ico">{icon}</span>
        <span className="lbl">{label}</span>
        {alert > 0 ? <span className="w-nav-alert" title={`${alert} 条知识库加入申请待处理`}>{alert}</span> : null}
        <span className="cnt">{count}</span>
      </button>
    );
    return (
      <aside className={`w-sidebar ${fileOver ? "file-over" : ""}`} data-tour="sidebar">
        {navRow(false, <StackIcon />, "我的文档", mine.length, () => navigate("/docs"), pendingDocReq)}
        {navRow(false, <ClockIcon />, "最近", recentDocs.length, () => {
          navigate("/docs");
          setTimeout(() => window.dispatchEvent(new CustomEvent("velora:docs-tab", { detail: { tab: "recent" } })), 30);
        })}
        {navRow(false, <StarIcon filled={starredDocs.length > 0} />, "收藏", starredDocs.length, () => {
          navigate("/docs");
          setTimeout(() => window.dispatchEvent(new CustomEvent("velora:docs-tab", { detail: { tab: "starred" } })), 30);
        })}
        {navRow(false, <PeopleIcon />, "与我共享", shared.length, () => {
          navigate("/docs");
          setTimeout(() => window.dispatchEvent(new CustomEvent("velora:docs-tab", { detail: { tab: "shared" } })), 30);
        })}
        {navRow(true, <span style={{ fontSize: 13 }}>📚</span>, "知识库", joinedKbs.length, () => navigate("/kb"), pendingReq)}

        <div className="w-navtitle">我的知识库</div>
        <div className="w-kb-side-scroll w-kb-side-kblist">
          {joinedKbs.map((k) => (
            <button key={k.id} type="button" className="w-kb-side-kb" onClick={() => navigate(`/kb/${k.id}`)} title={k.name}>
              <KbIcon icon={k.icon} size={22} />
              <span className="name">{k.name}</span>
              <span className="cnt">{k.docCount}</span>
            </button>
          ))}
          {joinedKbs.length === 0 ? <div className="w-kb-side-empty">还没有知识库 —— 把团队文档收进来试试。</div> : null}
        </div>
        <div className="w-kb-side-foot">
          <button onClick={() => { navigate("/kb"); setTimeout(() => window.dispatchEvent(new Event("velora:new-kb")), 50); }}>
            <span>＋</span>新建知识库
          </button>
        </div>
        <div className="w-side-resizer" onMouseDown={startResize} title="拖拽调整宽度" />
      </aside>
    );
  }

  /* ── 收起态:窄图标条(logo + 常用入口;点击展开) ── */
  if (collapsed) {
    return (
      <aside className="w-sidebar w-sidebar-mini" data-tour="sidebar">
        <div className="w-mini-brand" title="Velora"><span className="logo">V</span></div>
        <div className="w-mini-nav">
          <button
            type="button"
            title={pendingDocReq > 0 ? `我的文档(${pendingDocReq} 条编辑权限申请待处理)` : "我的文档"}
            onClick={() => { setTab("mine"); expandSidebar(); }}
          >
            <StackIcon />
            {pendingDocReq > 0 ? <i className="w-mini-dot" /> : null}
          </button>
          <button type="button" title="最近打开" onClick={() => { setTab("recent"); expandSidebar(); }}><ClockIcon /></button>
          <button type="button" title="收藏" onClick={() => { setTab("starred"); expandSidebar(); }}><StarIcon filled={false} /></button>
          <button type="button" title="与我共享" onClick={() => { setTab("shared"); expandSidebar(); }}><PeopleIcon /></button>
          <button
            type="button"
            title={pendingReq > 0 ? `知识库(${pendingReq} 条加入申请待处理)` : "知识库"}
            onClick={() => { expandSidebar(); navigate("/kb"); }}
          >
            <span style={{ fontSize: 14 }}>📚</span>
            {pendingReq > 0 ? <i className="w-mini-dot" /> : null}
          </button>
        </div>
        <div className="w-mini-actions">
          <button type="button" title="新建文档" onClick={() => void newDoc()}><span className="plus">＋</span></button>
          <label className="w-mini-btn" title="导入本地 Markdown">
            <span>⬆</span>
            <input type="file" accept=".md,.markdown,.txt,.xmind" multiple hidden onChange={(e) => { importFiles(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
        <div className="w-mini-bottom">
          <button type="button" title="展开侧栏" onClick={expandSidebar}><span>»</span></button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      className={`w-sidebar ${fileOver ? "file-over" : ""}`}
      data-tour="sidebar"
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          setFileOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null) setFileOver(false);
      }}
      onDrop={(e) => {
        if (Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          dropImport(e.dataTransfer);
        }
      }}
    >
      {fileOver ? (
        <div className="w-drop-hint">松开导入到{activeFolder ? `「${folders.find((f) => f.id === activeFolder)?.name ?? ""}」` : "根目录"}(支持 .md / .xmind 与图片资产)</div>
      ) : null}
      <button
        type="button"
        className={`w-navitem ${tab === "mine" ? "active" : ""}`}
        onClick={() => {
          setTab("mine");
          setActiveFolder(null);
        }}
      >
        <span className="ico"><StackIcon /></span>
        <span className="lbl">我的文档</span>
        {pendingDocReq > 0 ? <span className="w-nav-alert" title={`${pendingDocReq} 条编辑权限申请待处理`}>{pendingDocReq}</span> : null}
        <span className="cnt">{mine.length}</span>
      </button>
      <button
        type="button"
        className={`w-navitem ${tab === "recent" ? "active" : ""}`}
        onClick={() => {
          setTab("recent");
          setActiveFolder(null); // 切换视图清掉目录过滤,避免残留过滤清空列表
        }}
      >
        <span className="ico"><ClockIcon /></span>
        <span className="lbl">最近</span>
        <span className="cnt">{recentDocs.length}</span>
      </button>
      <button
        type="button"
        className={`w-navitem ${tab === "starred" ? "active" : ""}`}
        onClick={() => {
          setTab("starred");
          setActiveFolder(null);
        }}
      >
        <span className="ico w-navstar"><StarIcon filled={starredDocs.length > 0} /></span>
        <span className="lbl">收藏</span>
        <span className="cnt">{starredDocs.length}</span>
      </button>
      <button
        type="button"
        className={`w-navitem ${tab === "shared" ? "active" : ""}`}
        onClick={() => {
          setTab("shared");
          setActiveFolder(null); // 共享页无目录树,残留过滤曾把列表清空且无法解除
        }}
      >
        <span className="ico"><PeopleIcon /></span>
        <span className="lbl">与我共享</span>
        <span className="cnt">{shared.length}</span>
      </button>
      <button
        type="button"
        className={`w-navitem ${kbListMode ? "active" : ""}`}
        onClick={() => navigate("/kb")}
      >
        <span className="ico"><span style={{ fontSize: 13 }}>📚</span></span>
        <span className="lbl">知识库</span>
        {pendingReq > 0 ? <span className="w-nav-alert" title={`${pendingReq} 条知识库加入申请待处理`}>{pendingReq}</span> : null}
        <span className="cnt">{kbs.filter((k) => k.role != null).length}</span>
      </button>

      {note ? <div className={`w-side-note ${note.tone}`}>{note.text}</div> : null}
      {importing ? <div className="w-side-note">导入中…</div> : null}
      {tab === "mine" ? (
        <div className="w-side-actions">
          <button className="w-btn sm" disabled={busy} title="新建文档(当前目录)" onClick={() => void newDoc()}>＋ 文档</button>
          <button className="w-btn sm" disabled={busy} title="新建思维导图(当前目录)" onClick={() => void newDoc(true)}>＋ 导图</button>
          <button className="w-btn sm" title="新建目录(当前目录下)" onClick={() => void newFolder(searching ? null : activeFolder)}>＋ 目录</button>
          <label className="w-btn sm w-import-btn" title="导入本地 Markdown / XMind 文件(可多选)">
            ⬆ 导入
            <input
              type="file"
              accept=".md,.markdown,.txt,.xmind"
              multiple
              hidden
              onChange={(e) => {
                importFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      ) : null}

      <div className="w-side-scroll">
        {editing?.kind === "newFolder" && editing.parentId === null ? (
          <InlineNameInput
            value={editing.value}
            onChange={(v) => setEditing({ kind: "newFolder", parentId: null, value: v })}
            onCommit={commitEdit}
            onCancel={() => setEditing(null)}
            placeholder="新目录名"
          />
        ) : null}
        {searching ? (
          <div className="w-navtitle">{`搜索「${query.trim()}」· ${tabDocs.length} 篇`}</div>
        ) : showTree ? (
          <>
            <div className="w-navtitle">云端空间</div>
            <div
              className={`w-navitem ${activeFolder === null ? "active" : ""} ${dragOver === "root" ? "over" : ""}`}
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
              <span className="ico"><FolderIcon /></span>
              <span className="lbl">全部文档</span>
              <span className="cnt">{mine.length}</span>
            </div>
            <div className="w-side-tree">{(childrenOf.get(null) ?? []).map((f) => folderRow(f, 0))}</div>
          </>
        ) : (
          <div className="w-navtitle">
            {tab === "recent" ? "最近打开(本机)" : tab === "starred" ? "我的收藏" : "共享给我的"}
          </div>
        )}

        <div
          className="w-side-docs"
          onDragOver={(e) => {
            if (tab !== "mine" || activeFolder === null || searching) return;
            e.preventDefault();
            setDragOver("root");
          }}
          onDrop={(e) => {
            if (tab !== "mine" || activeFolder === null || searching) return;
            e.preventDefault();
            void dropInto(null, e.dataTransfer.getData("text/velora"));
          }}
        >
          {(showTree ? tabDocs.filter((d) => d.folderId == null) : tabDocs).map((d) =>
            docRow(d, tab === "recent" ? relTime(recentAt(d.id)) : undefined),
          )}
          {searching && tabDocs.length === 0 ? (
            <div className="w-side-empty">
              未找到「{query.trim()}」相关文档
              <button
                type="button"
                className="w-btn sm"
                style={{ marginTop: 8 }}
                onClick={() => {
                  // 清除搜索通过父组件的 query state 实现,这里通过事件通知
                  const input = document.querySelector(".w-search input") as HTMLInputElement | null;
                  if (input) {
                    input.value = "";
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                  }
                }}
              >
                清除搜索
              </button>
            </div>
          ) : tabDocs.length === 0 && (!showTree || folders.length === 0) ? (
            <div className="w-side-empty">{emptyHint}</div>
          ) : null}
        </div>
      </div>

      <div className="w-side-bottom">
        {offline ? (
          <div className="conn off">
            <span className="dot">●</span>
            <span>{connText}</span>
          </div>
        ) : null}
        <button
          type="button"
          className="w-side-dl"
          title="macOS 安装包(附首次安装说明)"
          onClick={() => setDlOpen(true)}
        >
          <span>⬇ 下载桌面端</span>
          <span className="m">macOS · 安装必读</span>
        </button>
      </div>

      {dlOpen ? (
        <div className="w-rev-overlay" onClick={(e) => e.target === e.currentTarget && setDlOpen(false)}>
          <div className="w-export-pop" style={{ width: 470 }}>
            <div className="w-rev-head">
              <h3>下载桌面端</h3>
              <button className="w-noperm-close" title="关闭" onClick={() => setDlOpen(false)}>✕</button>
            </div>
            <div className="w-dl-steps">
              <p className="meta">macOS 版 · 与云端同一排版引擎,本地文件编辑 + 一键上云协同。</p>
              <div className="step">
                <b>① 下载安装包</b>
                <a className="w-btn sm primary" style={{ marginLeft: 10 }} href="/downloads/Velora.dmg" onClick={() => setTimeout(() => setDlOpen(false), 400)}>下载 Velora.dmg(约 9MB)</a>
              </div>
              <div className="step">
                <b>② 首次打开(二选一)</b>
                <p>把 dmg 里的 <code>Velora.app</code> 拖入「应用程序」,然后:</p>
                <p><b>方式 A(简单)</b>:在应用程序里 <b>右键 Velora → 打开 → 再点「打开」</b>(仅首次)。</p>
                <p><b>方式 B(终端)</b>:粘贴执行,解除 macOS 隔离标记:</p>
                <div className="w-dl-cmd">
                  <code id="velora-xattr-cmd">xattr -dr com.apple.quarantine /Applications/Velora.app</code>
                  <button
                    type="button"
                    className="w-btn sm"
                    onClick={() => {
                      const cmd = document.getElementById("velora-xattr-cmd")?.textContent ?? "";
                      void copyText(cmd);
                    }}
                  >复制</button>
                </div>
              </div>
              <p className="meta" style={{ marginTop: 6 }}>说明:应用未经 Apple 商店分发,Gatekeeper 会提示「已损坏」——文件本身完好,上述操作即放行。dmg 内也附有《README-安装必读.txt》。</p>
            </div>
          </div>
        </div>
      ) : null}
      <div className="w-side-resizer" onMouseDown={startResize} title="拖拽调整宽度" />

      {moveDoc ? (
        <MoveToKbDialog
          doc={moveDoc}
          onClose={() => setMoveDoc(null)}
          onMoved={() => {
            setMoveDoc(null);
            reload();
          }}
        />
      ) : null}
    </aside>
  );
}

/** 目录深度(移动子菜单缩进用) */
function depthOf(folders: Folder[], id: number): number {
  let depth = 0;
  let cur = folders.find((f) => f.id === id)?.parentId ?? null;
  while (cur !== null) {
    depth += 1;
    cur = folders.find((f) => f.id === cur)?.parentId ?? null;
  }
  return depth;
}
