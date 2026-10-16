/**
 * 服务端 md 校验与归一化:用与客户端同源的 editor-core 序列化链路
 * (md → AST → md)验证可解析性,并把归一化结果作为云端存储正文。
 * 解析失败返回 null(路由层兜 422)。
 */
import {
  parseMarkdownStandalone,
  serializeMarkdownStandalone,
} from "@velora/editor-core/markdown";
import type { JSONContent } from "@tiptap/core";

export type ValidatedDoc = { normalized: string; titleCandidate: string | null };

function findFirstHeadingText(node: JSONContent): string | null {
  if (node.type === "heading") {
    const text = (node.content ?? [])
      .map((n) => n.text ?? "")
      .join("")
      .trim();
    return text || null;
  }
  for (const child of node.content ?? []) {
    const hit = findFirstHeadingText(child);
    if (hit) return hit;
  }
  return null;
}

export function validateAndNormalize(md: string): ValidatedDoc | null {
  try {
    const doc = parseMarkdownStandalone(md);
    // 序列化会把尾部空 paragraph 输出为 &nbsp; 行(空行保留机制);归一化时清掉
    const raw = serializeMarkdownStandalone(doc)
      .replace(/^(?:&nbsp;|\u00A0)\s*$/gm, "")
      .trim();
    const normalized = raw;
    return { normalized, titleCandidate: findFirstHeadingText(doc) };
  } catch {
    return null;
  }
}
