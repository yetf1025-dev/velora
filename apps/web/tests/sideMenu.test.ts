/**
 * 侧栏弹出菜单的落位(placeSideMenu)—— 纯函数,覆盖几种空间情形。
 *
 * 对应线上事故:菜单挂在滚动容器里被裁掉(滚到底后整张菜单不可点)。改成 portal + fixed
 * 之后,"落在哪"全由这个函数决定,所以把它单独测清楚。
 *
 * 坐标约定:视口左上角为原点,y 向下。行 = {top, bottom, right};菜单 = {width, height}。
 */
import { describe, expect, it } from "vitest";
import { placeSideMenu } from "../src/components/SideMenu";

const GAP = 4; // 与组件内一致
const MARGIN = 8;
const VP = { width: 1280, height: 720 };
const MENU = { width: 168, height: 184 };

/** 菜单底边与行顶 / 菜单顶边与行底之间的间隙(正数 = 不重叠) */
function gapToRow(p: { top: number; maxHeight: number }, row: { top: number; bottom: number }, h = MENU.height): number {
  const shown = Math.min(h, p.maxHeight);
  return p.top >= row.bottom ? p.top - row.bottom : row.top - (p.top + shown);
}

describe("placeSideMenu:行在视口中部(下方放得下)", () => {
  const row = { top: 300, bottom: 333, right: 220 };

  it("放在行下方,间隙 4px", () => {
    const p = placeSideMenu({ row, trigger: { right: 200, width: 22 } }, MENU, VP);
    expect(p.top).toBe(row.bottom + GAP);
    expect(gapToRow(p, row)).toBe(GAP);
  });

  it("右缘对齐「⋯」按钮", () => {
    const p = placeSideMenu({ row, trigger: { right: 200, width: 22 } }, MENU, VP);
    expect(p.left + MENU.width).toBe(200);
  });

  it("不限高(下方足够)", () => {
    const p = placeSideMenu({ row, trigger: null }, MENU, VP);
    expect(p.maxHeight).toBeGreaterThanOrEqual(MENU.height);
  });
});

describe("placeSideMenu:行在视口底部(线上出事的情形)", () => {
  // 行底 690,视口高 720:下方只剩 720-690-4-8 = 18px,放不下 184px
  const row = { top: 657, bottom: 690, right: 220 };

  it("向上翻:菜单在行上方,间隙 4px,不与行重叠", () => {
    const p = placeSideMenu({ row, trigger: { right: 200, width: 22 } }, MENU, VP);
    expect(p.top + MENU.height).toBe(row.top - GAP);
    expect(gapToRow(p, row)).toBe(GAP);
  });

  it("菜单整体在视口内", () => {
    const p = placeSideMenu({ row, trigger: null }, MENU, VP);
    expect(p.top).toBeGreaterThanOrEqual(0);
    expect(p.left).toBeGreaterThanOrEqual(0);
    expect(p.left + MENU.width).toBeLessThanOrEqual(VP.width);
  });

  it("「⋯」按钮不占布局时(键盘聚焦打开,矩形全 0)回退到行右缘,纵向仍贴行", () => {
    // width: 0 模拟 display:none 的按钮:getBoundingClientRect() 全为 0
    const p = placeSideMenu({ row, trigger: { right: 0, width: 0 } }, MENU, VP);
    expect(p.left + MENU.width).toBe(row.right);
    expect(gapToRow(p, row)).toBe(GAP);
  });
});

describe("placeSideMenu:两个方向都放不下 → 限高,不越出视口", () => {
  // 视口只有 200px 高,行在正中:上下各只有约 90px
  const tiny = { width: 1280, height: 200 };
  const row = { top: 90, bottom: 123, right: 220 };

  it("取更宽敞的一边并限高到可用空间", () => {
    const p = placeSideMenu({ row, trigger: null }, MENU, tiny);
    // 上方:90-4-8 = 78;下方:200-123-4-8 = 65 → 上方更宽敞
    expect(p.maxHeight).toBe(78);
    expect(p.top).toBe(row.top - GAP - 78);
    expect(p.top).toBeGreaterThanOrEqual(0);
  });

  it("所选方向的空间是负数时,限高钳到 0(上下都放不下,且比 0 还小)", () => {
    // 视口只有 4px 高、行占 y 2–3:上方 2-4-8 = -10,下方 4-3-4-8 = -11 → 两侧都负,
    // 选相对宽敞的上方,限高必须钳到 0 而不是负数
    const p = placeSideMenu({ row: { top: 2, bottom: 3, right: 220 }, trigger: null }, MENU, { width: 1280, height: 4 });
    expect(p.maxHeight).toBe(0);
    // 限高 0 时菜单不可见,但坐标仍要有定义(不能是 NaN)
    expect(Number.isFinite(p.top)).toBe(true);
  });
});

describe("placeSideMenu:横向不越出视口", () => {
  it("行右缘比菜单还靠左时,菜单贴视口左缘(不会跑到屏幕外)", () => {
    const row = { top: 300, bottom: 333, right: 40 };
    const p = placeSideMenu({ row, trigger: { right: 30, width: 22 } }, MENU, VP);
    expect(p.left).toBe(MARGIN);
  });

  it("行右缘贴近视口右缘时,菜单右缘留在视口内", () => {
    const row = { top: 300, bottom: 333, right: 1280 };
    const p = placeSideMenu({ row, trigger: { right: 1279, width: 22 } }, MENU, VP);
    expect(p.left + MENU.width).toBeLessThanOrEqual(VP.width - MARGIN);
  });
});

describe("placeSideMenu:结果稳定", () => {
  it("同样的输入得到同样的输出(每帧比对靠它,否则会无限重渲染)", () => {
    const row = { top: 657, bottom: 690, right: 220 };
    const trigger = { right: 200, width: 22 };
    const a = placeSideMenu({ row, trigger }, MENU, VP);
    const b = placeSideMenu({ row, trigger }, MENU, VP);
    expect(a).toEqual(b);
  });

  it("输入是小数时坐标取整(浏览器里 getBoundingClientRect 常返回小数;线上量到过 183.796875)", () => {
    const p = placeSideMenu(
      { row: { top: 656.796875, bottom: 689.5, right: 219.6 }, trigger: { right: 199.4, width: 21.7 } },
      { width: 168.4, height: 183.796875 },
      VP,
    );
    expect(Number.isInteger(p.top)).toBe(true);
    expect(Number.isInteger(p.left)).toBe(true);
    expect(Number.isInteger(p.maxHeight)).toBe(true);
  });

  it("亚像素抖动不会让落位跳动:输入差不到 0.5px 时输出相同(否则菜单会跟着闪)", () => {
    const base = { row: { top: 656.5, bottom: 689.2, right: 219.6 }, trigger: { right: 199.4, width: 21.7 } };
    const jitter = { row: { top: 656.9, bottom: 689.6, right: 219.9 }, trigger: { right: 199.7, width: 21.7 } };
    const a = placeSideMenu(base, { width: 168.4, height: 183.796875 }, VP);
    const b = placeSideMenu(jitter, { width: 168.4, height: 183.796875 }, VP);
    expect(a).toEqual(b);
  });
});
