/**
 * 图片尺寸调整(Web):选中图片后拖拽右下/左下角改变尺寸,保持原始宽高比。
 * 尺寸写入节点 width/height 属性(序列化为 HTML width/height,Markdown 仍保留原图 URL)。
 */
import { useCallback, useRef, useState } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import "./imageResizable.css";

const MIN_SIZE = 80;

export function ImageResizable({ node, updateAttributes, selected }: NodeViewProps): React.ReactNode {
  const [resizing, setResizing] = useState(false);
  const imageRef = useRef<HTMLImageElement | null>(null);
  /** 拖拽过程中的实时尺寸(onUp 时闭包里的 state 是旧的,必须用 ref) */
  const liveSizeRef = useRef<{ width: number; height: number } | null>(null);
  const startRef = useRef({ x: 0, width: 0 });

  const src = node.attrs.src as string;
  const alt = (node.attrs.alt as string) || "";
  const title = (node.attrs.title as string) || "";
  const width = node.attrs.width as number | null;
  const height = node.attrs.height as number | null;

  const startResize = useCallback(
    (e: React.MouseEvent, corner: "se" | "sw") => {
      e.preventDefault();
      e.stopPropagation();

      const img = imageRef.current;
      if (!img) return;
      // naturalWidth 为 0(尚未加载完)时用渲染尺寸兜底,避免除零得到 Infinity
      const aspect = img.naturalWidth > 0 ? img.naturalWidth / img.naturalHeight : img.width / Math.max(1, img.height);
      if (!Number.isFinite(aspect) || aspect <= 0) return;

      const rect = img.getBoundingClientRect();
      startRef.current = { x: e.clientX, width: rect.width };
      liveSizeRef.current = { width: rect.width, height: rect.height };
      setResizing(true);

      const onMove = (ev: MouseEvent) => {
        const dx = corner === "se" ? ev.clientX - startRef.current.x : startRef.current.x - ev.clientX;
        const nextWidth = Math.max(MIN_SIZE, Math.round(startRef.current.width + dx));
        liveSizeRef.current = { width: nextWidth, height: Math.round(nextWidth / aspect) };
        updateAttributes({ width: liveSizeRef.current.width, height: liveSizeRef.current.height });
      };

      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        setResizing(false);
      };

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [updateAttributes],
  );

  const resetSize = useCallback(() => {
    liveSizeRef.current = null;
    updateAttributes({ width: null, height: null });
  }, [updateAttributes]);

  return (
    <NodeViewWrapper className="image-resizable-wrapper">
      <div className={`image-container ${selected ? "selected" : ""} ${resizing ? "resizing" : ""}`}>
        <img
          ref={imageRef}
          src={src}
          alt={alt}
          title={title}
          width={width || undefined}
          height={height || undefined}
          draggable={false}
        />
        {selected && !resizing ? (
          <>
            <div className="resize-handle resize-se" onMouseDown={(e) => startResize(e, "se")} />
            <div className="resize-handle resize-sw" onMouseDown={(e) => startResize(e, "sw")} />
            {width && height ? (
              <div className="image-toolbar">
                <button type="button" className="image-btn" onClick={resetSize} title="重置为原始尺寸">
                  {Math.round(width)} × {Math.round(height)} px · 重置
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </NodeViewWrapper>
  );
}
