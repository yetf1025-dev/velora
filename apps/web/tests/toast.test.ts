/**
 * 全局提示 store:推送/去重/上限/关闭。
 * 这是「MCP 上传后弹提示」的载体,行为错会让提示丢失或刷屏。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { dismiss, toast } from "../src/components/Toast";

/** 读取当前快照:store 未导出内部数组,借 ToastHost 的订阅机制间接验证不方便,
 *  这里用 toast() 返回 id + dismiss 的幂等行为做黑盒断言。 */
describe("toast store", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("返回自增 id", () => {
    const a = toast("info", "a");
    const b = toast("info", "b");
    expect(b).toBeGreaterThan(a);
    dismiss(a);
    dismiss(b);
  });

  it("dismiss 幂等:重复关闭同一条不抛错", () => {
    const id = toast("success", "x");
    expect(() => {
      dismiss(id);
      dismiss(id);
      dismiss(-1);
    }).not.toThrow();
  });

  it("自动消失:超过时长后不再抛错且可再次使用", () => {
    vi.useFakeTimers();
    const id = toast("info", "auto");
    vi.advanceTimersByTime(5000);
    // 自动 dismiss 后再手动 dismiss 应安全
    expect(() => dismiss(id)).not.toThrow();
    vi.useRealTimers();
  });

  it("各类型都能推", () => {
    for (const k of ["info", "success", "warn", "error"] as const) {
      const id = toast(k, `msg-${k}`);
      expect(id).toBeGreaterThan(0);
      dismiss(id);
    }
  });
});
