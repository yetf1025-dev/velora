/**
 * 登录后功能导航状态层单测:首访/已读/增量判定。
 * 对应用例见 .ai/web/designs/2026-11-11-login-tour-design.md「验收标准」。
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  markTourDone,
  markWhatsNewRead,
  pickPending,
  readWhatsNewVersion,
  shouldShowTour,
} from "../../apps/web/src/lib/guideState";

const ME = 42;

beforeEach(() => {
  localStorage.clear();
});

describe("首次引导", () => {
  it("无记录时应当展示", () => {
    expect(shouldShowTour(ME)).toBe(true);
  });

  it("走完/跳过后不再展示", () => {
    markTourDone(ME);
    expect(shouldShowTour(ME)).toBe(false);
  });

  it("按用户隔离:标记 A 不影响 B", () => {
    markTourDone(ME);
    expect(shouldShowTour(ME)).toBe(false);
    expect(shouldShowTour(ME + 1)).toBe(true);
  });
});

describe("公告已读版本", () => {
  it("无记录读作 0", () => {
    expect(readWhatsNewVersion(ME)).toBe(0);
  });

  it("写入后按更大值单调不减", () => {
    markWhatsNewRead(ME, 2);
    expect(readWhatsNewVersion(ME)).toBe(2);
    // 回写旧版本不生效
    markWhatsNewRead(ME, 1);
    expect(readWhatsNewVersion(ME)).toBe(2);
  });

  it("非法/损坏值降级为 0", () => {
    localStorage.setItem(`velora-whatsnew-read-${ME}`, "abc");
    expect(readWhatsNewVersion(ME)).toBe(0);
    localStorage.setItem(`velora-whatsnew-read-${ME}`, "-3");
    expect(readWhatsNewVersion(ME)).toBe(0);
  });
});

describe("公告增量判定", () => {
  const items = [
    { version: 1, title: "a" },
    { version: 1, title: "b" },
    { version: 2, title: "c" },
  ];

  it("首次登录(已读 0)看到全部历史条目", () => {
    expect(pickPending(items, 0)).toHaveLength(3);
  });

  it("已读 v1 时只看到比 v1 新的条目", () => {
    const got = pickPending(items, 1);
    expect(got).toHaveLength(1);
    expect(got[0].title).toBe("c");
  });

  it("读到最新版本后不再有增量", () => {
    expect(pickPending(items, 2)).toHaveLength(0);
  });
});
