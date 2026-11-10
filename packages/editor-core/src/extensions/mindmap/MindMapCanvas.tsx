/// <reference path="./smm.d.ts" />
/**
 * MindMapCanvas —— simple-mind-map 的 React 封装(按需加载,首屏不背 ~600KB)。
 * preview:只读缩略(无工具栏、不响应指针);否则为完整编辑器 + 工具栏。
 * onChange 只在「内容真的变了」时触发:smm 初始化补 uid 等运行态差异不算编辑(防幽灵提交)。
 * 节点工具箱:悬停/选中节点右上角浮现(评论角标同款覆盖层定位),就近操作不必够顶部工具栏。
 * 快捷键:smm 内置编辑键之外,补折叠/展开/缩放/重做/Enter 编辑等(注册进 keyCommand,编辑文字时自动让位)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SmmInstance, SmmNode } from "simple-mind-map";
import { fromEditorData, MIND_LAYOUTS, plainText, type MindDoc, type MindNode } from "./model";
import { exportXmind, importXmind } from "./xmind";
import { XMIND_MARKER_PICKER, xmindIconList, xmindMarkerSvg } from "./icons";

type MindMapCtor = new (opts: Record<string, unknown>) => SmmInstance;

let smmPromise: Promise<MindMapCtor> | null = null;
/** 加载引擎并注册插件(进程内一次) */
export function loadMindMapEngine(): Promise<MindMapCtor> {
  smmPromise ??= (async () => {
    const [core, drag, select, keyNav, exp] = await Promise.all([
      import("simple-mind-map"),
      import("simple-mind-map/src/plugins/Drag.js"),
      import("simple-mind-map/src/plugins/Select.js"),
      import("simple-mind-map/src/plugins/KeyboardNavigation.js"),
      import("simple-mind-map/src/plugins/Export.js"),
    ]);
    const MindMap = core.default;
    for (const p of [drag, select, keyNav, exp]) MindMap.usePlugin(p.default);
    return MindMap as unknown as MindMapCtor;
  })();
  return smmPromise;
}

export type SaveFileFn = (data: Uint8Array, suggestedName: string, mime: string) => Promise<void>;

