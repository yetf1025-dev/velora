/**
 * Task 3:顶层块 id plugin(AD-03)
 * - 每个顶层块获得会话内稳定 blockId attr(nanoid),用于段落锁与远端选区恢复
 * - 序列化回 md 时零污染(块 id 不落盘)
 */
import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "@velora/editor-core";

function createEditor(md: string): Editor {
  return new Editor({
    element: document.createElement("div"),
    extensions: veloraBaseExtensions(),
    content: md,
    contentType: "markdown",
  });
}

function topBlocks(e: Editor): { type: string; blockId: string | null }[] {
  const doc = e.state.doc;
  const out: { type: string; blockId: string | null }[] = [];
  doc.forEach((node) => {
    out.push({ type: node.type.name, blockId: (node.attrs.blockId as string | null) ?? null });
  });
  return out;
}

describe("blockId plugin", () => {
  it("① 载入含段落/代码块/引用/列表的文档,每个顶层块有唯一 blockId", () => {
    const e = createEditor(
      ["# 标题", "", "段落一。", "", "```ts", "const a = 1;", "```", "", "> 引用。", "", "- 列表项"].join("\n"),
    );
    const blocks = topBlocks(e);
    expect(blocks.length).toBeGreaterThanOrEqual(5);
    for (const b of blocks) {
      expect(b.blockId, `${b.type} 应有 blockId`).toBeTruthy();
    }
    const ids = new Set(blocks.map((b) => b.blockId));
    expect(ids.size).toBe(blocks.length);
    e.destroy();
  });

  it("② 同一编辑器会话内块 id 稳定(多次读取不变)", () => {
    const e = createEditor("段落甲。\n\n段落乙。");
    const first = topBlocks(e).map((b) => b.blockId);
    const second = topBlocks(e).map((b) => b.blockId);
    expect(first).toEqual(second);
    e.destroy();
  });

  it("③ 序列化回 md 与输入语义一致(块 id 零污染)", () => {
    const md = ["# 标题", "", "段落一。", "", "```ts", "const a = 1;", "```", "", "> 引用。", "", "- 列表项"].join("\n");
    const e = createEditor(md);
    const out = e.getMarkdown();
    e.destroy();
    // 块 id 不得以任何形式出现在输出中
    expect(out).not.toMatch(/blockId|block-id|data-vl-block/);
    // 语义一致(风格归一后逐行对照核心内容)
    for (const line of ["# 标题", "段落一。", "const a = 1;", "> 引用。", "- 列表项"]) {
      expect(out).toContain(line);
    }
  });

  it("④ 新增顶层块自动获得 blockId", () => {
    const e = createEditor("只有一段。");
    e.commands.insertContentAt(e.state.doc.content.size, { type: "paragraph", content: [{ type: "text", text: "新段" }] });
    const blocks = topBlocks(e);
    expect(blocks.length).toBe(2);
    for (const b of blocks) {
      expect(b.blockId).toBeTruthy();
    }
    const ids = new Set(blocks.map((b) => b.blockId));
    expect(ids.size).toBe(2);
    e.destroy();
  });
});
