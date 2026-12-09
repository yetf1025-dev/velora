/**
 * 表格的结构操作:排序、列对齐、行对齐。
 * 直接改表格节点(一个事务),不靠"挪光标再调命令" —— 对整行 / 整列的操作逐格挪光标既慢又容易错位。
 *
 * 表格在文档里的结构(2026-11-25 实测):
 *   <table> @pos                      attrs: { blockId }      —— 顶层块,没有包装节点
 *     <tableRow>                      cells = row.childCount
 *       <tableHeader> | <tableCell>   attrs: { colspan, rowspan, colwidth, align }
 * 单元格对齐的属性名是 align(不是 textAlign),取值 left / center / right / null。
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

/** 文档里 pos 处(或其内部)所在的表格节点。找不到返回 null */
export function tableAt(doc: PMNode, pos: number): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.forEach((node, offset) => {
    if (found) return;
    // 位置落在块内(含起点,不含终点):与 blockIdAt 的边界语义一致
    if (node.type.name === "table" && pos > offset && pos <= offset + node.nodeSize) found = { node, pos: offset };
  });
  return found;
}

/** 文本比较:数字(或数字开头的,如 "10"、"3.5%"、"v2")按数值;英文字母不分大小写(a b Z);
 *  中文按字符。稳定、可复现。
 *  【不按拼音排中文】:浏览器没有内置拼音排序。Intl.Collator("zh") 用的是 ICU 的部首 / 笔画序,
 *  实测(2026-11-25,Node 22 与 Chromium 一致)"甲 乙 丙 张三 李四 王五 苹果 香蕉 梨"排成
 *  "丙 甲 梨 李四 苹果 王五 香蕉 乙 张三" —— 对用户来说毫无规律。 */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** 按某一列排序:表头行不动,正文行按该列文字排。合并单元格的表格不排,返回 false */
/** pos 处的节点;越界返回 null(nodeAt 对越界位置会直接抛 RangeError) */
function nodeAtSafe(doc: PMNode, pos: number): PMNode | null {
  if (!Number.isInteger(pos) || pos < 0 || pos > doc.content.size) return null;
  return doc.nodeAt(pos);
}

export function sortTableByColumn(tr: Transaction, tablePos: number, col: number, order: "asc" | "desc", headerRows = 1): boolean {
  const table = nodeAtSafe(tr.doc, tablePos);
  if (!table || table.type.name !== "table") return false;
  const rows: PMNode[] = [];
  table.forEach((r) => rows.push(r));
  if (rows.length <= headerRows + 1) return false; // 没有可排的正文行
  if (rows.some((row) => Array.from({ length: row.childCount }, (_, i) => row.child(i)).some((c) => c.attrs.colspan > 1 || c.attrs.rowspan > 1))) return false;

  const head = rows.slice(0, headerRows);
  const body = rows.slice(headerRows).map((node, i) => ({ node, i, key: (node.child(Math.min(col, node.childCount - 1))?.textContent ?? "").trim() }));
  body.sort((a, b) => {
    const c = collator.compare(a.key, b.key);
    return order === "asc" ? c : -c;
  });
  const ordered = [...head, ...body.map((x) => x.node)];
  // 整体替换表格内容(只换行的顺序,行节点本身不变)
  const start = tablePos + 1;
  const end = tablePos + table.nodeSize - 1;
  tr.replaceWith(start, end, ordered);
  return true;
}

/** 取表格里的一行 / 一列的单元格在事务文档里的位置(用于 setNodeMarkup)。
 *  注意 ProseMirror 的 forEach 回调是 (node, offset, index):第二个是偏移量,第三个才是序号。
 *  把第二个当序号用的话,拿到的 row / col 是累计偏移(14、27、6…),按行列过滤永远对不上 */
function cellPositions(table: PMNode, tablePos: number): { row: number; col: number; pos: number; node: PMNode }[] {
  const out: { row: number; col: number; pos: number; node: PMNode }[] = [];
  let rowOffset = tablePos + 1;
  let r = 0;
  table.forEach((row) => {
    let cellOffset = rowOffset + 1;
    row.forEach((cell, _offset, c) => {
      out.push({ row: r, col: c, pos: cellOffset, node: cell });
      cellOffset += cell.nodeSize;
    });
    rowOffset += row.nodeSize;
    r += 1;
  });
  return out;
}

/** 设对齐:目标 = 某一行、某一列或整个表格。全部已是该对齐时改为清除(再点一次还原) */
export function setTableAlign(
  tr: Transaction,
  tablePos: number,
  target: { kind: "row"; row: number } | { kind: "col"; col: number } | { kind: "all" },
  align: "left" | "center" | "right",
): boolean {
  const table = nodeAtSafe(tr.doc, tablePos);
  if (!table || table.type.name !== "table") return false;
  const cells = cellPositions(table, tablePos).filter((c) =>
    target.kind === "all" ? true : target.kind === "row" ? c.row === target.row : c.col === target.col,
  );
  if (cells.length === 0) return false;
  // 全部已经是这个对齐 → 清除;否则设为这个对齐
  const allSet = cells.every((c) => c.node.attrs.align === align);
  const next = allSet ? null : align;
  for (const c of cells) tr.setNodeMarkup(c.pos, undefined, { ...c.node.attrs, align: next });
  return true;
}

/** 表格某一列当前的对齐:整列一致才返回;不一致或没有这一列返回 null。
 *  (排序里的列号越界会钳到最后一列,这里不钳:查一个不存在的列的对齐,答"最后一列的"是错的) */
export function tableColumnAlign(table: PMNode, col: number): "left" | "center" | "right" | null {
  const vals = new Set<unknown>();
  let any = false;
  table.forEach((row) => {
    if (col < 0 || col >= row.childCount) return;
    const cell = row.child(col);
    if (cell) {
      any = true;
      vals.add(cell.attrs.align ?? "left");
    }
  });
  if (!any || vals.size !== 1) return null;
  const v = vals.values().next().value;
  return v === "left" || v === "center" || v === "right" ? v : null;
}
