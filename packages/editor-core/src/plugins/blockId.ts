/**
 * BlockIdPlugin —— 顶层块会话内稳定标识(AD-03,段落锁与远端选区恢复的基石)。
 *
 * - 为每个顶层块节点生成 blockId attr(nanoid),appendTransaction 补齐缺失项
 * - id 只存在于编辑会话内:序列化走 renderMarkdown,attr 不落 md(零污染)
 * - 新增/粘贴的顶层块在下一次事务后自动获得 id
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { Selection, Transaction } from "@tiptap/pm/state";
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

/**
 * 为 doc 顶层缺失 blockId 的块补 id;有修改返回 true。
 *
 * 性能关键:不能用「逐块 setNodeMarkup」——每调一次都要在父节点里重建
 * 整个内容数组,n 个块就是 O(n²)。实测 3000 段文档建编辑器
 * 2945ms → 1377ms 的差距几乎全在这里。改为一趟收集 + 一次整段替换。
 *
 * 选区代价:整段 replaceWith 是一步「全替换」,StepMap 是 wholesale,
 * 光标会被映射到片段边界(表现为跳到文档末尾)。因此这里在替换后按
 * 「原始偏移」显式还原选区——只有内部偏移,结构未变,偏移仍然有效。
 */
function fillTopBlockIds(
  state: { doc: ProseMirrorNode; selection: Selection },
  tr: Transaction,
): boolean {
  const children: ProseMirrorNode[] = [];
  let missing = 0;
  state.doc.forEach((node: ProseMirrorNode) => {
    if (node.attrs.blockId == null) {
      children.push(node.type.create({ ...node.attrs, blockId: nanoid(10) }, node.content, node.marks));
      missing += 1;
    } else {
      children.push(node);
    }
  });
  if (missing === 0) return false;

  const { from, to, $anchor } = state.selection;
  tr.replaceWith(0, state.doc.content.size, children);
  // 结构未变(只换了 attr),原偏移依然指向同一位置;超出范围才退回文档末尾
  const max = tr.doc.content.size;
  const clamp = (p: number): number => Math.max(0, Math.min(p, max));
  try {
    tr.setSelection(TextSelection.create(tr.doc, clamp(from), clamp(to)));
  } catch {
    // 极少数落点不合法(如落在原子节点边界):保持默认映射结果
    void $anchor;
  }
  return true;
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
