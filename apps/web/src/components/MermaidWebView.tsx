/**
 * Mermaid Web NodeView:编辑器内实时渲染图表(对齐桌面端体验)。
 * - 查看态:mermaid.render 渲染 SVG;失败显示错误条并可进源码编辑
 * - 编辑态:textarea 改源码,失焦/⌘Enter 提交写回节点属性
 * - 全局串行渲染队列 + 全局唯一 id:大文档几十张图同时挂载时,
 *   并发 render 会互相覆盖临时 DOM(id 撞车)导致大部分图空白
 * - 宽高比缓存(localStorage):渲染前按缓存预留占位高度,文档打开
 *   不再因图逐张弹出而抖动;首次渲染后回填缓存
 * - 点击图放大:直接改 svg 布局宽度(矢量重排,任何倍率清晰),
 *   从当前显示大小连续缩放;拖拽平移、Esc/点背景关闭
 * 图源来自文档节点(非用户 HTML),mermaid loose 模式渲染。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { diagramScale, scalePercent, useDiagramScale, zoomFitWidth } from "../lib/diagramScale";
import { DiagramHint } from "./DiagramHint";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";

/** 全局渲染队列:mermaid.render 一次只跑一张(链式 Promise) */
let renderChain: Promise<unknown> = Promise.resolve();
/** 全局图 id 计数器(跨组件唯一,避免临时 DOM id 冲突) */
let globalSeq = 0;

/** 离屏测量容器:mermaid.render 会往指定容器挂临时测量元素,
 *  默认挂 document.body —— 大文档串行渲染时 body 布局被逐次扰动,
 *  表现为页面左右抖动。固定离屏容器彻底消除。 */
let measureHost: HTMLElement | null = null;
function getMeasureHost(): HTMLElement {
  if (!measureHost || !measureHost.isConnected) {
    measureHost = document.createElement("div");
    measureHost.style.position = "fixed";
    measureHost.style.left = "-99999px";
    measureHost.style.top = "0";
    measureHost.style.width = "2000px";
    document.body.appendChild(measureHost);
  }
  return measureHost;
}

function enqueueRender(task: () => Promise<void>): Promise<void> {
  const next = renderChain.then(task, task);
  renderChain = next.catch(() => {});
  return next;
}

/* ── 宽高比缓存(跨会话):预留占位高度,消除文档打开时的布局抖动 ── */
type AspectMeta = { ar: number; mw: number | null }; // 宽高比、mermaid 内联 max-width(px)
const ASPECT_KEY = "velora-mermaid-aspect";
const aspectCache = new Map<string, AspectMeta>(Object.entries(readCache()));

function readCache(): Record<string, AspectMeta> {
  try {
    return JSON.parse(localStorage.getItem(ASPECT_KEY) ?? "{}") as Record<string, AspectMeta>;
  } catch {
    return {};
  }
}
function saveCache(): void {
  // 容量控制:最多保留 400 条
  const entries = [...aspectCache.entries()].slice(-400);
  try {
    localStorage.setItem(ASPECT_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // 存储满等异常:忽略(只是失去占位缓存)
  }
}
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}
/** 从渲染产物解析宽高比与内联 max-width */
function parseMeta(svg: string): AspectMeta | null {
  const vb = svg.match(/viewBox="([-\d.eE]+) ([-\d.eE]+) ([-\d.eE]+) ([-\d.eE]+)"/);
  if (!vb || !(Number(vb[3]) > 0) || !(Number(vb[4]) > 0)) return null;
  const mwMatch = svg.match(/max-width:\s*([\d.]+)px/);
  return { ar: Number(vb[3]) / Number(vb[4]), mw: mwMatch ? Number(mwMatch[1]) : null };
}

/** 渲染中占位:按缓存的宽高比预留高度(容器宽/内联 max-width 内 contain) */
function DiagramPlaceholder({ source }: { source: string }): React.ReactNode {
  const meta = aspectCache.get(fnv(source)) ?? null;
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !meta) return;
    const avail = (el.parentElement?.clientWidth ?? 0) - 32; // 容器 padding 16×2
    const w = Math.min(avail, meta.mw ?? avail);
    el.style.height = `${Math.max(80, Math.round(w / meta.ar))}px`;
  });
  return (
    <div ref={ref} className="vl-mermaid-placeholder">
      图表渲染中…
    </div>
  );
}

