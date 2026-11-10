/**
 * BlockIdPlugin —— 顶层块会话内稳定标识(AD-03,段落锁与远端选区恢复的基石)。
 *
 * - 为每个顶层块节点生成 blockId attr(nanoid),appendTransaction 补齐缺失项
 * - id 只存在于编辑会话内:序列化走 renderMarkdown,attr 不落 md(零污染)
 * - 新增/粘贴的顶层块在下一次事务后自动获得 id
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import { nanoid } from "nanoid";

export const blockIdPluginKey = new PluginKey("veloraBlockId");

/** 块 id 填充事务的 meta 标记:消费方(onUpdate 脏检查)据此跳过「打开文档即脏」的误判 */
export const BLOCK_ID_FILL_META = "veloraBlockIdFill";

/**
 * 获得 blockId 的节点类型清单(宽列:schema 中不存在的名字会被 Tiptap 静默忽略)。
 * 新增顶层块节点时须在此登记——tests/blockId.test.ts 用例①会抓漏登记。
 */
const BLOCK_ID_NODE_TYPES = [
  "paragraph",
  "heading",
  "codeBlock",
  "blockquote",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "table",
  "tableRow",
  "tableHeaderRow",
  "tableCell",
  "tableHeader",
  "image",
  "horizontalRule",
  "hardBreak",
  "frontmatter",
  "details",
  "detailsContent",
  "detailsSummary",
  "htmlBlock",
  "toc",
  "mermaid",
  "mindmap",
  "svgBlock",
  "mathematics",
  "aiPreview",
  "aiNew",
  "aiDelete",
];

/** 为 doc 顶层缺失 blockId 的块补 id;有修改返回 true */
function fillTopBlockIds(state: { doc: ProseMirrorNode }, tr: Transaction): boolean {
  let modified = false;
  state.doc.forEach((node: ProseMirrorNode, offset: number) => {
    if (node.attrs.blockId == null) {
      tr.setNodeMarkup(offset, undefined, { ...node.attrs, blockId: nanoid(10) });
      modified = true;
    }
  });
  return modified;
}

export const BlockIdPlugin = Extension.create({
  name: "blockIdPlugin",

  addGlobalAttributes() {
    return [
      {
        types: BLOCK_ID_NODE_TYPES,
        attributes: {
          blockId: {
            default: null,
            parseHTML: () => null,
            // 不输出到 DOM:该 attr 仅服务于编辑会话内的锁/同步协议
            renderHTML: () => ({}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockIdPluginKey,
        view(view) {
          // 初始 setContent 不经 dispatch,appendTransaction 不会跑;在 view 建立后补一次初始填充
          const tr = view.state.tr;
          tr.setMeta("addToHistory", false);
          tr.setMeta(BLOCK_ID_FILL_META, true);
          if (fillTopBlockIds(view.state, tr)) {
            view.dispatch(tr);
          }
          return {};
        },
        appendTransaction(transactions, _oldState, newState): Transaction | null {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const tr = newState.tr;
          tr.setMeta("addToHistory", false);
          if (!fillTopBlockIds(newState, tr)) return null;
          tr.setMeta(BLOCK_ID_FILL_META, true);
          return tr;
        },
      }),
    ];
  },
});
