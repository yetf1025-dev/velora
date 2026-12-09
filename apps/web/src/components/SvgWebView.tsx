/**
 * SVG 块的 Web NodeView(桌面 SvgView 的去平台版):
 * - 内联 SVG(attrs.source)隔离容器渲染,双击编辑源码写回节点属性
 * - 文件引用(attrs.src)是本地路径语义,Web 端无文件系统 → 占位提示
 * - 画布编辑器(SvgCanvasEditor)暂为桌面专属,Web 双击进源码编辑
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import { createPortal } from "react-dom";
import { AlertTriangle, Code, ZoomIn } from "lucide-react";
import { SvgZoomOverlay } from "@velora/editor-core";
import { useDiagramScale } from "../lib/diagramScale";
import { DiagramHint } from "./DiagramHint";

/**
 * 净化内联 SVG:云端文档的 SVG 可来自任意协作者,渲染前剥除可执行内容。
 * 走 image/svg+xml 解析(保持 SVG 结构与属性大小写不变形),
 * 剔除 script/foreignObject 子树、on* 属性与 javascript: 链接。
 * 解析失败返回 null(渲染为占位错误,而非把源码当 HTML 注入)。
 */
export function sanitizeSvgSource(source: string): string | null {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(source, "image/svg+xml");
  } catch {
    return null;
  }
  if (doc.querySelector("parsererror")) return null;
  const root = doc.documentElement;
  if (root.localName !== "svg") return null;
  const walk = (el: Element): void => {
    const name = el.localName.toLowerCase();
    if (name === "script" || name === "foreignobject") {
      el.remove();
      return;
    }
    for (const attr of Array.from(el.attributes)) {
      const attrName = attr.name.toLowerCase();
      if (attrName.startsWith("on")) el.removeAttribute(attr.name);
      else if (
        (attrName === "href" || attrName === "xlink:href") &&
        /^\s*javascript:/i.test(attr.value)
      ) {
        el.removeAttribute(attr.name);
      }
    }
    for (const child of Array.from(el.children)) walk(child);
  };
  walk(root);
  return new XMLSerializer().serializeToString(root);
}

export function SvgWebView({
  node,
  editor,
  getPos,
  updateAttributes,
  selected,
}: NodeViewProps) {
  const inlineSource = (node.attrs.source as string | null) ?? null;
  const src = (node.attrs.src as string | null) ?? null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const editingRef = useRef<HTMLDivElement | null>(null);

  // 编辑原文用 inlineSource(所见即所存);展示用净化结果
  const safeSource = useMemo(() => (inlineSource ? sanitizeSvgSource(inlineSource) : null), [inlineSource]);

  const commit = useCallback(() => {
    setEditing(false);
    // 内联 SVG:草稿写回节点属性,随 markdown 序列化同步云端
    if (inlineSource !== null && draft !== inlineSource) {
      updateAttributes({ source: draft });
    }
  }, [draft, inlineSource, updateAttributes]);

  const startEdit = useCallback(() => {
    setDraft(inlineSource ?? "");
    setEditing(true);
  }, [inlineSource]);

  // 编辑中:Esc 取消 / 点编辑区域外提交(桌面 SvgView 同款交互)
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setEditing(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (editingRef.current && !editingRef.current.contains(e.target as Node)) {
        commit();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [editing, commit]);

  // 单击放大查看 / 双击进源码编辑(桌面同款:单击挂 280ms 延时,双击窗口
  // 内第二次按下则取消放大;PM setNodeSelection 后吞 click,判定在 mousedown 做)
  const [zoomOpen, setZoomOpen] = useState(false);
  const lastDownRef = useRef(0);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safeRef = useRef<string | null>(null);
  /** 画布容器:量图在正文里的真实缩放比,缩得读不出来时在下方提示"点击放大" */
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const diagramScaleNow = useDiagramScale(canvasRef);
  safeRef.current = safeSource;
  const onCanvasDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return;
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos === "number") {
      editor.commands.setNodeSelection(pos);
      requestAnimationFrame(() => editor.commands.setNodeSelection(pos));
    }
    const now = Date.now();
    if (now - lastDownRef.current < 300) {
      lastDownRef.current = 0;
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      startEdit();
    } else {
      lastDownRef.current = now;
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      clickTimerRef.current = setTimeout(() => {
        clickTimerRef.current = null;
        if (safeRef.current) setZoomOpen(true);
      }, 280);
    }
  };
  useEffect(() => () => {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
  }, []);

  return (
    <NodeViewWrapper
      className="vl-svg"
      data-selected={selected || undefined}
      draggable={false}
    >
      <div className="vl-svg-drag-strip" data-drag-handle />
      {editing ? (
        <div className="vl-svg-editing" ref={editingRef}>
          <textarea
            className="vl-svg-source"
            autoFocus
            value={draft}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") commit();
            }}
          />
          <div className="vl-svg-editing-hint">⌘Enter 应用 · Esc 或点外部取消</div>
        </div>
      ) : inlineSource ? (
        safeSource ? (
          <div
            ref={canvasRef}
            className="vl-svg-canvas"
            onMouseDown={onCanvasDown}
            title="单击放大 · 双击编辑源码"
            dangerouslySetInnerHTML={{ __html: safeSource }}
          />
        ) : (
          <div className="vl-svg-error" onMouseDown={onCanvasDown}>
            <AlertTriangle size={14} />
            <span>SVG 源码无法解析,双击可查看/修正源码</span>
          </div>
        )
      ) : (
        <div className="vl-svg-error">
          <AlertTriangle size={14} />
          <span>SVG 文件引用({src})需本地文件系统,请在桌面端打开查看</span>
        </div>
      )}
      {!editing && inlineSource && safeSource ? (
        <DiagramHint scale={diagramScaleNow} onEnlarge={() => setZoomOpen(true)} />
      ) : null}
      {!editing && inlineSource ? (
        <>
          <button
            type="button"
            className="vl-svg-zoom"
            title="放大查看"
            onClick={() => safeSource && setZoomOpen(true)}
          >
            <ZoomIn size={12} />
          </button>
          <button type="button" className="vl-svg-code" title="查看 SVG 源码" onClick={startEdit}>
            <Code size={12} />
          </button>
        </>
      ) : null}
      {zoomOpen && safeSource
        ? createPortal(
            <SvgZoomOverlay svg={safeSource} onClose={() => setZoomOpen(false)} />,
            document.body,
          )
        : null}
    </NodeViewWrapper>
  );
}
