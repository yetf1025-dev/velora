/**
 * 评论锚点高亮(仅云端 web):把评论引文在正文中标黄。
 * ProseMirror Decoration 实现——不改文档内容,位置随编辑自动映射;
 * 引文以文本匹配定位(与锚定三元组同源),doc 更新后失配则自动不再高亮。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

export const commentHlKey = new PluginKey<DecorationSet>("commentHighlights");

export type CommentHlMeta = { type: "set"; quotes: { id: number; quote: string }[] };

/** 在 doc 中定位 quote(块内匹配;跨块选中退化取首行);找不到返回 null */
export function findQuoteRange(doc: PMNode, quote: string): { from: number; to: number } | null {
  const q = quote.trim();
  if (!q) return null;
  const candidates = [...new Set([q, q.split(/\n/)[0].trim()])].filter((s) => s.length >= 2);
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (!node.isTextblock || node.content.size === 0) return;
    const text = node.textContent;
    for (const cand of candidates) {
      const idx = text.indexOf(cand);
      if (idx >= 0) {
        found = { from: pos + 1 + idx, to: pos + 1 + idx + cand.length };
        return false;
      }
    }
  });
  return found;
}

function buildDecos(doc: PMNode, quotes: { id: number; quote: string }[]): DecorationSet {
  const decos: Decoration[] = [];
  for (const { id, quote } of quotes) {
    const r = findQuoteRange(doc, quote);
    if (r) {
      decos.push(
        Decoration.inline(r.from, r.to, {
          class: "vl-comment-hl",
          "data-comment-id": String(id),
        }),
      );
    }
  }
  return DecorationSet.create(doc, decos);
}

export const CommentHighlights = Extension.create({
  name: "commentHighlights",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: commentHlKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            const meta = tr.getMeta(commentHlKey) as CommentHlMeta | undefined;
            if (meta?.type === "set") return buildDecos(tr.doc, meta.quotes);
            if (!tr.docChanged) return old;
            return old.map(tr.mapping, tr.doc);
          },
        },
        props: {
          decorations(state) {
            return commentHlKey.getState(state);
          },
        },
      }),
    ];
  },
});
