/**
 * 表格行列定位:由"悬停的单元格"算出行列序号,以及行头 / 列头手柄该画在哪。
 *
 * 表格是 ProseMirror 直接渲染的(不是 NodeView,没有 React 组件可挂),所以行头 / 列头
 * 手柄和菜单由一个 portal 层画在表格之上;这里只管"画在哪、操作哪一行/列",不碰编辑器。
 *
 * 线上表格的真实结构(2026-11-25 实测,文档 #33 的 71 张表):
 *   <div.tableWrapper><table><colgroup>…</colgroup><tbody><tr><th><th>… <tr><td><td>…
 *   —— 表头是 tbody 里的 <th>,没有 <thead>;没有合并单元格。
 * 这里对合并单元格做了防御:带 colspan / rowspan 的表格不提供行头 / 列头手柄
 * (行列序号在合并后不再一一对应,做错了会删错行列)。
 */

export type CellPos = { row: number; col: number };

/** 这个单元格在表格里的行列序号(按 DOM 顺序数,不做 colSpan 折算) */
export function cellIndex(cell: Element): CellPos | null {
  const rowEl = cell.parentElement;
  if (!rowEl || rowEl.tagName !== "TR") return null;
  const col = Array.from(rowEl.children).indexOf(cell);
  if (col < 0) return null;
  const row = Array.from(rowEl.parentElement?.children ?? []).indexOf(rowEl);
  if (row < 0) return null;
  return { row, col };
}

/** 表格有没有合并单元格。有的话行列手柄不启用 */
export function hasMergedCells(table: HTMLTableElement): boolean {
  return table.querySelector("[colspan], [rowspan]") != null;
}

/** 表格首行是不是表头(单元格是 <th>) */
export function firstRowIsHeader(table: HTMLTableElement): boolean {
  const first = table.rows[0];
  if (!first || first.cells.length === 0) return false;
  return first.cells[0].tagName === "TH";
}

/** 行 / 列数(按第一行 / 最大行数计) */
export function tableSize(table: HTMLTableElement): { rows: number; cols: number } {
  let cols = 0;
  for (const r of Array.from(table.rows)) cols = Math.max(cols, r.cells.length);
  return { rows: table.rows.length, cols };
}

/** 取第 row 行第 col 列的单元格元素(越界返回 null) */
export function cellAt(table: HTMLTableElement, row: number, col: number): HTMLElement | null {
  return table.rows[row]?.cells[col] ?? null;
}

export type HandleRect = { left: number; top: number; width: number; height: number };

/** 行头手柄的位置:贴在单元格左外侧、垂直居中。
 *  横向取单元格与表格【左缘的较大者】:超宽表格横向滚动后,单元格会跑到表格可视区的左外侧,
 *  贴着单元格画的话手柄落在表格外面,被滚动容器裁掉 */
export function rowHandleRect(cell: Element, table: Element, gap = 6, size = 14): HandleRect {
  const c = cell.getBoundingClientRect();
  const t = table.getBoundingClientRect();
  return { left: Math.max(c.left, t.left) - gap - size, top: c.top + (c.height - size) / 2, width: size, height: size };
}

/** 列头手柄的位置:贴在单元格上外侧、水平居中 */
export function colHandleRect(cell: Element, table: Element, gap = 6, size = 14): HandleRect {
  const c = cell.getBoundingClientRect();
  const t = table.getBoundingClientRect();
  return { left: c.left + (c.width - size) / 2, top: Math.min(c.top, t.top) - gap - size, width: size, height: size };
}

/**
 * 行头 / 列头手柄该不该出现:
 *   行头 —— 悬停在第 1 列(行首)的单元格上
 *   列头 —— 悬停在第 1 行的单元格上
 *   两个都满足(左上角单元格):两个手柄都出
 * 合并单元格的表格不出手柄。
 */
export function whichHandles(cell: Element, table: HTMLTableElement): { row: boolean; col: boolean; pos: CellPos | null } {
  const pos = cellIndex(cell);
  if (!pos || hasMergedCells(table)) return { row: false, col: false, pos };
  return { row: pos.col === 0, col: pos.row === 0, pos };
}

/**
 * 弹出菜单放在手柄的哪一侧。返回菜单的左上角(视口坐标)。
 * 行菜单:优先从行下方展开、左缘对齐手柄;下方放不下翻到行上方;右缘不越出视口。
 * 列菜单:优先从列上方展开、水平居中;上方放不下翻到列下方;左右都不越出视口。
 */
