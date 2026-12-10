/**
 * 个人文档「申请编辑权限」:界面判定(角标 / 实时提示文案)的单测。
 */
import { describe, expect, it } from "vitest";
import { docsChangeNotice, isAccessChange, pendingDocRequests } from "../src/lib/docAccess";

describe("个人文档申请编辑权限:界面判定", () => {
  it("角标只统计我 owner / manager 的文档:别的角色带了数也不算,缺字段当 0", () => {
    const docs = [
      { role: "owner", pendingRequests: 2 },
      { role: "manager", pendingRequests: 1 },
      // 服务端对这两种角色本应不带这个字段;万一带了,界面也不能把数字露出去
      { role: "editor", pendingRequests: 3 },
      { role: "reader", pendingRequests: 1 },
      { role: "owner" },
      { role: "manager", pendingRequests: 0 },
    ];
    expect(pendingDocRequests(docs)).toBe(3);
    expect(pendingDocRequests([])).toBe(0);
  });

  it("只有权限申请类的实时事件需要刷新页面的权限字段", () => {
    expect(isAccessChange("accessRequest")).toBe(true);
    expect(isAccessChange("accessApproved")).toBe(true);
    expect(isAccessChange("accessRejected")).toBe(true);
    for (const k of ["created", "deleted", "moved", "renamed", ""]) expect(isAccessChange(k)).toBe(false);
  });

  it("实时提示文案:原有的四类保持不变;申请类如实说明是谁、哪篇", () => {
    expect(docsChangeNotice({ kind: "created", docId: 7, title: "A" }, 1)).toEqual({ title: "新增文档", detail: "A" });
    expect(docsChangeNotice({ kind: "deleted", docId: 7, title: "A" }, 1)).toEqual({ title: "文档已删除", detail: "A" });
    expect(docsChangeNotice({ kind: "renamed", docId: 7, title: "A" }, 1)).toEqual({ title: "文档已重命名", detail: "A" });
    expect(docsChangeNotice({ kind: "moved", docId: 7, title: "A" }, 1)).toEqual({ title: "文档已移动", detail: "A" });
    // 拿不到标题时退回文档号
    expect(docsChangeNotice({ kind: "moved", docId: 7 }, 1)).toEqual({ title: "文档已移动", detail: "#7" });
    expect(docsChangeNotice({ kind: "accessRequest", docId: 7, title: "A", by: "李四" }, 1)).toEqual({
      title: "收到编辑权限申请",
      detail: "李四 申请编辑「A」",
    });
    expect(docsChangeNotice({ kind: "accessRequest", docId: 7 }, 1)).toEqual({
      title: "收到编辑权限申请",
      detail: "有人 申请编辑「#7」",
    });
  });

  it("申请被处理:申请人本人和管理员看到不同的说法,同意与拒绝也分得清", () => {
    const approved = { kind: "accessApproved", docId: 7, title: "A", by: "滕飞", userId: 5 };
    // 申请人(userId 5)
    expect(docsChangeNotice(approved, 5)).toEqual({ title: "你已获得编辑权限", detail: "「A」· 滕飞 已同意" });
    // 另一位管理者:别人被同意了
    expect(docsChangeNotice(approved, 2)).toEqual({ title: "编辑权限申请已同意", detail: "「A」· 滕飞 处理" });
    const rejected = { kind: "accessRejected", docId: 7, title: "A", by: "滕飞", userId: 5 };
    expect(docsChangeNotice(rejected, 5)).toEqual({ title: "编辑权限申请未通过", detail: "「A」,可以重新申请" });
    expect(docsChangeNotice(rejected, 2)).toEqual({ title: "编辑权限申请已拒绝", detail: "「A」· 滕飞 处理" });
    // 没带申请人 / 处理人时不崩,也不冒充"我的申请"
    expect(docsChangeNotice({ kind: "accessRejected", docId: 7, title: "A" }, 5)).toEqual({ title: "编辑权限申请已拒绝", detail: "「A」· 已处理" });
    expect(docsChangeNotice({ kind: "accessApproved", docId: 7, title: "A", userId: 5 }, 5)).toEqual({ title: "你已获得编辑权限", detail: "「A」" });
  });
});
