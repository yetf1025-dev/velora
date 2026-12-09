/**
 * 图表可读性:算一张图在正文里的真实缩放比,以及该不该提示"点开放大"。
 *
 * 线上实测(文档 #33,1920 视口):30 张图里 Mermaid 时序图缩到 20~30%、SVG 图 30~60%,
 * 节点文字高度只有几像素,读不出来。这些图原始宽度 1200 ~ 2900px,靠加宽正文到不了可读
 * (全宽档下仍有 30% 的),只能引导用户点开放大。
 *
 * 另一个问题是放大层原来显示的百分比把"适配窗口的宽度"当成 100%:一张 2900px 的图
 * 适配到 1400px 时显示 100%,实际是原图的 48%。
 */

import { useLayoutEffect, useState } from "react";

/** 低于这个缩放比就认为"读不出来",给出醒目的提示 */
export const DIAGRAM_UNREADABLE_SCALE = 0.5;

/** 图的原始宽度:优先 viewBox,其次 width 属性 */
export function diagramIntrinsicWidth(svg: SVGSVGElement | null): number | null {
  if (!svg) return null;
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0) return vb.width;
  const w = parseFloat(svg.getAttribute("width") ?? "");
  return Number.isFinite(w) && w > 0 ? w : null;
}

/** 真实缩放比 = 渲染宽度 / 原始宽度。量不出来返回 null(不提示、不显示百分比) */
export function diagramScale(renderedWidth: number, intrinsicWidth: number | null): number | null {
  if (!intrinsicWidth || !(intrinsicWidth > 0) || !(renderedWidth > 0)) return null;
  return renderedWidth / intrinsicWidth;
}

/** 要不要提示"原图较大,点开放大" */
export function shouldHintEnlarge(scale: number | null): boolean {
  return scale !== null && scale < DIAGRAM_UNREADABLE_SCALE;
}

/** "已缩至 25%"里的那个数 */
export function scalePercent(scale: number | null): number | null {
  return scale === null ? null : Math.round(scale * 100);
}

/** 放大层的初始宽度:让图在窗口里放得下(宽不超过 86%、高不超过 80%),
 *  但不把小图硬拉大 —— 最多到原图的 100% */
export function zoomFitWidth(intrinsicW: number, intrinsicH: number, viewportW: number, viewportH: number): number {
  const byW = viewportW * 0.86;
  const byH = intrinsicH > 0 ? viewportH * 0.8 * (intrinsicW / intrinsicH) : byW;
  return Math.max(160, Math.round(Math.min(intrinsicW, byW, byH)));
}

/**
 * 量一张图在正文里的真实缩放比,并在渲染宽度变化时跟随
 * (正文宽度三档可切、窗口可拖、并排/抽屉切换都会改渲染宽度)。
 * 量不出来(图还没渲染、没有 viewBox)时返回 null:不提示、不显示百分比。
 */
export function useDiagramScale(ref: React.RefObject<HTMLElement | null>): number | null {
  const [scale, setScale] = useState<number | null>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) {
      setScale(null);
      return;
    }
    const measure = (): void => {
      const svg = host.querySelector("svg");
      setScale(diagramScale(svg?.getBoundingClientRect().width ?? 0, diagramIntrinsicWidth(svg)));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(host);
    // 图是异步渲染出来的(mermaid.render 之后才插入 svg):DOM 一变就重量
    const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(measure) : null;
    if (mo) mo.observe(host, { childList: true, subtree: true });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [ref]);
  return scale;
}
