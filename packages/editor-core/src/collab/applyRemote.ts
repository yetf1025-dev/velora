/**
 * 远端文档应用:整篇替换 + 按 blockId 恢复选区(AD-02 配套)。
 * 收到 docUpdated 后调用:记录选区所在顶层块 id 与偏移 → setContent → 找回块恢复选区。
 */
import type { Editor } from "@tiptap/core";

export function applyRemoteDocument(editor: Editor, md: string): void {
  const { state } = editor;
  const from = state.selection.from;

  // 选区所在顶层块:块序号 + 块内偏移 + blockId
  let topIndex = 0;
  let offsetInBlock = 0;
  let blockId: string | null = null;
  state.doc.forEach((node, offset, index) => {
    if (from > offset && from <= offset + node.nodeSize) {
      topIndex = index;
      offsetInBlock = Math.max(0, from - offset - 1);
      blockId = (node.attrs.blockId as string | null) ?? null;
    }
  });

  editor.commands.setContent(md, { contentType: "markdown" });

  // 远端文档中找回:优先 blockId,退化按块序号
  const doc = editor.state.doc;
  let targetOffset: number | null = null;
  doc.forEach((node, offset, index) => {
    if (targetOffset !== null) return;
    const byId = blockId !== null && node.attrs.blockId === blockId;
    const byIndex = blockId === null && index === Math.min(topIndex, doc.childCount - 1);
    if (byId || byIndex) {
      targetOffset = offset + 1 + Math.min(offsetInBlock, node.content.size);
    }
  });

  if (targetOffset !== null) {
    try {
      editor.commands.setTextSelection(Math.max(1, Math.min(targetOffset, doc.content.size)));
    } catch {
      editor.commands.setTextSelection(1);
    }
  }
}