/** 全屏放大:滚轮/按钮直接改 svg 布局宽度(矢量重排,任何倍率清晰、
 *  从当前大小连续缩放);拖拽平移、Esc/点背景关闭 */
function DiagramZoom({ svg: rawSvg, onClose }: { svg: string; onClose: () => void }): React.ReactNode {
  // 字符串级剥掉 mermaid 内联 max-width(如 max-width: 800px):
  // 大屏下初始适配宽常超过它,保留会被钳制 —— 放大无效果
  const svg = useMemo(() => rawSvg.replace(/max-width:[^;"]+;?/g, ""), [rawSvg]);
  const [fittedW, setFittedW] = useState(0); // 初始适配宽
  const [intrinsicW, setIntrinsicW] = useState(0); // 图的原始宽度(viewBox):百分比的真实基准
  const [zoomW, setZoomW] = useState(0);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // svg 变化:解析 viewBox,算初始适配宽(不直接写 svg 内联样式——
  // 重渲染可能重设 innerHTML 导致手工样式丢失;宽度由卡片 React style 承载)
  useEffect(() => {
    const el = cardRef.current?.querySelector("svg");
    if (!el) return;
    const vb = (el.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0)) return;
    setIntrinsicW(vb[2]);
    const fit = zoomFitWidth(vb[2], vb[3], window.innerWidth, window.innerHeight);
    setFittedW(fit);
    setZoomW(fit);
    setTx(0);
    setTy(0);
  }, [svg]);

  const zoomBy = (factor: number): void => {
    setZoomW((w) => Math.round(Math.min(12000, Math.max(120, w * factor))));
  };

  // 滚轮缩放:必须非 passive 才能阻止页面滚动
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const reset = (): void => {
    setZoomW(fittedW);
    setTx(0);
    setTy(0);
  };

  /** 拖拽平移:window 级 mousemove(不依赖 pointer capture,各浏览器行为一致) */
  const startPan = (e: React.MouseEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault(); // 防止拖出文本选区
    const sx = e.clientX;
    const sy = e.clientY;
    const stx = tx;
    const sty = ty;
    const onMove = (ev: MouseEvent): void => {
      setTx(stx + (ev.clientX - sx));
      setTy(sty + (ev.clientY - sy));
    };
    const onUp = (): void => {
      window.removeEventListener("mousemove", onMove);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp, { once: true });
  };

  // 百分比是【相对原图】的真实缩放比。以前相对"适配窗口的宽度":一张 2900px 的图
  // 适配到 1400px 时显示 100%,实际是原图的 48%(线上实测放大层的百分比普遍虚高)
  const realScale = diagramScale(zoomW, intrinsicW || null);
  const pct = scalePercent(realScale) ?? 100;
  const fitScale = scalePercent(diagramScale(fittedW, intrinsicW || null));

  return createPortal(
    <div className="w-zoom-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-zoom-toolbar">
        <button type="button" title="放大" onClick={() => zoomBy(1.25)}>＋</button>
        <button type="button" title="缩小" onClick={() => zoomBy(1 / 1.25)}>－</button>
        <button type="button" title="缩放到适合窗口" onClick={reset}>适应{fitScale != null ? ` ${fitScale}%` : ""}</button>
        <button type="button" title="按原图的像素尺寸显示(100%)" disabled={!intrinsicW} onClick={() => { setZoomW(intrinsicW); setTx(0); setTy(0); }}>
          原始大小
        </button>
        <span className="w-zoom-pct" title="相对原图的缩放比例">{pct}%</span>
        <button type="button" title="关闭 (Esc)" onClick={onClose}>✕</button>
      </div>
      <div ref={stageRef} className="w-zoom-stage" onMouseDown={startPan}>
        {/* 宽度在卡片上由 React style 驱动(svg 以 width:100% 跟随):
            手工写的 svg 内联样式会在重渲染中被重置,导致拖拽时缩放丢失 */}
        <div
          ref={cardRef}
          className="w-zoom-svg"
          style={{ width: zoomW > 0 ? `${zoomW}px` : undefined, transform: `translate(${tx}px, ${ty}px)` }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>,
    document.body,
  );
}

export function MermaidWebView({ node, updateAttributes, editor }: NodeViewProps): React.ReactNode {
  const source = (node.attrs.source as string) ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(source);
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [zoomOpen, setZoomOpen] = useState(false);
  const seqRef = useRef(0);
  const diagramRef = useRef<HTMLDivElement | null>(null);
  // svg 的 ref 镜像:原生监听器闭包里读最新值
  const svgRef = useRef<string | null>(null);
  svgRef.current = svg;

  /** 图在正文里的真实缩放比:缩得读不出来时在下方提示"点击放大" */
  const diagramScaleNow = useDiagramScale(diagramRef);

  // 原生 mousedown 打开放大(不依赖 React 冒泡):
  // PM 对 atom 节点的选中/拖拽手势会在 mousedown 上做文章(首次点击拦截
  // click、已选中节点再按启动拖拽),元素自身的原生监听永远最先执行。
  // 依赖 [busy, error, editing]:diagram div 只在渲染完成分支存在,首渲染
  // 期(占位/错误)ref 为 null、effect 空跑一次就再也不挂——深文档滚动后
  // 图才出现时点击无反应的根因。分支翻转时重挂监听。
  useEffect(() => {
    const el = diagramRef.current;
    if (!el) return;
    const onDown = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      if (!svgRef.current) return;
      e.preventDefault(); // 不让 PM 把这次按下变成节点拖拽
      setZoomOpen(true);
    };
    el.addEventListener("mousedown", onDown);
    return () => el.removeEventListener("mousedown", onDown);
  }, [busy, error, editing]);

  useEffect(() => {
    if (editing) return;
    const seq = ++seqRef.current;
    let cancelled = false;
    setBusy(true);
    void enqueueRender(async () => {
      if (cancelled || seq !== seqRef.current) return;
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "loose" });
        const { svg: out } = await mermaid.render(`mmd-w-${globalSeq++}`, source, getMeasureHost());
        if (cancelled || seq !== seqRef.current) return;
        setSvg(out);
        setError(null);
        // 回填宽高比缓存(下次打开即有稳定占位)
        const meta = parseMeta(out);
        if (meta) {
          aspectCache.set(fnv(source), meta);
          saveCache();
        }
      } catch (e) {
        if (cancelled || seq !== seqRef.current) return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled && seq === seqRef.current) setBusy(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [source, editing]);

  const commit = (): void => {
    setEditing(false);
    if (draft !== source) updateAttributes({ source: draft });
  };

  return (
    <NodeViewWrapper className="vl-mermaid">
      {editing ? (
        <textarea
          className="vl-mermaid-source"
          autoFocus
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(source);
              setEditing(false);
            }
          }}
        />
      ) : error ? (
        <button type="button" className="vl-mermaid-error" onClick={() => { setDraft(source); setEditing(true); }} title="点击编辑源码">
          <span>⚠</span>
          <span>Mermaid 渲染失败:{error}</span>
        </button>
      ) : (
        <div
          ref={diagramRef}
          className="vl-mermaid-diagram"
          title="点击放大(滚轮缩放 / 拖拽平移 / Esc 退出)· 角标按钮编辑源码"
          style={{ cursor: svg ? "zoom-in" : "default" }}
          dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
        >
          {busy && !svg ? <DiagramPlaceholder source={source} /> : null}
        </div>
      )}

      {!editing && !error ? (
        <DiagramHint scale={diagramScaleNow} onEnlarge={() => svgRef.current && setZoomOpen(true)} />
      ) : null}

      {/* 可编辑态才显示角标编辑按钮(hover 出现,与桌面端一致) */}
      {editor.isEditable ? (
        <button
          type="button"
          className="vl-mermaid-edit"
          title="编辑 Mermaid 源码"
          onClick={() => { setDraft(source); setEditing(true); }}
        >
          ✎
        </button>
      ) : null}

      {zoomOpen && svg ? <DiagramZoom svg={svg} onClose={() => setZoomOpen(false)} /> : null}
    </NodeViewWrapper>
  );
}
