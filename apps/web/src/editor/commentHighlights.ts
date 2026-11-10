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

/** 文档文本索引:textblock 顺序收集 + 拼接串(块间单空格),跨块匹配与批量查询共用 */
export interface DocTextIndex {
  blocks: { pos: number; text: string }[];
  joined: string;
  /** 每块在 joined 中的起始偏移(与 blocks 同长,末尾附总长) */
  offsets: number[];
}

/** 一次遍历建索引;54 条评论 × 10 万节点级文档,逐条 descendants 会重复全树遍历 */
export function buildDocTextIndex(doc: PMNode): DocTextIndex {
  const blocks: { pos: number; text: string }[] = [];
  const offsets: number[] = [];
  let joined = "";
  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.content.size === 0) return;
    if (joined.length > 0) joined += " ";
    offsets.push(joined.length);
    joined += node.textContent;
    blocks.push({ pos, text: node.textContent });
  });
  return { blocks, joined, offsets };
}

/** 规整空白:跨块选中的 quote 常含换行,拼接串里块间是单空格,统一后才能对上 */
const norm = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * 在 doc 中定位 quote:① 块内匹配(快路径) ② 跨块匹配(拼接串上找,命中取 quote
 * 进入的首个块,高亮该块内的可见部分)。找不到返回 null。
 */
export function findQuoteRange(
  docOrIndex: PMNode | DocTextIndex,
  quote: string,
): { from: number; to: number } | null {
  const q = quote.trim();
  if (!q) return null;
  const index = "blocks" in docOrIndex ? docOrIndex : buildDocTextIndex(docOrIndex);
  const qn = norm(q);
  // 块内快路径候选:整句/首行/规整空白版。首词太宽(任意块都可能含),仅限跨块定位用
  const candidates = [...new Set([q, q.split(/\n/)[0].trim(), qn])].filter((s) => s.length >= 2);

  // ① 块内 indexOf(原快路径,单块选中绝大多数场景)
  for (const b of index.blocks) {
    for (const cand of candidates) {
      const idx = b.text.indexOf(cand);
      if (idx >= 0) return { from: b.pos + 1 + idx, to: b.pos + 1 + idx + cand.length };
    }
  }

  // ② 跨块:拼接串(块间单空格)上找;quote 从块中部开始时,取 quote 首词
  // 在覆盖块内精确定位(高亮首词,比整段 miss 强;word 起点即 quote 可见起点)
  for (const cand of candidates) {
    const idx = index.joined.indexOf(cand);
    if (idx < 0) continue;
    const end = idx + cand.length;
    let bi = 0;
    for (let i = 0; i < index.offsets.length; i++) if (index.offsets[i] <= idx) bi = i;
    for (; bi < index.blocks.length && index.offsets[bi] < end; bi++) {
      const b = index.blocks[bi];
      const blockStart = index.offsets[bi];
      const blockEnd = bi + 1 < index.offsets.length ? index.offsets[bi + 1] - 1 : index.joined.length;
      if (blockStart >= end) break; // cand 全部在前块,已处理
      // 进入本块的子段(块内原文近似;quote 规整过空白,块内可能差空格 → 用首词兜底)
      const seg = cand.slice(Math.max(0, blockStart - idx), Math.max(0, blockEnd - idx));
      if (seg) {
        const direct = b.text.indexOf(seg);
        if (direct >= 0) return { from: b.pos + 1 + direct, to: b.pos + 1 + direct + seg.length };
      }
      const firstWord = cand.trim().split(" ")[0];
      const wi = firstWord.length >= 2 ? b.text.indexOf(firstWord) : -1;
      if (wi >= 0) return { from: b.pos + 1 + wi, to: b.pos + 1 + wi + firstWord.length };
    }
  }
  return null;
}

function buildDecos(doc: PMNode, quotes: { id: number; quote: string }[]): DecorationSet {
  const index = buildDocTextIndex(doc);
  const decos: Decoration[] = [];
  for (const { id, quote } of quotes) {
    const r = findQuoteRange(index, quote);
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
