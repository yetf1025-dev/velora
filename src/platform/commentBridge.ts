/**
 * 评论客户端逻辑:PM 选区 → 锚定三元组;评论列表状态。
 */
import type { Editor } from "@tiptap/core";

export type CommentItem = {
  id: number;
  userId: number;
  displayName: string;
  body: string;
  anchor: { quote: string; prefix: string; suffix: string };
  mismatch: boolean;
  viaAi?: boolean;
  createdAt: string;
};

/** 从编辑器选区提取锚定三元组:quote=选中文本,prefix/suffix=块内前后各 20 字符 */
export function extractAnchor(editor: Editor): { quote: string; prefix: string; suffix: string } | null {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  const quote = editor.state.doc.textBetween(from, to, "\n");
  if (!quote.trim()) return null;
  const $from = editor.state.selection.$from;
  const parentText = $from.parent.textContent;
  const parentStart = $from.start();
  const localFrom = from - parentStart;
  const prefix = parentText.slice(Math.max(0, localFrom - 20), localFrom);
  const localTo = to - parentStart;
  const suffix = parentText.slice(localTo, localTo + 20);
  return { quote, prefix, suffix };
}
