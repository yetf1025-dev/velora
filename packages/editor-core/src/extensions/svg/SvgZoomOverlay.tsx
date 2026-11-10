/**
 * 图表放大查看器(受控版,SVG 与 Mermaid 共用;桌面/Web 一套交互)。
 * - 滚轮缩放 / +− 按钮 / 百分比显示 / 双击适应窗口
 * - 拖拽平移(放大后)
 * - Esc / 点背景 / ✕ 关闭
 * 桌面端经 src/components/SvgZoomOverlay 薄壳接 appStore;Web 端由
 * SvgWebView 以 props 直接驱动(zoomSvg 状态本地持有)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus, X } from "lucide-react";

const MIN_SCALE = 0.2;
const MAX_SCALE = 8;
/** overlay 的 padding(svg.css .vl-svg-overlay) */
const PADDING = 48;

/**
 * 按 viewBox 把 svg 字符串的 <svg 开标签改写为显式 width/height(px)。
 * - mermaid 输出 width="100%" + viewBox,无固有尺寸:放进收缩容器,
 *   WebKit 能解出大小而 WebView2/Chromium 解成 0×0(放大后空白)。
 * - 必须改字符串而非事后改 DOM:dangerouslySetInnerHTML 每次 render
 *   传入新对象,React 会重灌 innerHTML,事后写入的 style 会被冲掉。
 * - 落点必须锚定 <svg 开标签本体:文件型 SVG 常带 <?xml?> 声明或前置
 *   注释,取字符串第一个 ">" 会把属性插进 prolog(修复失效)或插破
 *   注释闭合(整张图被吞)。
 */
export function sizeSvgHtml(html: string): string {
  const openMatch = html.match(/<svg\b[^>]*>/);
  const openTag = openMatch?.[0];
  const start = openMatch?.index;
  if (!openMatch || !openTag || start === undefined) return html;
  const vb = openTag.match(/\sviewBox="([^"]+)"/)?.[1];
  if (!vb) return html;
  const nums = vb.trim().split(/[\s,]+/).map(Number);
  const w = nums[2];
  const h = nums[3];
  if (!w || !h) return html;
  const sized = openTag
    .replace(/\swidth="[^"]*"/, "")
    .replace(/\sheight="[^"]*"/, "")
    .replace(/<svg\b/, `<svg width="${w}px" height="${h}px"`);
  return html.slice(0, start) + sized + html.slice(start + openTag.length);
}

