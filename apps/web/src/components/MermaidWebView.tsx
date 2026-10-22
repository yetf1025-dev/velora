/**
 * Mermaid Web NodeView:编辑器内实时渲染图表(对齐桌面端体验)。
 * - 查看态:mermaid.render 渲染 SVG;失败显示错误条并可进源码编辑
 * - 编辑态:textarea 改源码,失焦/⌘Enter 提交写回节点属性
 * - 全局串行渲染队列 + 全局唯一 id:大文档几十张图同时挂载时,
 *   并发 render 会互相覆盖临时 DOM(id 撞车)导致大部分图空白
 * - 点击图放大(滚轮缩放/拖拽平移/Esc 关闭,桌面端同体验)
 * 图源来自文档节点(非用户 HTML),mermaid loose 模式渲染。
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";

/** 全局渲染队列:mermaid.render 一次只跑一张(链式 Promise) */
let renderChain: Promise<unknown> = Promise.resolve();
/** 全局图 id 计数器(跨组件唯一,避免临时 DOM id 冲突) */
let globalSeq = 0;

function enqueueRender(task: () => Promise<void>): Promise<void> {
  const next = renderChain.then(task, task);
  renderChain = next.catch(() => {});
  return next;
}

/** 全屏放大:滚轮缩放、拖拽平移、Esc/点背景关闭 */
function DiagramZoom({ svg, onClose }: { svg: string; onClose: () => void }): React.ReactNode {
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // 初始适配:mermaid svg 带 width="100%" + 内联 max-width,在内容自适应的
  // 放大卡片里会塌缩成 0(表现为"空白图")。按 viewBox 显式算适配像素宽。
  useEffect(() => {
    const el = cardRef.current?.querySelector("svg");
    if (!el) return;
    const vb = (el.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0)) return;
    el.style.maxWidth = "none";
    const fitW = Math.min(
      window.innerWidth * 0.86,
      (window.innerHeight * 0.8) * (vb[2] / vb[3]),
    );
    el.style.width = `${Math.max(160, Math.round(fitW))}px`;
    el.style.height = "auto";
  }, [svg]);

  // 滚轮缩放:必须非 passive 才能阻止页面滚动
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      setScale((s) => Math.min(8, Math.max(0.2, s * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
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
    setScale(1);
    setTx(0);
    setTy(0);
  };

  return createPortal(
    <div className="w-zoom-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-zoom-toolbar">
        <button type="button" title="放大" onClick={() => setScale((s) => Math.min(8, s * 1.25))}>＋</button>
        <button type="button" title="缩小" onClick={() => setScale((s) => Math.max(0.2, s / 1.25))}>－</button>
        <button type="button" title="重置" onClick={reset}>适应</button>
        <span className="w-zoom-pct">{Math.round(scale * 100)}%</span>
        <button type="button" title="关闭 (Esc)" onClick={onClose}>✕</button>
      </div>
      <div
        ref={stageRef}
        className="w-zoom-stage"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, tx, ty };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          setTx(d.tx + (e.clientX - d.x));
          setTy(d.ty + (e.clientY - d.y));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
      >
        <div
          ref={cardRef}
          className="w-zoom-svg"
          style={{ transform: `translate(${tx}px, ${ty}px) scale(${scale})` }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>,
    document.body,
  );
}

export function MermaidWebView({ node, updateAttributes }: NodeViewProps): React.ReactNode {
  const source = (node.attrs.source as string) ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(source);
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [zoomOpen, setZoomOpen] = useState(false);
  const seqRef = useRef(0);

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
        const { svg: out } = await mermaid.render(`mmd-w-${globalSeq++}`, source);
        if (cancelled || seq !== seqRef.current) return;
        setSvg(out);
        setError(null);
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
          className="vl-mermaid-diagram"
          title="点击放大(滚轮缩放 / 拖拽平移 / Esc 退出)"
          style={{ cursor: svg ? "zoom-in" : "default" }}
          onClick={() => {
            if (svg) setZoomOpen(true);
          }}
          dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
        >
          {busy && !svg ? <span className="w-mermaid-loading">图表渲染中…</span> : null}
        </div>
      )}

      {zoomOpen && svg ? <DiagramZoom svg={svg} onClose={() => setZoomOpen(false)} /> : null}

      {!editing && !error ? (
        <button
          type="button"
          className="vl-mermaid-edit"
          title="编辑 Mermaid 源码"
          onClick={() => {
            setDraft(source);
            setEditing(true);
          }}
        >
          ✎
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}
