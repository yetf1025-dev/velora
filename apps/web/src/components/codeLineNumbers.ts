/**
 * 代码块行号对齐:量出每个逻辑行在代码区里的纵向位置,让行号槽逐行对上。
 *
 * 代码块的全部内容是【一个文本节点】(不是每行一个元素),不折行时每个逻辑行占一个视觉行,
 * 行号槽靠"相同的 line-height"就能对齐(现有做法)。
 * 开了自动换行后,一个逻辑行可能折成多个视觉行,行号槽那一串 "1\n2\n3" 就对不上了 ——
 * 这里用 Range 按换行符切出每个逻辑行的范围,读它们各自的 top,写成行号的 top。
 *
 * 只在"行号 + 自动换行"都开的时候才需要;量测用 rAF 合并,代码区尺寸变化时才重量。
 */
import { useLayoutEffect, type RefObject } from "react";

/** 文本节点里每个逻辑行(以 \n 分隔)的 [start, end) 偏移;空文本返回 [] */
export function lineRanges(text: string): [number, number][] {
  if (text === "") return [];
  const out: [number, number][] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      out.push([start, i]);
      start = i + 1;
    }
  }
  out.push([start, text.length]);
  return out;
}

/**
 * 量每个逻辑行顶边相对代码区的偏移(px)。
 * 最后一行若以 \n 结尾,Range 会落到下一行的起点;clamp 到容器高度,避免多出一个空白行号的位置。
 */
export function measureLineTops(container: HTMLElement): number[] | null {
  const host = container.querySelector("[data-node-view-content-react]") ?? container;
  // 内容区里的第一个文本节点就是整段代码
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let node: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n.textContent ?? "").length > 0) {
      node = n as Text;
      break;
    }
  }
  if (!node) return null;
  const base = container.getBoundingClientRect().top;
  return lineRanges(node.textContent ?? "").map(([from]) => {
    const range = document.createRange();
    range.setStart(node!, from);
    range.setEnd(node!, Math.min(from + 1, node!.length));
    const rects = range.getClientRects();
    const top = rects.length > 0 ? rects[0].top : host.getBoundingClientRect().top;
    return Math.round(top - base);
  });
}

/** 行号 + 自动换行都开时:同步行号槽里每个行号的 top。其余情况不做事 */
export function useGutterAlign(active: boolean, bodyRef: RefObject<HTMLElement | null>, code: string): void {
  useLayoutEffect(() => {
    if (!active) return;
    const body = bodyRef.current;
    if (!body) return;
    let raf = 0;
    const sync = (): void => {
      const pre = body.querySelector<HTMLElement>(".vl-code-pre");
      const gutter = body.querySelector<HTMLElement>(".vl-code-gutter");
      if (!pre || !gutter) return;
      const tops = measureLineTops(pre);
      const cells = gutter.querySelectorAll<HTMLElement>(".vl-code-ln");
      if (!tops) return;
      cells.forEach((cell, i) => {
        cell.style.top = tops[i] == null ? "" : `${tops[i]}px`;
      });
    };
    const schedule = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(sync);
    };
    schedule();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (ro) {
      const pre = body.querySelector(".vl-code-pre");
      if (pre) ro.observe(pre);
      ro.observe(body);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [active, bodyRef, code]);
}
