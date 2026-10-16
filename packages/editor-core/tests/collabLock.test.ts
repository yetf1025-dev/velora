/**
 * Task 24:CollabLock 段落锁编辑集成。
 * ① 他人锁定块 b1 → b1 内插入被阻止(文档不变);其他块可编辑
 * ② lockState 更新(他人锁移除)→ 可编辑
 * ③ 自己持有块可编辑;装饰状态经 plugin state 断言
 */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions, CollabLock, collabLockKey } from "../src";

function createEditor(meUserId?: number): Editor {
  return new Editor({
    element: document.createElement("div"),
    extensions: [...veloraBaseExtensions(), CollabLock.configure({ meUserId })],
    content: "第一段。\n\n第二段。\n\n第三段。",
    contentType: "markdown",
  });
}

function findBlockId(e: Editor, text: string): string | null {
  let id: string | null = null;
  e.state.doc.forEach((node) => {
    if (!id && node.textContent.includes(text)) id = (node.attrs.blockId as string | null) ?? null;
  });
  return id;
}

function insertInto(e: Editor, blockText: string, insertText: string): boolean {
  const doc = e.state.doc;
  let pos: number | null = null;
  doc.forEach((node, offset) => {
    if (pos === null && node.textContent.includes(blockText)) pos = offset + 1 + node.content.size;
  });
  if (pos === null) return false;
  return e.commands.insertContentAt(pos, insertText);
}

describe("CollabLock", () => {
  it("① 他人锁定块编辑被阻止,其他块可编辑", () => {
    const e = createEditor(100);
    const b1 = findBlockId(e, "第二段");
    e.commands.setCollabLockState([{ blockId: b1!, userId: 200, displayName: "他人", color: "#f00" }]);
    // 锁块插入被拒(filterTransaction 丢弃变更;command 返回值不代表是否生效)
    const lenBefore = e.state.doc.content.size;
    insertInto(e, "第二段", "插入");
    expect(e.state.doc.content.size).toBe(lenBefore);
    // 其他块可编辑
    expect(insertInto(e, "第三段", "插入")).toBe(true);
    expect(e.state.doc.textContent).toContain("插入");
    e.destroy();
  });

  it("② 他人锁移除后可编辑;plugin state 同步", () => {
    const e = createEditor(100);
    const b1 = findBlockId(e, "第二段");
    e.commands.setCollabLockState([{ blockId: b1!, userId: 200, displayName: "他人", color: "#f00" }]);
    const st = collabLockKey.getState(e.state);
    expect(st?.locks.get(b1!)?.displayName).toBe("他人");
    e.commands.setCollabLockState([]);
    expect(insertInto(e, "第二段", "插入")).toBe(true);
    e.destroy();
  });

  it("③ 自己的锁不进入他人锁表(可编辑)", () => {
    const e = createEditor(100);
    const b1 = findBlockId(e, "第二段");
    e.commands.setCollabLockState([{ blockId: b1!, userId: 100, displayName: "自己", color: "#0f0" }]);
    const st = collabLockKey.getState(e.state);
    expect(st?.locks.size).toBe(0);
    expect(insertInto(e, "第二段", "插入")).toBe(true);
    e.destroy();
  });
});
