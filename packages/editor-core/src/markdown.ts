/**
 * 独立序列化入口(server 专用,经 package.json `./markdown` 子路径导入)。
 *
 * 与实例路径(Editor.getMarkdown / storage.markdown.manager)使用同一扩展集,
 * 保证保真链路同源;不依赖编辑器实例、不触发 DOM(无 React/CSS 依赖)。
 * 结果进程级缓存:schema 与 manager 只构建一次。
 */
import { getSchema } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import type { JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { veloraBaseExtensions } from "./extensions";

let cached: { schema: Schema; manager: MarkdownManager } | null = null;

function getStandalone(): { schema: Schema; manager: MarkdownManager } {
  if (!cached) {
    const extensions = veloraBaseExtensions();
    cached = {
      schema: getSchema(extensions),
      manager: new MarkdownManager({ extensions }),
    };
  }
  return cached;
}

/** md → 文档 JSON(解析失败抛错,调用方兜 422) */
export function parseMarkdownStandalone(md: string): JSONContent {
  return getStandalone().manager.parse(md);
}

/** 文档 JSON → md */
export function serializeMarkdownStandalone(doc: JSONContent): string {
  return getStandalone().manager.serialize(doc);
}
