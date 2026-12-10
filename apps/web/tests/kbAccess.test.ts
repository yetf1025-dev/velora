/**
 * 知识库加入申请:界面判定(角标 / 提示文案)的单测。
 */
import { describe, expect, it } from "vitest";
import { applyNotice, isKbManager, pendingKbRequests } from "../src/lib/kbAccess";

describe("知识库加入申请:界面判定", () => {
  it("角标只统计我有权处理的库:别的库带了数也不算", () => {
    const kbs = [
      { role: "owner", pendingRequests: 2 },
      { role: "manager", pendingRequests: 1 },
      // 服务端对这两种角色本应给 0;万一没有,界面也不能把数字露出去
      { role: "editor", pendingRequests: 3 },
      { role: "reader", pendingRequests: 1 },
      { role: null, pendingRequests: 5 },
      { role: "owner", pendingRequests: 0 },
    ];
    expect(pendingKbRequests(kbs)).toBe(3);
    expect(pendingKbRequests([])).toBe(0);
  });

  it("只有 owner / manager 能处理申请", () => {
    expect(isKbManager("owner")).toBe(true);
    expect(isKbManager("manager")).toBe(true);
    expect(isKbManager("editor")).toBe(false);
    expect(isKbManager("reader")).toBe(false);
    expect(isKbManager(null)).toBe(false);
  });

  it("提示如实反映送达:飞书没送出就不提飞书;已在库里时不谎报已申请", () => {
    expect(applyNotice({ delivered: false, ownerName: "滕飞" })).toEqual({
      title: "申请已提交",
      detail: "等待管理员 滕飞 在知识库里处理",
    });
    expect(applyNotice({ delivered: true, ownerName: "滕飞" }).detail).toBe(
      "等待管理员 滕飞 在知识库里处理(已同时通过飞书通知)",
    );
    // 线上没人绑定飞书时 ownerName 仍会有;这里兜底拿不到名字的情况
    expect(applyNotice({ delivered: false, ownerName: "" }).detail).toBe("等待管理员在知识库里处理");
    expect(applyNotice({ already: true, delivered: false, ownerName: "" })).toEqual({
      title: "你已经在这个知识库里",
      detail: "",
    });
  });
});
