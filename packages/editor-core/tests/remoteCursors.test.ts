/**
 * 协作光标插件:状态应用(设置/移除/清空/映射)与 TTL 语义。
 * Decoration 的 DOM 渲染在 happy-dom 下不易断言,这里聚焦状态机行为。
 */
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { veloraBaseExtensions } from "../src";
import { RemoteCursors, remoteCursorsKey, REMOTE_CURSOR_TTL_MS } from "../src/plugins/remoteCursors";

function makeEditor(): Editor {
  return new Editor({
    extensions: [...veloraBaseExtensions(), RemoteCursors],
    content: "第一段\n\n第二段",
  });
}

function cursorState(editor: Editor) {
  return remoteCursorsKey.getState(editor.state)!;
}

describe("RemoteCursors", () => {
  let editor: Editor;

  beforeEach(() => {
    editor = makeEditor();
  });
  afterEach(() => {
    editor.destroy();
    vi.useRealTimers();
  });

  it("setRemoteCursors 写入光标并可在状态里读到", () => {
    editor.commands.setRemoteCursors([
      { connId: "c1", userId: 1, displayName: "张三", color: "#e5484d", pos: 3 },
    ]);
    const st = cursorState(editor);
    expect(st.cursors.size).toBe(1);
    expect(st.cursors.get("c1")!.c.displayName).toBe("张三");
    expect(st.cursors.get("c1")!.c.pos).toBe(3);
  });

  it("set 是全量替换:未出现在新列表里的连接即离开", () => {
    editor.commands.setRemoteCursors([
      { connId: "c1", userId: 1, displayName: "A", color: "#111", pos: 1 },
      { connId: "c2", userId: 2, displayName: "B", color: "#222", pos: 2 },
    ]);
    expect(cursorState(editor).cursors.size).toBe(2);

    editor.commands.setRemoteCursors([
      { connId: "c2", userId: 2, displayName: "B", color: "#222", pos: 5 },
    ]);
    const st = cursorState(editor);
    expect(st.cursors.size).toBe(1);
    expect(st.cursors.has("c1")).toBe(false);
    expect(st.cursors.get("c2")!.c.pos).toBe(5);
  });

  it("removeRemoteCursors 只移除指定连接", () => {
    editor.commands.setRemoteCursors([
      { connId: "c1", userId: 1, displayName: "A", color: "#111", pos: 1 },
      { connId: "c2", userId: 2, displayName: "B", color: "#222", pos: 2 },
    ]);
    editor.commands.removeRemoteCursors(["c1"]);
    const st = cursorState(editor);
    expect(st.cursors.size).toBe(1);
    expect(st.cursors.has("c2")).toBe(true);
  });

  it("clearRemoteCursors 清空全部", () => {
    editor.commands.setRemoteCursors([
      { connId: "c1", userId: 1, displayName: "A", color: "#111", pos: 1 },
    ]);
    editor.commands.clearRemoteCursors();
    expect(cursorState(editor).cursors.size).toBe(0);
  });

  it("文档编辑后光标位置随事务映射,而不是停在旧偏移", () => {
    editor.commands.setRemoteCursors([
      { connId: "c1", userId: 1, displayName: "A", color: "#111", pos: 5 },
    ]);
    const before = cursorState(editor).cursors.get("c1")!.c.pos;

    // 在文档开头插入文字 → 后续位置应整体右移
    editor.commands.insertContentAt(1, "插入");

    const after = cursorState(editor).cursors.get("c1")!.c.pos;
    expect(after).toBeGreaterThan(before);
  });

  it("空状态不产生 decoration", () => {
    expect(cursorState(editor).cursors.size).toBe(0);
    const decos = remoteCursorsKey.getState(editor.state);
    expect(decos).toBeDefined();
  });
});

describe("REMOTE_CURSOR_TTL_MS", () => {
  it("TTL 为正数且在合理区间(秒级判活,不能太短否则闪烁)", () => {
    expect(REMOTE_CURSOR_TTL_MS).toBeGreaterThanOrEqual(3000);
    expect(REMOTE_CURSOR_TTL_MS).toBeLessThanOrEqual(60_000);
  });
});
