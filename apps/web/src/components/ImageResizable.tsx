/**
 * 图片尺寸调整组件
 * 点击图片显示调整手柄，拖拽改变尺寸
 */
import { useState, useCallback, useRef, useEffect } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";

export function ImageResizable({ node, updateAttributes, selected }: NodeViewProps) {
  const [resizing, setResizing] = useState(false);
  const [size, setSize] = useState({
    width: (node.attrs.width as number) || null,
    height: (node.attrs.height as number) || null,
  });
  const imageRef = useRef<HTMLImageElement | null>(null);
  const startRef = useRef({ x: 0, y: 0, width: 0, height: 0 });

  const src = node.attrs.src as string;
  const alt = (node.attrs.alt as string) || "";
  const title = (node.attrs.title as string) || "";

  // 开始调整尺寸
  const startResize = useCallback((e: React.MouseEvent, corner: "se" | "sw") => {
    e.preventDefault();
    e.stopPropagation();

    const img = imageRef.current;
    if (!img) return;

    const rect = img.getBoundingClientRect();
    startRef.current = {
      x: e.clientX,
      y: e.clientY,
      width: rect.width,
      height: rect.height,
    };

    setResizing(true);

    const onMove = (ev: MouseEvent) => {
      const dx = corner === "se" ? ev.clientX - startRef.current.x : startRef.current.x - ev.clientX;
      const dy = ev.clientY - startRef.current.y;

      // 保持宽高比
      const aspectRatio = startRef.current.width / startRef.current.height;
      let newWidth = startRef.current.width + dx;
      let newHeight = newWidth / aspectRatio;

      // 限制最小尺寸
      newWidth = Math.max(100, newWidth);
      newHeight = Math.max(100 / aspectRatio, newHeight);

      setSize({ width: Math.round(newWidth), height: Math.round(newHeight) });
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      setResizing(false);

      // 保存到节点属性
      if (size.width && size.height) {
        updateAttributes({ width: size.width, height: size.height });
      }
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, [size, updateAttributes]);

  // 重置尺寸
  const resetSize = useCallback(() => {
    setSize({ width: null, height: null });
    updateAttributes({ width: null, height: null });
  }, [updateAttributes]);

  const displayWidth = size.width || undefined;
  const displayHeight = size.height || undefined;

  return (
    <NodeViewWrapper className="image-resizable-wrapper">
      <div className={`image-container ${selected ? "selected" : ""} ${resizing ? "resizing" : ""}`}>
        <img
          ref={imageRef}
          src={src}
          alt={alt}
          title={title}
          width={displayWidth}
          height={displayHeight}
          draggable={false}
        />

        {selected && !resizing && (
          <>
            <div className="resize-handle resize-se" onMouseDown={(e) => startResize(e, "se")} />
            <div className="resize-handle resize-sw" onMouseDown={(e) => startResize(e, "sw")} />
            <div className="image-toolbar">
              {size.width && (
                <button className="image-btn" onClick={resetSize} title="重置尺寸">
                  {size.width} × {size.height} px
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </NodeViewWrapper>
  );
}
