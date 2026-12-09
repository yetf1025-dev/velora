/**
 * 正文里图下方的"点击放大"提示条。什么时候出现、缩放比怎么算,见 lib/diagramScale.ts。
 * (单独一个 .tsx:diagramScale.ts 是纯函数 + hook,不含 JSX)
 */
import { scalePercent, shouldHintEnlarge } from "../lib/diagramScale";

/**
 * 正文里图下方的提示条:缩放比低于 DIAGRAM_UNREADABLE_SCALE 时出现。
 * 只在缩得读不出来时才出现 —— 正常大小的图不多这一行。
 * onEnlarge 由节点提供(打开它自己的放大层);整条提示条是一个按钮,点哪都能放大
 *
 * onMouseDown 必须拦住:提示条在 ProseMirror 的 atom 节点里面,PM 会在 mousedown 上
 * 做节点选中/拖拽的手势,把这次按下吃掉,后面的 click 到不了 React ——
 * 表现为"点提示条没反应"(实测:按钮拿到了焦点,放大层不打开)。
 * 同一个原因,MermaidWebView 打开放大用的也是原生 mousedown。
 * preventDefault 顺带避免按下时把正文的选区清掉。
 */
export function DiagramHint({ scale, onEnlarge }: { scale: number | null; onEnlarge: () => void }): React.ReactNode {
  if (!shouldHintEnlarge(scale)) return null;
  return (
    <button
      type="button"
      className="vl-diagram-hint"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={onEnlarge}
      title="在新层里放大查看(滚轮缩放、可按原始大小显示)"
    >
      <span className="vl-diagram-hint-mark" aria-hidden="true">⤢</span>
      <span>原图较大,当前文字可能看不清 · 已缩至 {scalePercent(scale)}%</span>
      <span className="vl-diagram-hint-act">点击放大</span>
    </button>
  );
}