/** 浏览器下载兜底(桌面端由宿主注入原生保存对话框) */
export const browserSaveFile: SaveFileFn = async (data, name, mime) => {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function dataUrlToBytes(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function collectIcons(n: MindNode, out: Set<string>): Set<string> {
  for (const i of n.data.icon ?? []) out.add(i);
  n.children.forEach((c) => collectIcons(c, out));
  return out;
}

/** 内容指纹:忽略 uid(smm 会给缺 uid 的节点补齐,不是用户编辑) */
function contentKey(doc: MindDoc): string {
  const strip = (n: MindNode): unknown => {
    const { uid: _uid, ...data } = n.data;
    return { data, children: n.children.map(strip) };
  };
  return JSON.stringify({ l: doc.layout, r: strip(doc.root), t: doc.theme ?? null });
}

function safeName(s: string): string {
  return (s.replace(/<[^>]+>/g, "").replace(/[\\/:*?"<>|\n\r]+/g, " ").trim() || "思维导图").slice(0, 80);
}

export interface MindMapCanvasProps {
  doc: MindDoc;
  readonly: boolean;
  /** 只读缩略图模式(文档内嵌预览) */
  preview?: boolean;
  onChange?: (doc: MindDoc) => void;
  /** 显示「完成」按钮 */
  onClose?: () => void;
  /** 他人正在编辑(只读原因提示) */
  lockedBy?: string | null;
  saveFile?: SaveFileFn;
  /** 原 .xmind 字节:导出时复用其资源/元数据 */
  xmindBase?: Uint8Array | null;
  /** 导入 XMind 后回传原字节(宿主可持久化为导出底板) */
  onImported?: (bytes: Uint8Array) => void;
  title?: string;
  /** 额外工具栏按钮(宿主自定义,如「保存」) */
  extraActions?: React.ReactNode;
  /** 节点评论角标:uid → 数量;mismatch 由宿主以负数标记(渲染置灰) */
  badges?: Record<string, number>;
  /** 点角标回调(缺省仅居中该节点) */
  onBadgeClick?: (uid: string) => void;
  /** 侧栏点卡后居中高亮该节点 */
  focusUid?: string | null;
  /** 提供时节点工具箱与工具栏出现「评论」(单节点) */
  onNodeComment?: (n: { uid: string; text: string }) => void;
  /** 画布内部 API:宿主评论流程需要落盘 uid */
  apiRef?: { current: { currentDoc(): unknown; commitUids(): void } | null };
}

type Panel = null | "note" | "link" | "marker" | "export" | "help" | "search";

/** 平台判定:快捷键标注 Mac 用 ⌘/⇧,Win/Linux 用 Ctrl/Shift */
const IS_MAC = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);
const SC = (mac: string, win: string): string => (IS_MAC ? mac : win);

function Btn({ title, onClick, disabled, children, on }: {
  title: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; on?: boolean;
}): React.ReactNode {
  return (
    // 不抢焦点:smm 新建节点后异步聚焦文本框,按钮若持焦点,紧跟的回车会再触发一次点击
    <button
      type="button"
      className={`vl-mm-btn ${on ? "on" : ""}`}
      title={title}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** 节点工具箱定位(与评论角标同思路:DOM 覆盖层对准节点 <g> 的屏幕矩形) */
type ToolboxRect = { x: number; y: number };

export function MindMapCanvas(props: MindMapCanvasProps): React.ReactNode {
  const { doc, readonly, preview = false } = props;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const mmRef = useRef<SmmInstance | null>(null);
  const docRef = useRef<MindDoc>(doc);
  const keyRef = useRef(contentKey(doc));
  const propsRef = useRef(props);
  propsRef.current = props;
  const baseRef = useRef<Uint8Array | null>(props.xmindBase ?? null);
  const [ready, setReady] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [active, setActive] = useState<SmmNode[]>([]);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [layout, setLayout] = useState(doc.layout);
  const [panel, setPanel] = useState<Panel>(null);
  /** 节点搜索:关键字 + 命中 uid 列表(按先序,不含根) */
  const [searchText, setSearchText] = useState("");
  const searchHits = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return [] as { uid: string; text: string }[];
    const out: { uid: string; text: string }[] = [];
    const walk = (n: SmmNode): void => {
      const text = plainText(String(n.getData("text") ?? ""));
      const uid = String(n.getData("uid") ?? "");
      if (uid && text.toLowerCase().includes(q)) out.push({ uid, text });
      for (const c of (n.nodeData.children ?? []) as SmmNode[]) walk(c);
    };
    if (mmRef.current?.renderer?.root) walk(mmRef.current.renderer.root as SmmNode);
    return out.slice(0, 100);
  }, [searchText, ready]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // 节点工具箱:悬停或单选节点时出现在节点右上角
  const [toolboxNode, setToolboxNode] = useState<SmmNode | null>(null);
  const [toolboxRect, setToolboxRect] = useState<ToolboxRect | null>(null);

  useEffect(() => {
    baseRef.current = props.xmindBase ?? baseRef.current;
  }, [props.xmindBase]);

  // 创建实例(容器就绪才建;卸载销毁)
  useEffect(() => {
    if (!el) return;
    let disposed = false;
    let mm: SmmInstance | null = null;
    const initial = docRef.current;
    loadMindMapEngine()
      .then((MindMap) => {
        if (disposed) return;
        mm = new MindMap({
          el,
          data: structuredClone(initial.root),
          layout: initial.layout,
          theme: initial.theme?.template ?? "default",
          themeConfig: initial.theme?.config ?? {},
          readonly: readonly || preview,
          fit: true,
          iconList: xmindIconList(collectIcons(initial.root, new Set())),
          textAutoWrapWidth: 360,
          defaultInsertSecondLevelNodeText: "分支主题",
          defaultInsertBelowSecondLevelNodeText: "子主题",
          disableMouseWheelZoom: preview,
          mousewheelAction: "move",
          enableShortcutOnlyWhenMouseInSvg: true,
          maxHistoryCount: 200,
          // 选中节点后直接敲字母/数字/中文即进入编辑(XMind 习惯);首个按键只用于唤起输入框
          enableAutoEnterTextEditWhenKeydown: !readonly && !preview,
          // 只读画布双击/F2/打字都不许编辑
          beforeTextEdit: (): boolean => !(propsRef.current.readonly || propsRef.current.preview),
        });
        mmRef.current = mm;
        const push = (): void => {
          const cur = mmRef.current;
          if (!cur || propsRef.current.readonly || propsRef.current.preview) return;
          const next = fromEditorData(cur.getData(true) as Parameters<typeof fromEditorData>[0], docRef.current);
          const key = contentKey(next);
          if (key === keyRef.current) return;
          keyRef.current = key;
          docRef.current = next;
          propsRef.current.onChange?.(next);
        };
        mm.on("data_change", push);
        // 切换布局不进 smm 历史、不发 data_change
        mm.on("layout_change", (...args: unknown[]) => {
          setLayout(String(args[0]));
          push();
        });
        mm.on("node_active", (...args: unknown[]) => setActive([...((args[1] as SmmNode[]) ?? [])]));
        mm.on("back_forward", (...args: unknown[]) => {
          const [index, len] = args as [number, number];
          setHist({ undo: index > 0, redo: index < len - 1 });
        });
        setReady(true);
      })
      .catch((e: unknown) => setLoadErr(e instanceof Error ? e.message : String(e)));
    // 容器被隐藏(display:none)时尺寸为 0,smm 的 resize 会抛错
    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) mmRef.current?.resize();
    });
    ro.observe(el);
    return () => {
      disposed = true;
      ro.disconnect();
      mm?.destroy();
      mmRef.current = null;
      setReady(false);
    };
    // readonly/preview 变化走 setMode,不重建实例
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el]);

  useEffect(() => {
    mmRef.current?.setMode(readonly || preview ? "readonly" : "edit");
  }, [readonly, preview, ready]);

  // 外部更新(远端同步/回滚):内容不同才灌入,保留撤销栈
  useEffect(() => {
    const key = contentKey(doc);
    if (key === keyRef.current) {
      docRef.current = { ...doc };
      return;
    }
    keyRef.current = key;
    docRef.current = doc;
    const mm = mmRef.current;
    if (!mm) return;
    mm.updateConfig?.({ iconList: xmindIconList(collectIcons(doc.root, new Set())) });
    if (mm.opt.layout !== doc.layout) mm.setLayout(doc.layout);
    mm.updateData(structuredClone(doc.root));
  }, [doc]);

  const exec = useCallback((cmd: string, ...args: unknown[]) => mmRef.current?.execCommand(cmd, ...args), []);
  const single = active.length === 1 ? active[0] : null;
  const nodeUid = (n: SmmNode | null): string | null => {
    const uid = n ? String(n.getData("uid") ?? "") : "";
    return uid || null;
  };

  // ── 折叠/展开 ─────────────────────────────
  // 只读模式 execCommand 不入历史不发 data_change,折叠纯视图;
  // 编辑模式折叠状态进历史、随 contentKey 落盘(重开画布保持所见)
  const expandAll = useCallback((): void => exec("EXPAND_ALL"), [exec]);
  const collapseAll = useCallback((): void => {
    exec("UNEXPAND_ALL", true);
    mmRef.current?.view.fit();
  }, [exec]);
  const toggleNodeExpand = useCallback((n: SmmNode): void => {
    exec("SET_NODE_EXPAND", n, n.getData("expand") === false);
  }, [exec]);

  // ── 节点工具箱(悬停浮现;单选常驻,跟随选中节点) ──
  // 离开节点不立即隐藏:指针从节点移向右上角工具箱要穿过空隙,延迟 250ms 且悬停工具箱即取消
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toolboxHoverRef = useRef(false);
  useEffect(() => {
    const mm = mmRef.current;
    if (!ready || !mm || preview) return;
    const pick = (n: unknown): SmmNode | null => (n && (n as SmmNode).group ? (n as SmmNode) : null);
    const clearHide = (): void => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    };
    const onEnter = (n: unknown): void => {
      clearHide();
      setToolboxNode(pick(n));
    };
    const onLeave = (): void => {
      if (single) return; // 选中节点常驻
      clearHide();
      hideTimerRef.current = setTimeout(() => {
        if (!toolboxHoverRef.current) setToolboxNode(null);
      }, 250);
    };
    mm.on("node_mouseenter", onEnter);
    mm.on("node_mouseleave", onLeave);
    return () => {
      clearHide();
      mm.off("node_mouseenter", onEnter);
      mm.off("node_mouseleave", onLeave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, preview, single]);

  // 工具箱跟随:单选节点时显示(悬停的优先级低,选中是更明确的意图)
  const toolboxTarget = single ?? toolboxNode;
  // 非编辑画布只给「评论」工具箱;无评论能力的只读画布不显示
  const toolboxHasComment = !!props.onNodeComment;
  useEffect(() => {
    if (!ready || !toolboxTarget || !toolboxHasComment) {
      setToolboxRect(null);
      return;
    }
    const compute = (): void => {
      const host = el;
      const g = toolboxTarget.group?.node;
      if (!host || !g) return setToolboxRect(null);
      const r = g.getBoundingClientRect();
      if (r.width === 0) return setToolboxRect(null);
      const hostRect = host.getBoundingClientRect();
      setToolboxRect({ x: r.right - hostRect.left - 8, y: r.top - hostRect.top - 10 });
    };
    compute();
    const timer = setInterval(compute, 400);
    const ro = new ResizeObserver(compute);
    if (el) ro.observe(el);
    return () => {
      clearInterval(timer);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolboxTarget, ready, toolboxHasComment, el]);

  const toolboxComment = (): void => {
    const n = toolboxTarget;
    const uid = nodeUid(n);
    if (!n || !uid) return;
    if (!readonly && !preview) commitUids();
    props.onNodeComment?.({ uid, text: plainText(String(n.getData("text") ?? "")) });
  };

  // ── 快捷键(smm keyCommand:鼠标在画布内才响应;文本编辑时 save/restore 自动让位)──
  // 与内置并存的键:⌘M/⇧⌘M/⌘0/⌘=/⌘-/⇧⌘Z/Spacebar。
  // Enter(插同级)/Tab(插子级)/Del//(单节点折叠)/⌘Z/⌘Y/F2/方向键 是 smm 内置,不重注册避免双触发。
  // Shift+Tab 内置是「插入父节点」——选中节点与父节点间凭空插一个新节点,极易误触且不可预期,
  // 改绑为展开/折叠选中节点(与工具箱按钮一致);原行为如需可用 Ctrl+g 之外自行重绑。
  useEffect(() => {
    const mm = mmRef.current;
    if (!ready || !mm || preview) return;
    const inEdit = (): boolean => mm.renderer.textEdit.isShowTextEdit();
    const editNode = (): void => {
      if (propsRef.current.readonly) return;
      const n = mm.renderer.activeNodeList[0];
      if (n) void mm.renderer.textEdit.show({ node: n });
    };
    const toggleActiveExpand = (): void => {
      for (const n of mm.renderer.activeNodeList) {
        if (!n.isRoot && (n.nodeData.children?.length ?? 0) > 0) toggleNodeExpand(n);
      }
    };
    // 顶掉内置「插入父节点」:不传 fn 的 removeShortcut 会清空该键的全部处理器
    mm.keyCommand.removeShortcut("Shift+Tab");
    mm.keyCommand.addShortcut("Shift+Tab", toggleActiveExpand);
    const defs: [string, () => void][] = [
      ["Control+m", collapseAll],
      ["Control+Shift+m", expandAll],
      ["Control+0", (): void => mm.view.fit()],
      ["Control+=", (): void => mm.view.enlarge()],
      ["Control+-", (): void => mm.view.narrow()],
      ["Control+Shift+z", (): void => mm.execCommand("FORWARD")],
      ["Spacebar", editNode],
    ];
    const bound: [string, () => void][] = defs.map(([key, fn]) => {
      // 包一层 inEdit 守卫:smm 对自定义键不做「编辑中让位」(只对内置键 save/restore)
      const wrapped = (): void => {
        if (inEdit()) return;
        fn();
      };
      mm.keyCommand.addShortcut(key, wrapped);
      return [key, wrapped];
    });
    return () => {
      // 必须传 fn:不传会把同 key 的 smm 内置处理函数一并删掉(Shift+Tab 本就是有意顶掉的,恢复交给实例销毁)
      for (const [key, fn] of bound) mm.keyCommand.removeShortcut(key, fn);
      mm.keyCommand.removeShortcut("Shift+Tab", toggleActiveExpand);
    };
  }, [ready, preview, collapseAll, expandAll, toggleNodeExpand]);

  // 侧栏点卡 → 居中并选中该节点
  useEffect(() => {
    if (!props.focusUid || !ready) return;
    const node = mmRef.current?.renderer.findNodeByUid(props.focusUid);
    if (!node) return;
    node.active();
    mmRef.current?.renderer.moveNodeToCenter(node);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focusUid, ready]);

  // 评论角标覆盖层:DOM 绝对定位,按节点 <g> 的屏幕矩形对位
  const [badgeRects, setBadgeRects] = useState<{ uid: string; x: number; y: number; n: number }[]>([]);
  useEffect(() => {
    if (!ready || !props.badges || Object.keys(props.badges).length === 0) {
      setBadgeRects([]);
      return;
    }
    const badges = props.badges;
    const compute = (): void => {
      const host = el;
      const mm = mmRef.current;
      if (!host || !mm || !badges) return;
      const hostRect = host.getBoundingClientRect();
      const out: { uid: string; x: number; y: number; n: number }[] = [];
      for (const [uid, n] of Object.entries(badges)) {
        const node = mm.renderer.findNodeByUid(uid);
        const g = node?.group?.node;
        if (!node || !g) continue;
        const r = g.getBoundingClientRect();
        if (r.width === 0) continue;
        out.push({ uid, x: r.right - hostRect.left - 7, y: r.top - hostRect.top - 7, n });
      }
      setBadgeRects(out);
    };
    compute();
    // 平移/缩放/布局都是瞬时变换,定时重算兜底(角标数量少,开销可忽略)
    const timer = setInterval(compute, 400);
    const ro = new ResizeObserver(compute);
    if (el) ro.observe(el);
    return () => {
      clearInterval(timer);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.badges, ready, el]);

  const canEdit = ready && !readonly && !preview;

  const openPanel = (p: Panel): void => {
    if (panel === p) return setPanel(null);
    if (p === "note") setDraft(String(single?.getData("note") ?? ""));
    if (p === "link") setDraft(String(single?.getData("hyperlink") ?? ""));
    setPanel(p);
  };

  /** 搜索命中项 → 选中并居中 */
  const gotoHit = (uid: string): void => {
    const node = mmRef.current?.renderer.findNodeByUid(uid);
    if (!node) return;
    node.active();
    mmRef.current?.renderer.moveNodeToCenter(node);
  };

  const toggleMarker = (id: string): void => {
    const icon = `xmind_${id}`;
    const fam = id.split("-")[0];
    for (const n of active) {
      const cur = ((n.getData("icon") as string[] | undefined) ?? []).slice();
      const has = cur.includes(icon);
      const next = cur.filter((i) => !i.startsWith(`xmind_${fam}-`));
      if (!has) next.push(icon);
      exec("SET_NODE_ICON", n, next);
    }
  };

  const currentDoc = (): MindDoc => {
    const mm = mmRef.current;
    return mm ? fromEditorData(mm.getData(true) as Parameters<typeof fromEditorData>[0], docRef.current) : docRef.current;
  };

  // uid 是评论锚定前提:smm 运行时补的 uid 平时不落盘(contentKey 忽略 uid),
  // 评论流程先 commitUids 强制提交一次含 uid 的数据
  const commitUids = useCallback((): void => {
    const mm = mmRef.current;
    if (!mm || propsRef.current.readonly || propsRef.current.preview) return;
    const next = fromEditorData(mm.getData(true) as Parameters<typeof fromEditorData>[0], docRef.current);
    keyRef.current = contentKey(next);
    docRef.current = next;
    propsRef.current.onChange?.(next);
  }, []);
  useEffect(() => {
    if (!props.apiRef) return;
    props.apiRef.current = { currentDoc, commitUids };
    return () => {
      if (props.apiRef) props.apiRef.current = null;
    };
  });

  const save = propsRef.current.saveFile ?? browserSaveFile;
  const name = safeName(props.title ?? doc.root.data.text);

  const doExport = async (kind: "xmind" | "png"): Promise<void> => {
    const mm = mmRef.current;
    if (!mm) return;
    setPanel(null);
    setBusy(kind === "xmind" ? "正在导出 XMind…" : "正在导出图片…");
    try {
      const png = (await mm.export("png", false, name).catch(() => null)) as string | null;
      if (kind === "png") {
        if (png) await save(dataUrlToBytes(png), `${name}.png`, "image/png");
        return;
      }
      const bytes = await exportXmind(currentDoc(), {
        base: baseRef.current,
        thumbnail: png ? dataUrlToBytes(png) : null,
        title: name,
      });
      await save(bytes, `${name}.xmind`, "application/vnd.xmind.workbook");
    } finally {
      setBusy(null);
    }
  };

  const doImport = async (file: File): Promise<void> => {
    setBusy("正在导入…");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const next = await importXmind(bytes);
      baseRef.current = bytes;
      const mm = mmRef.current;
      if (mm) {
        mm.updateConfig?.({ iconList: xmindIconList(collectIcons(next.root, new Set())) });
        docRef.current = { ...docRef.current, xmind: next.xmind };
        if (mm.opt.layout !== next.layout) mm.setLayout(next.layout);
        mm.updateData(structuredClone(next.root));
        mm.view.fit();
      }
      propsRef.current.onImported?.(bytes);
    } catch (e) {
      window.alert(`导入失败:${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // Esc 分层:编辑节点文字 → 结束编辑(保留已输入内容);再按 → 关面板/关整层。
  // smm 原生编辑框不支持 Esc 结束(只有 Enter/Tab/点空白),这里补上。
  useEffect(() => {
    if (preview) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      const mm = mmRef.current;
      if (mm?.renderer.textEdit.isShowTextEdit()) {
        e.stopPropagation();
        mm.renderer.textEdit.hideEditTextBox();
        return;
      }
      if (!props.onClose) return;
      if (panel) return setPanel(null);
      propsRef.current.onClose?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview, props.onClose, panel]);

  // ⌘F / Ctrl+F 打开节点搜索(画布内接管,避免触发浏览器查找)
  useEffect(() => {
    if (preview) return;
    const onFind = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "f") return;
      e.preventDefault();
      e.stopPropagation();
      setPanel("search");
    };
    window.addEventListener("keydown", onFind, true);
    return () => window.removeEventListener("keydown", onFind, true);
  }, [preview]);

  if (preview) {
    return (
      <div className="vl-mm-canvas is-preview" ref={setEl}>
        {loadErr ? <div className="vl-mm-msg">导图引擎加载失败:{loadErr}</div> : null}
      </div>
    );
  }

  // 节点工具箱按钮组(悬停/选中节点时出现)
  const toolbox = toolboxTarget && toolboxRect && toolboxHasComment ? (
    <div
      className="vl-mm-toolbox"
      style={{ left: toolboxRect.x, top: toolboxRect.y }}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={() => { toolboxHoverRef.current = true; }}
      onMouseLeave={() => {
        toolboxHoverRef.current = false;
        if (!single) setToolboxNode(null);
      }}
    >
      {props.onNodeComment ? (
        <button
          type="button"
          className="vl-mm-toolbox-btn"
          title="评论该节点"
          disabled={!nodeUid(toolboxTarget)}
          onClick={toolboxComment}
        >
          💬
        </button>
      ) : null}
      {canEdit && !toolboxTarget.isRoot && (toolboxTarget.nodeData.children?.length ?? 0) > 0 ? (
        <button
          type="button"
          className="vl-mm-toolbox-btn"
          title={`展开/折叠 (${SC("⇧Tab 或 /", "Shift+Tab 或 /")})`}
          onClick={() => toggleNodeExpand(toolboxTarget)}
        >
          {toolboxTarget.getData("expand") === false ? "⊕" : "⊖"}
        </button>
      ) : null}
      {canEdit ? (
        <>
          <button
            type="button"
            className="vl-mm-toolbox-btn"
            title="插入子主题 (Tab)"
            onClick={() => exec("INSERT_CHILD_NODE", toolboxTarget)}
          >
            ＋
          </button>
          <button
            type="button"
            className="vl-mm-toolbox-btn"
            title="删除 (Del)"
            disabled={toolboxTarget.isRoot}
            onClick={() => exec("REMOVE_NODE", toolboxTarget)}
          >
            🗑
          </button>
        </>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="vl-mm-shell">
      <div className="vl-mm-toolbar" onMouseDown={(e) => e.stopPropagation()}>
        {canEdit ? (
          <>
            <Btn title={`插入子主题 (${SC("Tab", "Tab")})`} disabled={!active.length} onClick={() => exec("INSERT_CHILD_NODE")}>子主题 (Tab)</Btn>
            <Btn title={`插入同级主题 (${SC("Enter", "Enter")})`} disabled={!active.length || !!single?.isRoot} onClick={() => exec("INSERT_NODE")}>同级 (Enter)</Btn>
            <Btn title={`删除 (${SC("Del", "Del")})`} disabled={!active.length || !!single?.isRoot} onClick={() => exec("REMOVE_NODE")}>删除 (Del)</Btn>
            <span className="vl-mm-sep" />
            <Btn title="备注" disabled={!single} on={panel === "note"} onClick={() => openPanel("note")}>备注</Btn>
            <Btn title="链接" disabled={!single} on={panel === "link"} onClick={() => openPanel("link")}>链接</Btn>
            <Btn title="标记" disabled={!active.length} on={panel === "marker"} onClick={() => openPanel("marker")}>标记</Btn>
            <span className="vl-mm-sep" />
            <select
              className="vl-mm-select"
              title="布局"
              value={layout}
              onChange={(e) => mmRef.current?.setLayout(e.target.value)}
            >
              {MIND_LAYOUTS.map((l) => (
                <option key={l.value} value={l.value}>{l.label}</option>
              ))}
            </select>
            <Btn title={`撤销 (${SC("⌘Z", "Ctrl+Z")})`} disabled={!hist.undo} onClick={() => exec("BACK")}>↶</Btn>
            <Btn title={`重做 (${SC("⇧⌘Z", "Ctrl+Shift+Z")})`} disabled={!hist.redo} onClick={() => exec("FORWARD")}>↷</Btn>
          </>
        ) : (
          <span className="vl-mm-ro">{props.lockedBy ? `${props.lockedBy} 正在编辑,当前只读` : "只读"}</span>
        )}
        <span className="vl-mm-sep" />
        <Btn title={`全部折叠 (${SC("⌘M", "Ctrl+M")})`} disabled={!ready} onClick={collapseAll}>折叠 ({SC("⌘M", "Ctrl+M")})</Btn>
        <Btn title={`全部展开 (${SC("⇧⌘M", "Ctrl+Shift+M")})`} disabled={!ready} onClick={expandAll}>展开 ({SC("⇧⌘M", "Ctrl+Shift+M")})</Btn>
        <Btn title={`查找节点 (${SC("⌘F", "Ctrl+F")})`} disabled={!ready} on={panel === "search"} onClick={() => openPanel("search")}>查找</Btn>
        <Btn title={`适应画布 (${SC("⌘0", "Ctrl+0")})`} disabled={!ready} onClick={() => mmRef.current?.view.fit()}>适应 ({SC("⌘0", "Ctrl+0")})</Btn>
        <Btn title={`放大 (${SC("⌘=", "Ctrl+=")}) / 缩小 (${SC("⌘-", "Ctrl+-")})`} disabled={!ready} onClick={() => mmRef.current?.view.enlarge()}>＋</Btn>
        <Btn title={`缩小 (${SC("⌘-", "Ctrl+-")})`} disabled={!ready} onClick={() => mmRef.current?.view.narrow()}>－</Btn>
        {props.onNodeComment ? (
          <Btn
            title="评论该节点"
            disabled={!single || !nodeUid(single)}
            onClick={() => {
              const uid = nodeUid(single);
              if (!uid) return;
              if (!readonly && !preview) commitUids();
              props.onNodeComment?.({ uid, text: plainText(String(single?.getData("text") ?? "")) });
            }}
          >
            评论
          </Btn>
        ) : null}
        <span className="vl-mm-grow" />
        {busy ? <span className="vl-mm-busy">{busy}</span> : null}
        {canEdit ? (
          <Btn title="导入 .xmind 替换当前导图(可撤销)" onClick={() => fileRef.current?.click()}>导入 XMind</Btn>
        ) : null}
        <Btn title="导出" disabled={!ready} on={panel === "export"} onClick={() => openPanel("export")}>导出 ▾</Btn>
        <Btn title="快捷键与操作说明" on={panel === "help"} onClick={() => openPanel("help")}>?</Btn>
        {props.extraActions}
        {props.onClose ? (
          <button type="button" className="vl-mm-btn primary" onClick={props.onClose}>完成</button>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept=".xmind"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void doImport(f);
          }}
        />
      </div>

      {panel ? (
        <div className={`vl-mm-panel is-${panel}`} onMouseDown={(e) => e.stopPropagation()}>
          {panel === "help" ? (
            <div className="vl-mm-help">
              <div className="vl-mm-help-title">操作与快捷键</div>
              <table className="vl-mm-help-table">
                <tbody>
                  {[
                    ["选中节点", "单击;多选 " + SC("⌘+点击", "Ctrl+点击")],
                    ["编辑节点文字", "双击 / " + SC("F2", "F2") + " / 空格;选中后直接打字即编辑"],
                    ["结束编辑并保存", "Enter / Tab / " + SC("Esc", "Esc") + "(保留已输入)"],
                    ["插入子主题", SC("Tab", "Tab")],
                    ["插入同级主题", SC("Enter", "Enter")],
                    ["删除节点", SC("Del / ⌫", "Del / Backspace")],
                    ["展开/折叠选中节点", SC("⇧Tab 或 /", "Shift+Tab 或 /")],
                    ["全部折叠 / 全部展开", SC("⌘M / ⇧⌘M", "Ctrl+M / Ctrl+Shift+M")],
                    ["撤销 / 重做", SC("⌘Z / ⇧⌘Z", "Ctrl+Z / Ctrl+Shift+Z")],
                    ["复制 / 剪切 / 粘贴节点", SC("⌘C / ⌘X / ⌘V", "Ctrl+C / Ctrl+X / Ctrl+V")],
                    ["上移 / 下移节点", SC("⌘↑ / ⌘↓", "Ctrl+↑ / Ctrl+↓")],
                    ["全选节点", SC("⌘A", "Ctrl+A")],
                    ["方向键", "在节点间移动(需选中起点)"],
                    ["放大 / 缩小", SC("⌘= / ⌘-", "Ctrl+= / Ctrl+-")],
                    ["适应画布 / 根节点居中", SC("⌘0 / ⌘↵", "Ctrl+0 / Ctrl+Enter")],
                    ["查找节点", SC("⌘F", "Ctrl+F")],
                    ["打开 .xmind 文件", "侧栏「⬆ 导入」或拖入窗口"],
                  ].map(([op, key]) => (
                    <tr key={op}><td>{op}</td><td>{key}</td></tr>
                  ))}
                </tbody>
              </table>
              <div className="vl-mm-help-note">提示:悬停节点右上角有快捷工具条(评论/展开折叠/加子题/删除);快捷键在鼠标移入画布后生效,正在输入文字时自动让位。</div>
            </div>
          ) : panel === "search" ? (
            <>
              <input
                className="vl-mm-input"
                autoFocus
                placeholder="搜索节点文字…"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
              <div className="vl-mm-search-hits">
                {searchText.trim() === "" ? (
                  <div className="vl-mm-search-empty">输入关键字查找节点</div>
                ) : searchHits.length === 0 ? (
                  <div className="vl-mm-search-empty">没有匹配的节点</div>
                ) : (
                  searchHits.map((h) => (
                    <button
                      key={h.uid}
                      type="button"
                      className="vl-mm-search-hit"
                      title={h.text}
                      onClick={() => gotoHit(h.uid)}
                    >
                      {h.text}
                    </button>
                  ))
                )}
              </div>
            </>
          ) : panel === "export" ? (
            <>
              <button type="button" className="vl-mm-menu-item" onClick={() => void doExport("xmind")}>XMind 文件 (.xmind)</button>
              <button type="button" className="vl-mm-menu-item" onClick={() => void doExport("png")}>图片 (.png)</button>
            </>
          ) : panel === "marker" ? (
            XMIND_MARKER_PICKER.map((g) => (
              <div key={g.group} className="vl-mm-marker-row">
                <span className="vl-mm-marker-group">{g.group}</span>
                {g.ids.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="vl-mm-marker"
                    title={id}
                    onClick={() => toggleMarker(id)}
                    dangerouslySetInnerHTML={{ __html: xmindMarkerSvg(id) }}
                  />
                ))}
              </div>
            ))
          ) : (
            <>
              {panel === "note" ? (
                <textarea
                  className="vl-mm-input"
                  rows={5}
                  autoFocus
                  placeholder="备注内容"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              ) : (
                <input
                  className="vl-mm-input"
                  autoFocus
                  placeholder="https://"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              )}
              <div className="vl-mm-panel-actions">
                <button type="button" className="vl-mm-btn" onClick={() => setPanel(null)}>取消</button>
                <button
                  type="button"
                  className="vl-mm-btn primary"
                  onClick={() => {
                    if (!single) return;
                    const v = draft.trim();
                    if (panel === "note") exec("SET_NODE_NOTE", single, v);
                    else if (!v || /^https?:\/\//.test(v)) exec("SET_NODE_HYPERLINK", single, v, "");
                    else return window.alert("链接需以 http:// 或 https:// 开头");
                    setPanel(null);
                  }}
                >
                  确定
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      <div className="vl-mm-canvas" ref={setEl}>
        {loadErr ? <div className="vl-mm-msg">导图引擎加载失败:{loadErr}</div> : null}
        {!ready && !loadErr ? <div className="vl-mm-msg">加载中…</div> : null}
        {toolbox}
        {badgeRects.map((b) => (
          <button
            key={b.uid}
            type="button"
            className={`vl-mm-cmt-badge ${b.n < 0 ? "is-mismatch" : ""}`}
            style={{ left: b.x, top: b.y }}
            title="查看评论"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => {
              const node = mmRef.current?.renderer.findNodeByUid(b.uid);
              if (node) {
                node.active();
                mmRef.current?.renderer.moveNodeToCenter(node);
              }
              props.onBadgeClick?.(b.uid);
            }}
          >
            {Math.abs(b.n)}
          </button>
        ))}
      </div>
    </div>
  );
}
