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

  /** 适应窗口:按内容与视口比例算缩放(大图可 >100%) */
  const fitToWindow = useCallback(() => {
    const host = contentRef.current;
    const el = host?.querySelector("svg");
    if (!el || !host) return;
    const vb = el.viewBox?.baseVal;
    const w = vb?.width || el.getBoundingClientRect().width;
    const h = vb?.height || el.getBoundingClientRect().height;
    if (!w || !h) return;
    // 固定视觉预算(不能读容器 rect:fit 改 scale 会再挪容器,读到的是竞态值):
    // 宽 = 视口 - 两侧 padding;高 = 视口 - 上方留白(工具条 60)- 下 padding - 提示条 28
    const availW = window.innerWidth - 2 * PADDING - 24;
    const availH = window.innerHeight - PADDING - 60 - 28;
    const fit = Math.min(availW / w, availH / h);
    setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, fit)));
    setOffset({ x: 0, y: 0 });
    host.scrollTop = 0;
    host.scrollLeft = 0;
  }, []);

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
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => {
          if (scale <= 1) return;
          e.preventDefault();
          dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y };
        }}
      >
        {/* transform 放 svg 本体而非滚动容器:容器自身被 scale 时,它在 overlay 里的
            居中位置与内容视觉尺寸脱节(fit 后内容仍超出视口底部,看起来「展示不全」);
            容器保持满区(inset padding)overflow:auto,svg 以布局尺寸撑出滚动范围,
            scale 只缩放 svg 视觉,滚动/拖拽都以布局坐标运作 */}
        <div
          className="vl-svg-overlay-stage"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          dangerouslySetInnerHTML={sizedSvg ? { __html: sizedSvg } : undefined}
        />
      </div>

      <div className="vl-zoom-hint">滚轮缩放 · 拖拽平移 · 双击适应窗口 · Esc 关闭</div>
    </div>
  );
}
