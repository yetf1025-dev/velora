/**
 * 选中文本的气泡工具栏放上方还是下方:两边比一下,哪边盖住的正文少放哪边。
 *
 * 线上实测(2026-11-24):tiptap 的 BubbleMenu 默认就是 offset 8 + flip,气泡条离选区一直正好 8px。
 * 问题是气泡条高 44px + 间距 8px = 52px,而正文里块与块之间的空隙只有约 17px ——
 * 只要选区上方紧挨着别的块(上一个标题、上一段),气泡条就一定盖住它(实测盖住标题 35px)。
 * flip 只防"越出视口",不防"压住文字";强制放下方也一样会盖住下一个块(实测 13px)。
 * 所以两边都比一下,取盖得少的那边;一样多时保持默认(上方)。
 */

export type BubbleSide = "top" | "bottom";

/** 一块区域里"被盖住的程度":0 表示这块区域里没有正文,越大表示压住的正文越多 */
export type CoverProbe = (rect: { top: number; bottom: number; left: number; right: number }) => number;

export function chooseBubbleSide(
  selection: { top: number; bottom: number; left: number; right: number },
  /** 气泡条的尺寸 */
  bubble: { width: number; height: number },
  gap: number,
  /** 这块区域盖住了多少正文(由调用方按真实 DOM 量) */
  coverOf: CoverProbe,
  /** 两边盖住量差多少以内算"一样多"(亚像素抖动不该让气泡条来回跳) */
  tieTolerance = 4,
): BubbleSide {
  // 气泡条在选区上方/下方时占据的那块区域(与选区等宽,左右按气泡条居中对齐)
  const width = Math.max(bubble.width, selection.right - selection.left);
  const cx = (selection.left + selection.right) / 2;
  const left = cx - width / 2;
  const right = cx + width / 2;
  const above = { top: selection.top - gap - bubble.height, bottom: selection.top - gap, left, right };
  const below = { top: selection.bottom + gap, bottom: selection.bottom + gap + bubble.height, left, right };
  const coverAbove = coverOf(above);
  const coverBelow = coverOf(below);
  // 上方盖得多 → 放下方;否则保持默认(上方)。差得不多时不换边
  return coverAbove > coverBelow + tieTolerance ? "bottom" : "top";
}

/**
 * 在页面里量一块区域盖住了多少正文:按网格采样,数落在"正文文字"上的点。
 * 只算编辑器里的块级内容(段落、标题、表格、列表…),不算空白。
 * 返回被盖住的采样点数(不是精确面积,但足够比较两边)。
 *
 * ignore:量的时候要"看穿"的元素 —— 气泡条自己和它的定位容器。
 * 气泡条此刻正显示在其中一块候选区域里,不看穿它的话,那块区域的采样点全落在气泡条身上,
 * 量出来是 0:于是"正在显示的那一边永远盖得最少",永远不换边。
 * (第一版就栽在这里:算法对、接线对,就是量的时候被自己挡住了)
 */
export function measureTextCover(
  rect: { top: number; bottom: number; left: number; right: number },
  editorDom: HTMLElement,
  ignore: Iterable<HTMLElement> = [],
): number {
  if (!(rect.bottom > rect.top) || !(rect.right > rect.left)) return 0;
  // 越出编辑器(或视口)的部分盖不到正文
  const scope = editorDom.getBoundingClientRect();
  const top = Math.max(rect.top, scope.top, 0);
  const bottom = Math.min(rect.bottom, scope.bottom, window.innerHeight);
  if (bottom <= top) return 0;
  // 临时让指定的元素不接收事件,量完还原
  const saved: [HTMLElement, string][] = [];
  for (const el of ignore) {
    saved.push([el, el.style.pointerEvents]);
    el.style.pointerEvents = "none";
  }
  let hits = 0;
  try {
    const cols = 7;
    const rows = Math.max(2, Math.round((bottom - top) / 8));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = rect.left + ((c + 0.5) / cols) * (rect.right - rect.left);
        const y = top + ((r + 0.5) / rows) * (bottom - top);
        const el = document.elementFromPoint(x, y);
        if (!el || el === editorDom || !editorDom.contains(el)) continue;
        // 归到编辑器的【顶层块】(父节点是编辑器的那个元素),且这个块有文字。
        // 采样点落在块之间的空白时,elementFromPoint 返回编辑器自己 —— 那是空白,不算被盖住。
        // (第一版漏了这一条:空白点一路往上走到了 <html>,textContent 非空,全算成命中,
        //  两边都量成 42/42,永远判"一样多"。)
        let block: HTMLElement | null = el as HTMLElement;
        while (block && block.parentElement && block.parentElement !== editorDom) block = block.parentElement;
        if (block && block.parentElement === editorDom && block.textContent?.trim()) hits += 1;
      }
    }
  } finally {
    for (const [el, v] of saved) el.style.pointerEvents = v;
  }
  return hits;
}
