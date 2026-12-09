/**
 * 气泡工具栏放上方还是下方(lib/bubblePlacement.ts 的 chooseBubbleSide)。
 *
 * 线上实测:气泡条高 44 + 间距 8 = 52px,正文里块间距只有约 17px,默认放上方一定盖住上一个块
 * (盖住标题 35px);强制放下方也会盖住下一个块(13px)。所以两边比一下,取盖得少的。
 */
import { describe, expect, it, vi } from "vitest";
import { chooseBubbleSide } from "../src/lib/bubblePlacement";

/** 选区:一行文字,在 y 100~128 */
const SEL = { top: 100, bottom: 128, left: 400, right: 600 };
const BUBBLE = { width: 240, height: 44 };
const GAP = 8;

/** 造一个 coverOf:上方盖 a、下方盖 b(别的位置返回 0) */
const cover = (above: number, below: number) => {
  const fn = (rect: { top: number; bottom: number }) => {
    const mid = (rect.top + rect.bottom) / 2;
    if (mid < SEL.top) return above;
    if (mid > SEL.bottom) return below;
    return 0;
  };
  return vi.fn(fn);
};

describe("chooseBubbleSide:两边比一下,盖得少的那边", () => {
  it("上方盖得多 → 放下方", () => {
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(35, 0))).toBe("bottom");
  });

  it("下方盖得多 → 放上方(保持默认)", () => {
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(0, 35))).toBe("top");
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(10, 40))).toBe("top");
  });

  it("两边都不盖正文 → 上方(默认,不无故改变位置)", () => {
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(0, 0))).toBe("top");
  });

  it("两边盖得一样多 → 上方(默认)", () => {
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(30, 30))).toBe("top");
  });

  it("差得很少(≤ 容差)时不换边:亚像素抖动不该让气泡条来回跳", () => {
    // 上方 30、下方 27:上方只多 3,在容差 4 以内 → 不换
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(30, 27))).toBe("top");
    // 上方 30、下方 25:多 5,超过容差 → 换到下方
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(30, 25))).toBe("bottom");
  });

  it("容差可以调", () => {
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(30, 27), 0)).toBe("bottom");
    expect(chooseBubbleSide(SEL, BUBBLE, GAP, cover(30, 10), 30)).toBe("top");
  });
});

describe("chooseBubbleSide:传给 coverOf 的两块区域", () => {
  it("上方那块 = 选区顶往上(间距 + 气泡条高);下方那块 = 选区底往下(间距 + 气泡条高)", () => {
    const seen: { where: string; rect: { top: number; bottom: number; left: number; right: number } }[] = [];
    const coverOf = (rect: { top: number; bottom: number; left: number; right: number }) => {
      seen.push({ where: (rect.top + rect.bottom) / 2 < SEL.top ? "above" : "below", rect });
      return 0;
    };
    chooseBubbleSide(SEL, BUBBLE, GAP, coverOf);
    const above = seen.find((s) => s.where === "above")!.rect;
    const below = seen.find((s) => s.where === "below")!.rect;
    // 上方:48 = 100 − 8 − 44,92 = 100 − 8
    expect(above.top).toBe(SEL.top - GAP - BUBBLE.height);
    expect(above.bottom).toBe(SEL.top - GAP);
    // 下方:136 = 128 + 8,180 = 128 + 8 + 44
    expect(below.top).toBe(SEL.bottom + GAP);
    expect(below.bottom).toBe(SEL.bottom + GAP + BUBBLE.height);
  });

  it("两块区域都不与选区重叠", () => {
    const rects: { top: number; bottom: number }[] = [];
    chooseBubbleSide(SEL, BUBBLE, GAP, (r) => { rects.push(r); return 0; });
    for (const r of rects) {
      const overlapsSelection = r.bottom > SEL.top && r.top < SEL.bottom;
      expect(overlapsSelection).toBe(false);
    }
  });

  it("横向:与气泡条等宽、以选区中心对齐(气泡条比选区宽时向两边各伸一半)", () => {
    const rects: { left: number; right: number }[] = [];
    chooseBubbleSide({ top: 100, bottom: 128, left: 490, right: 510 }, BUBBLE, GAP, (r) => { rects.push(r); return 0; });
    expect(rects[0].left).toBe(380); // 500 − 120
    expect(rects[0].right).toBe(620); // 500 + 120
  });

  it("选区比气泡条宽时,按选区的宽度算(气泡条会 shift,但盖住的范围不小于选区宽)", () => {
    const rects: { left: number; right: number }[] = [];
    chooseBubbleSide({ top: 100, bottom: 128, left: 100, right: 900 }, BUBBLE, GAP, (r) => { rects.push(r); return 0; });
    expect(rects[0].left).toBe(100);
    expect(rects[0].right).toBe(900);
  });
});

describe("chooseBubbleSide:跨行选区", () => {
  it("跨两行的选区:上下两块按整个选区的顶和底算", () => {
    const rects: { top: number; bottom: number }[] = [];
    // 第一行 100~128,第二行 128~156
    chooseBubbleSide({ top: 100, bottom: 156, left: 400, right: 700 }, BUBBLE, GAP, (r) => { rects.push(r); return 0; });
    expect(rects[0]).toMatchObject({ top: 48, bottom: 92 });
    expect(rects[1]).toMatchObject({ top: 164, bottom: 208 });
  });
});
