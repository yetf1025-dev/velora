/**
 * BlockIdPlugin —— 顶层块会话内稳定标识(AD-03,段落锁与远端选区恢复的基石)。
 *
 * - 为每个顶层块节点生成 blockId attr,appendTransaction 补齐缺失项
 * - id 由「块类型 + 文本内容 + 同类序号」确定性推导(见 deriveBlockId),不落 md
 *
 * 为什么必须是确定性的(而不是 nanoid 随机):
 * 锁表与远端选区恢复都以 blockId 为跨端键。两个用户各自打开同一篇文档时,
 * 随机 id 在两端完全不同 —— 线上实测 A 锁了 mwCAiISZD2、B 锁了 QJf9-cW0R8,
 * 同一篇文档、同样的块,双方一个都对不上,虚线框因此永不出现。
 * 确定性推导保证:同一份内容在任意客户端算出同一串 id。
 * - 新增/粘贴的顶层块在下一次事务后自动获得 id
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { Selection, Transaction } from "@tiptap/pm/state";
import { LOCK_BYPASS_META } from "./collabLock";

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
 * 由「顶层块序号」推导稳定 id(确定性,跨客户端一致)。
 *
 * 为什么用序号而不是内容哈希:
 * 锁的语义是「这块此刻正被人编辑」,而编辑本身就在改内容。若 id 含内容哈希,
 * A 打一个字 id 就变,而 B 端此刻持有的还是同步前的旧内容 → 两端 id 永远错开,
 * 等于又回到随机 id 的老问题。位置序号在「某块被编辑」期间是稳定的。
 *
 * 已知代价(明确接受):
 * 在文档中部插入/删除块,其后所有块的序号平移,id 随之变化 —— 若恰好在
 * 平移区段内锁着,虚线框会短暂错位,等 TTL(30s)自然消失,不会持续错。
 * 这比「锁永远不生效」好得多。
 *
 * 编码:序号转 36 进制,前缀区分块类型,便于日志辨认。
 */
function deriveBlockId(node: ProseMirrorNode, index: number): string {
  const kind = node.type.name.slice(0, 3);
  return `${kind}${index.toString(36)}`;
}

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
  let index = 0;
  let missing = 0;
  state.doc.forEach((node: ProseMirrorNode) => {
    const i = index++;
    if (node.attrs.blockId == null) {
      const id = deriveBlockId(node, i);
      children.push(node.type.create({ ...node.attrs, blockId: id }, node.content, node.marks));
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
          // 补齐是整篇 replaceWith(只换 attr),视为结构维护而非用户编辑:
          // 有他人锁时不打旁路会被 CollabLock 整笔丢弃,块 id 永远补不齐
          tr.setMeta(LOCK_BYPASS_META, true);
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
          tr.setMeta(LOCK_BYPASS_META, true);
          return tr;
        },
      }),
    ];
  },
});
