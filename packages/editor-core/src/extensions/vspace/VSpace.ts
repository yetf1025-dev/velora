/**
 * VSpace —— Word 转换文档的「垂直留白」段落渲染。
 *
 * Word→md 转换器用连续 `<br>` 实体行(`&lt;br&gt;&lt;br&gt;…`)表示分节空白;
 * 默认链路把它当普通段落文本,页面上渲染成一串灰色 `<br><br>…` 乱字。
 * 本扩展在渲染层(Decoration)把「内容仅由 <br> 文本构成」的段落标记为
 * 垂直留白:文字归零、按 br 数量定高(封顶),分节空白以留白形态还原。
 *
 * 只加 Decoration,不改文档结构与序列化(round-trip 零影响)。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

export const vspaceKey = new PluginKey<DecorationSet>("vspace");

/** 段落文本是否纯由 <br>(及其转义写法)构成 */
export function isBrOnlyText(text: string): boolean {
  return /^(?:<br\s*\/?>|&lt;br\s*\/?&gt;)+$/i.test(text.trim());
}

/** 留白高度:每个 br ≈ 12px,封顶 96px(5 个 br≈60px,即 Word 的分节空隙观感) */
function vspaceHeight(brCount: number): number {
  return Math.min(96, Math.max(12, brCount * 12));
}

function buildDecos(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "paragraph" || !isBrOnlyText(node.textContent)) return;
    const brCount = (node.textContent.match(/<br|&lt;br/gi) ?? []).length;
    decos.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: "vl-vspace",
        "data-vspace": "",
        style: `height:${vspaceHeight(brCount)}px`,
      }),
    );
  });
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

export const VSpace = Extension.create({
  name: "vspace",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: vspaceKey,
        state: {
          init: (_, state) => buildDecos(state.doc),
          apply(tr, old) {
            if (!tr.docChanged) return old;
            return buildDecos(tr.doc);
          },
        },
        props: {
          decorations(state) {
            return vspaceKey.getState(state);
          },
        },
      }),
    ];
  },
});