export function menuPlacement(
  kind: "row" | "col",
  handle: HandleRect,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
  gap = 4,
): { left: number; top: number; flipped: boolean } {
  let left: number;
  let top: number;
  let flipped = false;
  if (kind === "row") {
    left = handle.left;
    top = handle.top + handle.height + gap;
    if (top + menu.height > viewport.height - margin) {
      top = handle.top - gap - menu.height;
      flipped = true;
    }
  } else {
    left = handle.left + handle.width / 2 - menu.width / 2;
    top = handle.top - gap - menu.height;
    if (top < margin) {
      top = handle.top + handle.height + gap;
      flipped = true;
    }
  }
  // 夹进视口
  left = Math.min(Math.max(margin, left), Math.max(margin, viewport.width - margin - menu.width));
  top = Math.min(Math.max(margin, top), Math.max(margin, viewport.height - margin - menu.height));
  return { left: Math.round(left), top: Math.round(top), flipped };
}

/* ───────────── 表格 → 文本 ───────────── */

/** 表格 / 单元格的最小结构:真的 HTMLTableElement 能直接传,测试里也能传最简替身。
 *  textContent 是 string | null(与 DOM 一致);colSpan 可选 */
export type CellLike = { textContent: string | null; colSpan?: number };
export type TableLike = { rows: ArrayLike<{ cells: ArrayLike<CellLike> }> };

function cellText(cell: CellLike): string {
  // 单元格里的换行在 Markdown 表格里写不了:压成空格;竖线会破坏列结构,转义掉
  return (cell.textContent ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
}

/** 表格 → Markdown(表头 + 分隔行 + 各行)。首行当表头(Markdown 表格必须有表头) */
export function tableToMarkdown(table: TableLike): string {
  const rows = Array.from(table.rows ?? []);
  if (rows.length === 0) return "";
  const width = rows.reduce((m, r) => Math.max(m, r.cells.length), 0);
  if (width === 0) return "";
  const line = (cells: ArrayLike<CellLike>): string => {
    const out: string[] = [];
    for (const c of Array.from(cells)) {
      // 合并单元格:按 colspan 占的列数重复写,保证每行列数一致
      for (let k = 0; k < Math.max(1, c.colSpan ?? 1); k++) out.push(cellText(c));
    }
    while (out.length < width) out.push("");
    return `| ${out.join(" | ")} |`;
  };
  const head = line(rows[0].cells);
  const sep = `| ${Array.from({ length: width }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map((r) => line(r.cells));
  return [head, sep, ...body].join("\n");
}

/** 表格 → CSV(RFC 4180:字段含逗号 / 引号 / 换行时用双引号包,内部的引号写成两个) */
export function tableToCsv(table: TableLike): string {
  const rows = Array.from(table.rows ?? []);
  const esc = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return rows
    .map((r) => Array.from(r.cells).map((c) => esc((c.textContent ?? "").replace(/\s+/g, " ").trim())).join(","))
    .join("\r\n");
}

/** 按某一列的单元格文字排序行(仅正文行;表头行不动)。返回新的行序号 */
export function sortRowIndexes(table: TableLike, col: number, order: "asc" | "desc", headerRows = 1): number[] {
  const rows = Array.from(table.rows ?? []);
  const head = rows.slice(0, headerRows).map((_, i) => i);
  const body = rows.slice(headerRows).map((r, i) => ({ i: i + headerRows, key: (r.cells[col]?.textContent ?? "").trim() }));
  // 同 tableOps.ts:不按拼音排中文(浏览器没有内置拼音排序,ICU 的中文序用户看不懂)
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  body.sort((a, b) => {
    const c = collator.compare(a.key, b.key);
    return order === "asc" ? c : -c;
  });
  return [...head, ...body.map((x) => x.i)];
}

/** 某一列的单元格是否全部居中 / 居左 / 居右 —— 用于判断"列对齐"按钮的开合状态 */
export function columnAlignment(
  table: { rows: ArrayLike<{ cells: ArrayLike<{ style?: { textAlign?: string } }> }> },
  col: number,
): "left" | "center" | "right" | null {
  const vals = new Set<string>();
  for (const r of Array.from(table.rows ?? [])) {
    const c = r.cells[col];
    if (!c) continue;
    const v = (c.style?.textAlign || "left").toLowerCase();
    if (v === "start") vals.add("left");
    else if (v === "end") vals.add("right");
    else if (v === "left" || v === "center" || v === "right") vals.add(v);
  }
  if (vals.size !== 1) return null;
  return ([...vals][0] as "left" | "center" | "right") ?? null;
}