export function SvgZoomOverlay({ svg, onClose }: { svg: string; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  /** 读 svg 固有宽高(viewBox 优先;文件型 svg 可能只有 width/height) */
  const intrinsicSize = useCallback((): { w: number; h: number } | null => {
    const el = contentRef.current?.querySelector("svg");
    if (!el) return null;
    const vb = el.viewBox?.baseVal;
    const w = vb?.width || parseFloat(el.getAttribute("width") ?? "") || el.getBoundingClientRect().width;
    const h = vb?.height || parseFloat(el.getAttribute("height") ?? "") || el.getBoundingClientRect().height;
    if (!w || !h) return null;
    return { w, h };
  }, []);

  /** 缩放写进 svg 布局尺寸(见 JSX 注释:布局=视觉,居中/滚动才正确) */
  const applyScale = useCallback((s: number) => {
    const el = stageRef.current?.querySelector("svg");
    const size = intrinsicSize();
    if (!el || !size) return;
    el.setAttribute("width", `${Math.round(size.w * s)}px`);
    el.setAttribute("height", `${Math.round(size.h * s)}px`);
  }, [intrinsicSize]);

  // scale 变化即重写尺寸(dangerouslySetInnerHTML 重灌后 svg 是新元素,每次都要写)
  useEffect(() => {
    applyScale(scale);
  }, [scale, svg, applyScale]);

  /** 适应窗口:按内容与视口比例算缩放(大图可 >100%) */
  const fitToWindow = useCallback(() => {
    const host = contentRef.current;
    const size = intrinsicSize();
    if (!host || !size) return;
    // 固定视觉预算(不能读容器 rect:fit 改 scale 会再挪容器,读到的是竞态值):
    // 宽 = 视口 - 两侧 padding;高 = 视口 - 上方留白(工具条 60)- 下 padding - 提示条 28
    const availW = window.innerWidth - 2 * PADDING - 24;
    const availH = window.innerHeight - PADDING - 60 - 28;
    const fit = Math.min(availW / size.w, availH / size.h);
    setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, fit)));
    setOffset({ x: 0, y: 0 });
    host.scrollTop = 0;
    host.scrollLeft = 0;
  }, [intrinsicSize]);

  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    // 打开后下一帧自动适应窗口(内容此时已渲染,viewBox 可读):
    // 默认 fit 而非固定 100%,小图放大到可读、大图完整可见
    const raf = requestAnimationFrame(() => fitToWindow());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setScale((s) => {
        const next = e.deltaY < 0 ? s * 1.15 : s / 1.15;
        return Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
      });
    };
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setOffset({ x: d.baseX + (e.clientX - d.startX), y: d.baseY + (e.clientY - d.startY) });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [svg, onClose, fitToWindow]);

  // 注入前落定显式尺寸(见 sizeSvgHtml 注释):Chromium 下无固有尺寸 svg 为 0×0
  const sizedSvg = useMemo(() => sizeSvgHtml(svg), [svg]);

  return (
    <div
      className="vl-svg-overlay"
      onClick={() => onClose()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        fitToWindow();
      }}
    >
      <button
        type="button"
        className="vl-svg-overlay-close"
        title="关闭 (Esc)"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <X size={16} />
      </button>

      {/* 缩放控制条 */}
      <div
        className="vl-zoom-controls"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button type="button" title="缩小" onClick={() => setScale((s) => Math.max(MIN_SCALE, s / 1.25))}>
          <Minus size={13} />
        </button>
        <span className="vl-zoom-percent">{Math.round(scale * 100)}%</span>
        <button type="button" title="放大" onClick={() => setScale((s) => Math.min(MAX_SCALE, s * 1.25))}>
          <Plus size={13} />
        </button>
        <button type="button" title="适应窗口(双击图片同)" onClick={fitToWindow}>
          <Maximize size={13} />
        </button>
      </div>

      <div
        ref={contentRef}
        className="vl-svg-overlay-content"
        style={{ cursor: scale > 1 ? "grab" : "default" }}
        onClick={(e) => {
          // 容器满区(inset:0)盖住整个 overlay:点图(stage 内)拦截;点容器空白处
          // 放行,让 overlay 根的 onClick(关闭)收到 —— 否则「点背景关闭」失效
          if ((e.target as HTMLElement).closest(".vl-svg-overlay-stage")) e.stopPropagation();
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest(".vl-svg-overlay-stage")) e.stopPropagation();
        }}
        onMouseDown={(e) => {
          if (scale <= 1) return;
          e.preventDefault();
          dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y };
        }}
      >
        {/* 缩放直接写 svg 的 width/height 布局尺寸(viewBox 等比),不用 transform scale:
            transform 时布局≠视觉,居中(safe center)与滚动范围都按布局判定,
            fit 后图偏上/裁底、放大后顶部滚不到都源于此。布局=视觉后:
            容器装得下 → 居中;装不下 → 顶对齐且上下皆可滚。
            拖拽平移用视觉 translate(不参与布局,滚动条稳定) */}
        <div
          className="vl-svg-overlay-stage"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
          dangerouslySetInnerHTML={sizedSvg ? { __html: sizedSvg } : undefined}
          ref={stageRef}
        />
      </div>

      <div className="vl-zoom-hint">滚轮缩放 · 拖拽平移 · 双击适应窗口 · Esc 关闭</div>
    </div>
  );
}
