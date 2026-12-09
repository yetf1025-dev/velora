/**
 * Task 24:CollabLock 段落锁编辑集成。
 * ① 他人锁定块 b1 → b1 内插入被阻止(文档不变);其他块可编辑
 * ② lockState 更新(他人锁移除)→ 可编辑
 * ③ 自己持有块可编辑;装饰状态经 plugin state 断言
 * ④ 锁在文末表格时,前面任意块(含紧邻块)仍可编辑 —— 线上事故回归:
 *    filterTransaction 取错 StepMap.forEach 参数,把锁块位置一半之后的块全当成锁块,
 *    现象是「别人只编辑文末的表格,我后半篇到文末完全不能编辑」
 * ⑤ 有他人锁时,远端整篇更新仍能落地(旁路标记),且新块补齐 blockId
 */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { applyRemoteDocument, veloraBaseExtensions, CollabLock, collabLockKey } from "../src";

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

/** 长段落 + 文末表格:让「锁块位置的一半」落在前面段落中间,复现取错坐标的事故 */
const LONG_PARAGRAPH =
  "这一段故意写长一点,用来把文档位置推过锁块起点的一半,复现「锁在文末、前文却不可编辑」的故障。";

function createDocWithTrailingTable(): Editor {
  const paragraphs = Array.from({ length: 8 }, (_, i) => `第 ${i + 1} 段:${LONG_PARAGRAPH}`).join("\n\n");
  return new Editor({
    element: document.createElement("div"),
    extensions: [...veloraBaseExtensions(), CollabLock.configure({ meUserId: 100 })],
    content: `${paragraphs}

| 编号 | 标题 |
| --- | --- |
| 1 | 甲 |
| 2 | 乙 |

表格之后的段落。`,
    contentType: "markdown",
  });
}

function topBlocks(e: Editor): { index: number; type: string; blockId: string | null; from: number; to: number }[] {
  const out: { index: number; type: string; blockId: string | null; from: number; to: number }[] = [];
  e.state.doc.forEach((node, offset, index) => {
    out.push({
      index,
      type: node.type.name,
      blockId: (node.attrs.blockId as string | null) ?? null,
      from: offset,
      to: offset + node.nodeSize,
    });
  });
  return out;
}

describe("CollabLock · 锁块范围只按锁块本身判定", () => {
  it("④ 锁文末表格:前面段落(含紧邻段落)可编辑,仅表格内被拒", () => {
    const e = createDocWithTrailingTable();
    const blocks = topBlocks(e);
    const table = blocks.find((b) => b.type === "table")!;
    // 前置段落起点在表格位置的一半之后 —— 旧实现会把它们误判为锁块
    const lastParagraph = blocks.filter((b) => b.type === "paragraph" && b.to <= table.from).pop()!;
    const trailingParagraph = blocks.find((b) => b.type === "paragraph" && b.from > table.from)!;
    expect(lastParagraph.from).toBeGreaterThan(table.from / 2);

    e.commands.setCollabLockState([
      { blockId: table.blockId!, userId: 200, displayName: "潘攀", color: "#f00" },
    ]);

    const insertAt = (pos: number): boolean => {
      const before = e.state.doc.textContent;
      e.commands.insertContentAt(pos, "X");
      return e.state.doc.textContent !== before;
    };

    // 第一段、紧邻表格的段落、表格之后的段落——都可编辑
    expect(insertAt(blocks[0].from + 2)).toBe(true);
    expect(insertAt(lastParagraph.from + 2)).toBe(true);
    expect(insertAt(trailingParagraph.from + 2)).toBe(true);

    // 表格内部仍然被锁住
    const tableTextBefore = e.state.doc.textBetween(table.from, table.to);
    expect(insertAt(table.from + 3)).toBe(false);
    expect(e.state.doc.textBetween(table.from, table.to)).toBe(tableTextBefore);

    e.destroy();
  });

  it("⑤ 有他人锁时远端整篇更新仍能落地,新块补齐 blockId", () => {
    const e = createDocWithTrailingTable();
    const blocks = topBlocks(e);
    const table = blocks.find((b) => b.type === "table")!;
    e.commands.setCollabLockState([
      { blockId: table.blockId!, userId: 200, displayName: "潘攀", color: "#f00" },
    ]);

    applyRemoteDocument(e, "远端新增段落。\n\n原第一段。\n\n| 编号 | 标题 |\n| --- | --- |\n| 9 | 丙 |\n");

    expect(e.getMarkdown()).toContain("远端新增段落。");
    expect(e.state.doc.textContent).toContain("原第一段。");
    // 整篇替换后 blockId 补齐事务同样带旁路标记,不能被锁丢弃
    for (const b of topBlocks(e)) expect(b.blockId).not.toBeNull();
    e.destroy();
  });
});
