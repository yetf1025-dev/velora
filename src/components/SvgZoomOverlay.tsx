/**
 * 桌面壳:appStore 的 zoomSvg → editor-core 受控版 SvgZoomOverlay。
 * 交互逻辑(滚轮缩放/拖拽/适应窗口)单源在 editor-core,与 Web 端共用;
 * sizeSvgHtml 原地 re-export,既有单测(tests/unit/sizeSvgHtml.test.ts)不动。
 */
import { useAppStore } from "../state/appStore";
import { SvgZoomOverlay, sizeSvgHtml } from "@velora/editor-core";

export { sizeSvgHtml };

export function SvgZoomOverlayDesktop() {
  const svg = useAppStore((s) => s.zoomSvg);
  const setZoomSvg = useAppStore((s) => s.setZoomSvg);
  if (svg === null) return null;
  return <SvgZoomOverlay svg={svg} onClose={() => setZoomSvg(null)} />;
}
