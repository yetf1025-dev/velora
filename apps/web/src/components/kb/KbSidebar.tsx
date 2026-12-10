/**
 * 知识库侧栏(进入某个库后替换个人侧栏):
 * 返回 / 库名 + 角色 / 新建文档·目录 / 共享目录树 / 成员·设置。
 * 目录树交互与个人侧栏一致(展开、行内改名、拖拽、⋯ 菜单)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type KbDetail, type KbDoc, type KbFolder } from "../../lib/api";
import { KbIcon, RoleBadge } from "./KbBits";
import { KbSettings } from "./KbSettings";
import { applyNotice } from "../../lib/kbAccess";
import { toast } from "../Toast";
import { FileIcon, FolderIcon, MindmapIcon } from "../icons";
import { SideMenu } from "../SideMenu";

type EditState =
  | { kind: "newFolder"; parentId: number | null; value: string }
  | { kind: "renameFolder"; id: number; value: string }
  | { kind: "renameDoc"; id: number; value: string };

export function KbSidebar({
  kbId,
  currentDocId,
  navigate,
}: {
  kbId: number;
  currentDocId?: number | null;
  navigate: (to: string) => void;
}): React.ReactNode {
  const [detail, setDetail] = useState<KbDetail | null>(null);
  const [folders, setFolders] = useState<KbFolder[]>([]);
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [activeFolder, setActiveFolder] = useState<number | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [menuFolder, setMenuFolder] = useState<number | null>(null);
  const [menuDoc, setMenuDoc] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | "root" | null>(null);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"info" | "members" | "advanced">("members");
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 「⋯」触发按钮,按 id 存:弹出菜单按它的屏幕坐标定位(见 SideMenu) */
  const docMoreRefs = useRef(new Map<number, HTMLButtonElement>());
  const folderMenuRefs = useRef(new Map<number, HTMLButtonElement>());

  const showNote = (text: string, tone: "ok" | "err" = "ok"): void => {
    setNote({ text, tone });
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 3500);
  };

  const reload = useCallback((): void => {
    api.getKb(kbId)
      .then((d) => {
        setDetail(d);
        setErr(null);
        setApplied(d.applied);
        if (d.role == null) return;
        void Promise.all([api.listKbFolders(kbId), api.listKbDocs(kbId)])
          .then(([f, ds]) => {
            setFolders(f.folders);
            setDocs(ds.docs);
          })
          .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [kbId]);

  useEffect(() => {
    reload();
    const onChanged = (): void => reload();
    const onSettings = (e: Event): void => {
      const d = (e as CustomEvent<{ kbId: number; tab?: "info" | "members" | "advanced" }>).detail;
      if (d?.kbId !== kbId) return;
      setSettingsTab(d.tab ?? "members");
      setSettingsOpen(true);
    };
    window.addEventListener("velora:docs-changed", onChanged);
    window.addEventListener("velora:kb-changed", onChanged);
    window.addEventListener("velora:kb-settings-open", onSettings);
    return () => {
      window.removeEventListener("velora:docs-changed", onChanged);
      window.removeEventListener("velora:kb-changed", onChanged);
      window.removeEventListener("velora:kb-settings-open", onSettings);
    };
  }, [kbId, reload]);

  // 点主区的目录卡片 → 侧栏展开到该目录
  useEffect(() => {
    const onFocus = (e: Event): void => {
      const d = (e as CustomEvent<{ kbId: number; folderId: number }>).detail;
      if (d?.kbId !== kbId) return;
      if (d.folderId === -1) {
        setActiveFolder(null);
        return;
      }
      setActiveFolder(d.folderId);
      const byId = new Map(folders.map((f) => [f.id, f]));
      const chain: number[] = [];
      let cur = byId.get(d.folderId);
      while (cur) {
        chain.unshift(cur.id);
        cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
      }
      setExpanded((prev) => new Set([...prev, ...chain]));
    };
    window.addEventListener("velora:kb-focus-folder", onFocus);
    return () => window.removeEventListener("velora:kb-focus-folder", onFocus);
  }, [folders, kbId]);

  // 当前打开的文档 → 展开其目录链
  useEffect(() => {
    if (currentDocId == null) return;
    const d = docs.find((x) => x.id === currentDocId);
    if (!d || d.kbFolderId == null) return;
    const byId = new Map(folders.map((f) => [f.id, f]));
    const chain: number[] = [];
    let cur = byId.get(d.kbFolderId);
    while (cur) {
      chain.unshift(cur.id);
      cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
    }
    setExpanded((prev) => new Set([...prev, ...chain]));
  }, [currentDocId, docs, folders]);

  // 点外部关闭 ⋯ 菜单
  useEffect(() => {
    if (menuFolder == null && menuDoc == null) return;
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Element | null;
      if (t?.closest(".w-side-folder-pop") || t?.closest(".w-side-doc-pop") || t?.closest(".w-side-folder-menu") || t?.closest(".w-side-doc-more")) return;
      setMenuFolder(null);
      setMenuDoc(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuFolder, menuDoc]);

  const role = detail?.role ?? null;
  const canEdit = role != null && role !== "reader";
  const canManage = role === "owner" || role === "manager";

  const childrenOf = useMemo(() => {
    const m = new Map<number | null, KbFolder[]>();
    for (const f of folders) {
      const list = m.get(f.parentId) ?? [];
      list.push(f);
      m.set(f.parentId, list);
    }
    for (const list of m.values()) list.sort((a, b) => a.name.localeCompare(b.name, "zh"));
    return m;
  }, [folders]);

  const countIn = useCallback(
    (folderId: number): number => {
      let n = docs.filter((d) => d.kbFolderId === folderId).length;
      for (const c of childrenOf.get(folderId) ?? []) n += countIn(c.id);
      return n;
    },
    [childrenOf, docs],
  );

  const newDoc = useCallback((): void => {
    if (busy || !canEdit) return;
    setBusy(true);
    api.createDoc("# 未命名文档\n\n", "未命名文档", null, kbId, activeFolder)
      .then((r) => {
        window.dispatchEvent(new Event("velora:docs-changed"));
        navigate(`/doc/${r.id}`);
        reload();
      })
      .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"))
      .finally(() => setBusy(false));
  }, [activeFolder, busy, canEdit, kbId, navigate, reload]);

  const newFolder = (parentId: number | null): void => {
    setEditing({ kind: "newFolder", parentId, value: "" });
  };

  const commitEdit = (): void => {
    const cur = editing;
    if (!cur) return;
    setEditing(null);
    const value = cur.value.trim();
    if (!value) return;
    if (cur.kind === "newFolder") {
      api.createKbFolder(kbId, value, cur.parentId)
        .then(() => {
          if (cur.parentId != null) setExpanded((s) => new Set(s).add(cur.parentId!));
          reload();
        })
        .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
    } else if (cur.kind === "renameFolder") {
      const old = folders.find((f) => f.id === cur.id)?.name;
      if (old === value) return;
      api.renameKbFolder(kbId, cur.id, value).then(reload).catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
    } else {
      const old = docs.find((d) => d.id === cur.id)?.title;
      if (old === value) return;
      api.renameDoc(cur.id, value)
        .then(() => {
          window.dispatchEvent(new Event("velora:docs-changed"));
          reload();
        })
        .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
    }
  };

  const deleteFolder = (f: KbFolder): void => {
    setMenuFolder(null);
    if (!window.confirm(`删除目录「${f.name}」?(仅空目录可删)`)) return;
    api.deleteKbFolder(kbId, f.id)
      .then(() => {
        if (activeFolder === f.id) setActiveFolder(null);
        reload();
      })
      .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
  };

  const deleteDoc = (d: KbDoc): void => {
    setMenuDoc(null);
    if (!window.confirm(`删除文档「${d.title}」?库内所有成员将看不到它。`)) return;
    void api.request(`/api/docs/${d.id}`, { method: "DELETE" })
      .then(() => {
        if (currentDocId === d.id) navigate(`/kb/${kbId}`);
        window.dispatchEvent(new Event("velora:docs-changed"));
        reload();
      })
      .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
  };

  const moveOut = (d: KbDoc): void => {
    setMenuDoc(null);
    if (!window.confirm(`把「${d.title}」移出知识库?移动后回到「我的文档」,只有你可见。`)) return;
    api.moveDocOutOfKb(d.id)
      .then(() => {
        toast("success", "已移出知识库", { detail: "文档回到「我的文档」根目录" });
        window.dispatchEvent(new Event("velora:docs-changed"));
        if (currentDocId === d.id) navigate("/docs");
        reload();
      })
      .catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"));
  };

  const dropInto = async (target: number | null, raw: string): Promise<void> => {
    setDragOver(null);
    const [kind, idStr] = raw.split(":");
    const id = Number(idStr);
    if (!Number.isInteger(id)) return;
    try {
      if (kind === "doc") {
        const d = docs.find((x) => x.id === id);
        if (!d || (d.kbFolderId ?? null) === target) return;
        await api.moveKbDoc(id, target);
      } else if (kind === "folder") {
        if (id === target) return;
        if (target !== null) {
          const all = folders;
          let cur: number | null = target;
          while (cur !== null) {
            if (cur === id) {
              showNote("不能移动到自己的子目录", "err");
              return;
            }
            cur = all.find((f) => f.id === cur)?.parentId ?? null;
          }
        }
        await api.moveKbFolder(kbId, id, target);
      } else return;
      window.dispatchEvent(new Event("velora:docs-changed"));
      reload();
    } catch (e) {
      showNote(e instanceof Error ? e.message : String(e), "err");
    }
  };

  const folderRow = (f: KbFolder, depth: number): React.ReactNode => {
    const isOpen = expanded.has(f.id);
    const isActive = activeFolder === f.id;
    const isOver = dragOver === f.id;
    const kids = childrenOf.get(f.id) ?? [];
    const folderDocs = docs.filter((d) => d.kbFolderId === f.id);
    return (
      <div key={f.id}>
        <div
          className={`w-side-folder ${isActive ? "active" : ""} ${isOver ? "over" : ""}`}
          style={{ paddingLeft: 4 + depth * 16 }}
          draggable={canEdit}
          onDragStart={(e) => e.dataTransfer.setData("text/velora", `folder:${f.id}`)}
          onDragOver={(e) => {
            if (!canEdit) return;
            e.preventDefault();
            setDragOver(f.id);
          }}
          onDragLeave={() => setDragOver((v) => (v === f.id ? null : v))}
          onDrop={(e) => {
            if (!canEdit) return;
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
            onClick={() => {
              setActiveFolder(f.id);
              setExpanded((prev) => {
                const next = new Set(prev);
                if (next.has(f.id)) next.delete(f.id);
                else next.add(f.id);
                return next;
              });
            }}
          >
            <span style={{ display: "inline-block", transform: isOpen ? "rotate(90deg)" : "none", transition: "transform 120ms ease", fontSize: 10 }}>▸</span>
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
              onClick={() => {
                setActiveFolder(f.id);
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(f.id)) next.delete(f.id);
                  else next.add(f.id);
                  return next;
                });
              }}
            >
              <span className="w-side-fico"><FolderIcon open={isOpen} /></span>
              <span className="w-side-folder-label">{f.name}</span>
            </button>
          )}
          <span className="w-side-folder-cnt">{countIn(f.id)}</span>
          {canEdit ? (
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
          ) : null}
          {menuFolder === f.id ? (
            <SideMenu
              getAnchor={() => folderMenuRefs.current.get(f.id) ?? null}
              side="folder"
              onClose={() => setMenuFolder(null)}
            >
              <button type="button" onClick={() => {
                setMenuFolder(null);
                setExpanded((s) => new Set(s).add(f.id));
                newFolder(f.id);
              }}>新建子目录</button>
              <button type="button" onClick={() => {
                setMenuFolder(null);
                setEditing({ kind: "renameFolder", id: f.id, value: f.name });
              }}>重命名</button>
              {canManage ? (
                <button type="button" className="danger" onClick={() => deleteFolder(f)}>删除</button>
              ) : null}
            </SideMenu>
          ) : null}
        </div>
        {isOpen ? (
          <div className="w-side-children" style={{ "--tree-guide-left": `${12 + depth * 16}px` } as React.CSSProperties}>
            {editing?.kind === "newFolder" && editing.parentId === f.id ? (
              <div className="w-inline-edit-row" style={{ paddingLeft: (depth + 1) * 16 }}>
                <span className="ico"><FolderIcon /></span>
                <input
                  className="w-inline-edit"
                  value={editing.value}
                  placeholder="新目录名"
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setEditing({ kind: "newFolder", parentId: f.id, value: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) commitEdit();
                    if (e.key === "Escape") setEditing(null);
                    e.stopPropagation();
                  }}
                  onBlur={commitEdit}
                />
              </div>
            ) : null}
            {kids.map((c) => folderRow(c, depth + 1))}
            {folderDocs.map((d) => docRow(d, depth + 1))}
            {kids.length === 0 && folderDocs.length === 0 && !(editing?.kind === "newFolder" && editing.parentId === f.id) ? (
              <div className="w-kb-side-empty" style={{ paddingLeft: 21 + (depth + 1) * 16 }}>此目录为空</div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  const docRow = (d: KbDoc, depth = 0): React.ReactNode => (
    <div key={d.id} className={`w-side-doc-wrap ${currentDocId === d.id ? "active" : ""}`} style={{ paddingLeft: depth * 16 }}>
      <a
        className="w-side-doc"
        title={d.title}
        href={`#/doc/${d.id}`}
        draggable={canEdit}
        onDragStart={(e) => {
          if (!canEdit) return;
          e.dataTransfer.setData("text/velora", `doc:${d.id}`);
        }}
        onClick={(ev) => {
          ev.preventDefault();
          navigate(`/doc/${d.id}`);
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
        {canEdit ? (
          <span className="w-side-doc-ops">
            <button
              type="button"
              className="w-side-doc-more"
              title="重命名 / 移出 / 删除"
              ref={(el) => {
                if (el) docMoreRefs.current.set(d.id, el);
                else docMoreRefs.current.delete(d.id);
              }}
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setMenuDoc(menuDoc === d.id ? null : d.id);
              }}
            >
              ⋯
            </button>
          </span>
        ) : null}
      </a>
      {menuDoc === d.id ? (
        <SideMenu getAnchor={() => docMoreRefs.current.get(d.id) ?? null} side="doc" onClose={() => setMenuDoc(null)}>
          <button type="button" onClick={() => {
            setMenuDoc(null);
            setEditing({ kind: "renameDoc", id: d.id, value: d.title });
          }}>✎ 重命名</button>
          {canManage ? (
            <>
              <button type="button" onClick={() => moveOut(d)}>↩ 移出知识库</button>
              <button type="button" className="danger" onClick={() => deleteDoc(d)}>🗑 删除</button>
            </>
          ) : null}
        </SideMenu>
      ) : null}
    </div>
  );

  /* ── 异常 / 无权限 ── */
  if (err) {
    return (
      <aside className="w-sidebar">
        <button className="w-kb-back" onClick={() => navigate("/kb")}>← 全部知识库</button>
        <div className="w-kb-side-empty" style={{ marginTop: 12 }}>知识库加载失败:{err}</div>
      </aside>
    );
  }
  if (!detail) {
    return (
      <aside className="w-sidebar">
        <button className="w-kb-back" onClick={() => navigate("/kb")}>← 全部知识库</button>
        <div className="w-kb-side-empty" style={{ marginTop: 12 }}>加载中…</div>
      </aside>
    );
  }
  if (detail.role == null) {
    return (
      <aside className="w-sidebar">
        <button className="w-kb-back" onClick={() => navigate("/kb")}>← 全部知识库</button>
        <div className="w-kb-side-head">
          <KbIcon icon={detail.icon} size={22} />
          <div><div className="name">{detail.name}</div></div>
        </div>
        <div className="w-kb-side-empty">你还不是该知识库的成员。</div>
        <button
          className="w-btn sm primary"
          style={{ margin: "8px 12px" }}
          disabled={applied}
          onClick={() => api.requestKbAccess(kbId).then((r) => {
            setApplied(!r.already);
            const notice = applyNotice(r);
            showNote(notice.detail ? `${notice.title}:${notice.detail}` : notice.title);
            reload();
          }).catch((e) => showNote(e instanceof Error ? e.message : String(e), "err"))}
        >
          {applied ? "已申请,等待管理员" : "申请访问"}
        </button>
        {note ? <div className={`w-kb-side-note ${note.tone}`}>{note.text}</div> : null}
      </aside>
    );
  }

  const rootDocs = docs.filter((d) => d.kbFolderId == null);
  const rootFolders = childrenOf.get(null) ?? [];

  return (
    <aside className="w-sidebar">
      <button className="w-kb-back" onClick={() => navigate("/kb")}>← 全部知识库</button>
      <div className="w-kb-side-head">
        <KbIcon icon={detail.icon} size={22} />
        <div style={{ minWidth: 0 }}>
          <div className="name" title={detail.name}>{detail.name}</div>
          <div className="role"><RoleBadge role={detail.role} /></div>
        </div>
      </div>
      {canEdit ? (
        <div className="w-kb-side-actions">
          <button className="w-btn" disabled={busy} title="在当前目录新建文档" onClick={newDoc}>＋ 文档</button>
          <button className="w-btn" title="在当前目录新建目录" onClick={() => newFolder(activeFolder)}>＋ 目录</button>
        </div>
      ) : null}

      {note ? <div className={`w-kb-side-note ${note.tone}`}>{note.text}</div> : null}

      <div className="w-kb-side-scroll">
        <div className="w-navtitle">目录</div>
        <div
          className={`w-navitem ${activeFolder === null ? "active" : ""} ${dragOver === "root" ? "over" : ""}`}
          onClick={() => setActiveFolder(null)}
          onDragOver={(e) => {
            if (!canEdit) return;
            e.preventDefault();
            setDragOver("root");
          }}
          onDragLeave={() => setDragOver((v) => (v === "root" ? null : v))}
          onDrop={(e) => {
            if (!canEdit) return;
            e.preventDefault();
            void dropInto(null, e.dataTransfer.getData("text/velora"));
          }}
        >
          <span className="ico"><FolderIcon /></span>
          <span className="lbl">库根目录</span>
          <span className="cnt">{rootDocs.length}</span>
        </div>
        <div className="w-side-tree">
          {editing?.kind === "newFolder" && editing.parentId === null ? (
            <div className="w-inline-edit-row">
              <span className="ico"><FolderIcon /></span>
              <input
                className="w-inline-edit"
                value={editing.value}
                placeholder="新目录名"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setEditing({ kind: "newFolder", parentId: null, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) commitEdit();
                  if (e.key === "Escape") setEditing(null);
                  e.stopPropagation();
                }}
                onBlur={commitEdit}
              />
            </div>
          ) : null}
          {rootFolders.map((f) => folderRow(f, 0))}
        </div>

        <div style={{ marginTop: 6 }}>
          {rootDocs.map((d) => docRow(d))}
          {rootDocs.length === 0 && rootFolders.length === 0 ? (
            <div className="w-kb-side-empty">
              还没有内容{canEdit ? " —— 点「＋ 文档」开始写" : ""}
            </div>
          ) : null}
        </div>
      </div>

      <div className="w-kb-side-foot">
        {canManage && detail.pendingRequests > 0 ? (
          <button className="w-kb-side-req" onClick={() => {
            setSettingsTab("members");
            setSettingsOpen(true);
          }}>
            <span>🙋</span>加入申请待处理<span className="m">{detail.pendingRequests}</span>
          </button>
        ) : null}
        <button onClick={() => {
          setSettingsTab("members");
          setSettingsOpen(true);
        }}>
          <span>👥</span>成员<span className="m">{detail.memberCount}</span>
        </button>
        <button onClick={() => {
          setSettingsTab("info");
          setSettingsOpen(true);
        }}>
          <span>⚙</span>{canManage ? "知识库设置" : "知识库信息"}
        </button>
      </div>

      {settingsOpen ? (
        <KbSettings
          kbId={kbId}
          initialTab={settingsTab}
          onClose={() => setSettingsOpen(false)}
          onChanged={() => {
            reload();
            window.dispatchEvent(new Event("velora:kb-changed"));
          }}
          onDeleted={() => navigate("/kb")}
        />
      ) : null}
    </aside>
  );
}
