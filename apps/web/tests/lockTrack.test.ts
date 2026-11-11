/**
 * 段落锁跟随光标(planLockChange)。
 *
 * 线上问题:锁只取不放,对方走过的每一块都持续显示「编辑中」——
 * 因为心跳会给该连接持有的全部锁续期,旧锁永不自然过期。
 *
 * 期望语义:任意时刻一个人最多持有一把锁;光标离开立刻释放。
 */
import { describe, expect, it } from "vitest";
import { planLockChange } from "../src/lib/lockTrack";

describe("planLockChange(锁随光标转移)", () => {
  it("首次进入块:只取,不释放", () => {
    expect(planLockChange(null, "par3")).toEqual({ unlock: null, lock: "par3", held: "par3" });
  });

  it("同一块内移动光标:什么都不做(不重复请求)", () => {
    expect(planLockChange("par3", "par3")).toEqual({ unlock: null, lock: null, held: "par3" });
  });

  it("移到另一块:先释放旧块,再取新块(顺序不能反)", () => {
    const a = planLockChange("par3", "par5");
    expect(a).toEqual({ unlock: "par3", lock: "par5", held: "par5" });
  });

  it("移到无块区域(块之间/文档末尾):只释放,不留锁", () => {
    expect(planLockChange("par3", null)).toEqual({ unlock: "par3", lock: null, held: null });
  });

  it("在无块区域继续移动:无操作", () => {
    expect(planLockChange(null, null)).toEqual({ unlock: null, lock: null, held: null });
  });

  it("连续走三块后仍只持有一把(模拟用户逐块移动)", () => {
    let held: string | null = null;
    const ops = [];
    for (const next of ["par1", "par2", "par3"]) {
      const a = planLockChange(held, next);
      held = a.held;
      ops.push({ unlock: a.unlock, lock: a.lock });
    }
    // 每次都是「释放上一块 + 取当前块」,不会累积
    expect(ops).toEqual([
      { unlock: null, lock: "par1" },
      { unlock: "par1", lock: "par2" },
      { unlock: "par2", lock: "par3" },
    ]);
    expect(held).toBe("par3");
  });

  it("held 始终等于 next,调用方据此存 ref 不会漂移", () => {
    for (const [prev, next] of [[null, "a"], ["a", "a"], ["a", "b"], ["b", null]] as const) {
      expect(planLockChange(prev, next).held).toBe(next);
    }
  });
});
