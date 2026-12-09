/**
 * 图表可读性(lib/diagramScale.ts):真实缩放比、提示阈值、放大层的适配宽度。
 *
 * 线上实测(文档 #33):30 张图里时序图缩到 20~30%、SVG 图 30~60%,文字读不出来。
 * 放大层的百分比还把"适配窗口的宽度"当成 100%,普遍虚高(2900px 的图适配到 1400px 显示 100%)。
 */
import { describe, expect, it } from "vitest";
import { diagramScale, diagramIntrinsicWidth, scalePercent, shouldHintEnlarge, zoomFitWidth, DIAGRAM_UNREADABLE_SCALE } from "../src/lib/diagramScale";

describe("diagramScale:真实缩放比 = 渲染宽度 / 原始宽度", () => {
  it("线上实测的几种情况", () => {
    // 时序图:原始 2904,渲染 732
    expect(diagramScale(732, 2904.5)).toBeCloseTo(0.252, 2);
    // SVG 图:原始 1200,渲染 732
    expect(diagramScale(732, 1200)).toBeCloseTo(0.61, 2);
    // 没缩小的图
    expect(diagramScale(726, 726)).toBe(1);
  });

  it("量不出来返回 null(没有原图宽度 / 渲染宽度为 0)", () => {
    expect(diagramScale(732, null)).toBeNull();
    expect(diagramScale(732, 0)).toBeNull();
    expect(diagramScale(0, 1200)).toBeNull();
    expect(diagramScale(732, Number.NaN)).toBeNull();
  });

  it("负数也返回 null", () => {
    // 0 被 "!intrinsicWidth" 拦住了,负数只能靠 "> 0" 那个条件 —— 少了它,负数会算出负的缩放比,
    // 而负数 < 阈值,会给一张量坏了的图凭空弹出"点击放大"的提示
    expect(diagramScale(732, -1200)).toBeNull();
    expect(diagramScale(-732, 1200)).toBeNull();
    expect(shouldHintEnlarge(diagramScale(732, -1200))).toBe(false);
  });
});

describe("diagramScale:什么时候提示'点击放大'", () => {
  it("低于阈值才提示;恰好等于阈值不提示(50% 勉强能读)", () => {
    expect(shouldHintEnlarge(0.25)).toBe(true);
    expect(shouldHintEnlarge(0.49)).toBe(true);
    expect(shouldHintEnlarge(0.5)).toBe(false);
    expect(shouldHintEnlarge(0.61)).toBe(false);
    expect(shouldHintEnlarge(1)).toBe(false);
  });

  it("量不出来时不提示(不要凭空出现一条提示)", () => {
    expect(shouldHintEnlarge(null)).toBe(false);
  });

  it("阈值是 50%", () => {
    expect(DIAGRAM_UNREADABLE_SCALE).toBe(0.5);
  });
});

describe("diagramScale:百分比", () => {
  it("四舍五入到整数;量不出来是 null", () => {
    expect(scalePercent(0.252)).toBe(25);
    expect(scalePercent(0.255)).toBe(26);
    expect(scalePercent(1)).toBe(100);
    expect(scalePercent(null)).toBeNull();
  });
});

describe("diagramScale:放大层的初始(适配)宽度", () => {
  const VW = 1920;
  const VH = 1080;

  it("宽图受窗口宽度限制:不超过 86%", () => {
    // 2900×900 的时序图:按高度可以放到 1664,按宽度只能 1651
    const w = zoomFitWidth(2904, 900, VW, VH);
    expect(w).toBe(Math.round(VW * 0.86));
    expect(diagramScale(w, 2904)!).toBeLessThan(0.6); // 真实缩放比,不会再显示成 100%
  });

  it("高图受窗口高度限制:高度不超过 80%", () => {
    // 600×1200 的高图:按宽度可以放到 1651,但那样高 3302,超出屏幕
    const w = zoomFitWidth(600, 1200, VW, VH);
    expect(w * (1200 / 600)).toBeLessThanOrEqual(VH * 0.8 + 1);
  });

  it("小图不被硬拉大:最多到原图的 100%", () => {
    // 400×300 的小图:窗口足够大,但只按原始尺寸显示
    expect(zoomFitWidth(400, 300, VW, VH)).toBe(400);
  });

  it("再小也有下限(160px),免得缩成看不见的点", () => {
    expect(zoomFitWidth(60, 40, 320, 240)).toBe(160);
  });

  it("没有高度信息时只按宽度适配", () => {
    expect(zoomFitWidth(2904, 0, VW, VH)).toBe(Math.round(VW * 0.86));
    expect(zoomFitWidth(400, 0, VW, VH)).toBe(400);
  });
});

describe("diagramScale:原图宽度", () => {
  it("优先 viewBox;没有 viewBox 用 width 属性;都没有返回 null", () => {
    const mk = (attrs: Record<string, string>) => ({ getAttribute: (n: string) => attrs[n] ?? null, viewBox: { baseVal: null as null | { width: number } } }) as unknown as SVGSVGElement;
    expect(diagramIntrinsicWidth(mk({ width: "1200" }))).toBe(1200);
    expect(diagramIntrinsicWidth(mk({}))).toBeNull();
    expect(diagramIntrinsicWidth(mk({ width: "abc" }))).toBeNull();
    expect(diagramIntrinsicWidth(null)).toBeNull();
    const withVb = { getAttribute: () => null, viewBox: { baseVal: { width: 2904.5 } } } as unknown as SVGSVGElement;
    expect(diagramIntrinsicWidth(withVb)).toBe(2904.5);
  });
});
