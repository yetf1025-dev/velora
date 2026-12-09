/**
 * 表格行列定位(lib/tableGeometry.ts)。
 * 这些函数算错了会"删错行 / 删错列",所以逐条守:
 *   悬停位置 → 行列序号、行头 / 列头手柄、菜单位置、表格 → Markdown / CSV、排序。
 * 结构依据是线上真实表格(见文件头注释)。
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  cellAt,
  cellIndex,
  colHandleRect,
  columnAlignment,
  firstRowIsHeader,
  hasMergedCells,
  menuPlacement,
  rowHandleRect,
  sortRowIndexes,
  tableSize,
  tableToCsv,
  tableToMarkdown,
  whichHandles,
} from "../src/lib/tableGeometry";

/** 造一张 3 行 × 3 列的表,首行是 <th>(与线上结构一致:表头在 tbody 里) */
function makeTable(opts: { header?: boolean; rows?: number; cols?: number; merge?: "colspan" | "rowspan"; text?: string[][] } = {}): HTMLTableElement {
  const rows = opts.rows ?? opts.text?.length ?? 3;
  const cols = opts.cols ?? opts.text?.[0]?.length ?? 3;
  const table = document.createElement("table");
  const tbody = document.createElement("tbody");
  for (let r = 0; r < rows; r++) {
    const tr = document.createElement("tr");
    for (let c = 0; c < cols; c++) {
      const cell = document.createElement(opts.header !== false && r === 0 ? "th" : "td");
      cell.textContent = opts.text?.[r]?.[c] ?? `r${r}c${c}`;
      if (opts.merge === "colspan" && r === 1 && c === 0) cell.setAttribute("colspan", "2");
      if (opts.merge === "rowspan" && r === 1 && c === 0) cell.setAttribute("rowspan", "2");
      tr.appendChild(cell);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  return table;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("cellIndex:单元格 → 行列序号", () => {
  it("按 DOM 顺序数", () => {
    const t = makeTable();
    expect(cellIndex(t.rows[0].cells[0])).toEqual({ row: 0, col: 0 });
    expect(cellIndex(t.rows[1].cells[2])).toEqual({ row: 1, col: 2 });
    expect(cellIndex(t.rows[2].cells[1])).toEqual({ row: 2, col: 1 });
  });

  it("单元格的父元素不是 <tr> → null(传错了元素)", () => {
    const t = makeTable();
    const inner = document.createElement("span");
    t.rows[0].cells[0].appendChild(inner);
    expect(cellIndex(inner)).toBeNull();
    expect(cellIndex(t)).toBeNull();
  });
});

describe("whichHandles:行头 / 列头手柄该不该出现", () => {
  it("悬停在第 1 列 → 出行头;第 1 行 → 出列头", () => {
    const t = makeTable();
    expect(whichHandles(t.rows[1].cells[0], t)).toEqual({ row: true, col: false, pos: { row: 1, col: 0 } });
    expect(whichHandles(t.rows[0].cells[1], t)).toEqual({ row: false, col: true, pos: { row: 0, col: 1 } });
  });

  it("左上角单元格:两个手柄都出", () => {
    const t = makeTable();
    expect(whichHandles(t.rows[0].cells[0], t)).toEqual({ row: true, col: true, pos: { row: 0, col: 0 } });
  });

  it("既不在第 1 行也不在第 1 列 → 都不出", () => {
    const t = makeTable();
    expect(whichHandles(t.rows[1].cells[1], t)).toEqual({ row: false, col: false, pos: { row: 1, col: 1 } });
  });

  it("有合并单元格的表格:都不出手柄(行列序号在合并后不一一对应)", () => {
    for (const merge of ["colspan", "rowspan"] as const) {
      const t = makeTable({ merge });
      expect(hasMergedCells(t), merge).toBe(true);
      expect(whichHandles(t.rows[1].cells[0], t), merge).toEqual({ row: false, col: false, pos: { row: 1, col: 0 } });
    }
  });
});

describe("表头 / 尺寸 / 取单元格", () => {
  it("首行是 <th> → 是表头;首行是 <td> → 不是", () => {
    expect(firstRowIsHeader(makeTable())).toBe(true);
    expect(firstRowIsHeader(makeTable({ header: false }))).toBe(false);
  });

  it("空表格:不算表头,尺寸 0×0", () => {
    const t = document.createElement("table");
    expect(firstRowIsHeader(t)).toBe(false);
    expect(tableSize(t)).toEqual({ rows: 0, cols: 0 });
  });

  it("行数 / 列数(列数取最长的一行)", () => {
    expect(tableSize(makeTable({ rows: 4, cols: 2 }))).toEqual({ rows: 4, cols: 2 });
  });

  it("cellAt:越界返回 null,不抛错", () => {
    const t = makeTable();
    expect(cellAt(t, 1, 1)?.textContent).toBe("r1c1");
    expect(cellAt(t, 9, 0)).toBeNull();
    expect(cellAt(t, 0, 9)).toBeNull();
  });
});

describe("手柄与菜单位置", () => {
  const cell = { getBoundingClientRect: () => ({ left: 100, top: 200, width: 80, height: 40 }) } as Element;
  const table = { getBoundingClientRect: () => ({ left: 100, top: 200, width: 240, height: 120 }) } as Element;

  it("行头手柄:贴在单元格左外侧、垂直居中", () => {
    const r = rowHandleRect(cell, table, 6, 14);
    expect(r).toEqual({ left: 80, top: 213, width: 14, height: 14 });
  });

  it("列头手柄:贴在单元格上外侧、水平居中", () => {
    const r = colHandleRect(cell, table, 6, 14);
    expect(r).toEqual({ left: 133, top: 180, width: 14, height: 14 });
  });

  it("表格自己被滚动裁掉一部分时,手柄不跑到表格外面(取单元格与表格的较小者)", () => {
    // 单元格在表格可视区左外侧(横向滚动了):行头贴表格左缘,不贴单元格
    const scrolled = { getBoundingClientRect: () => ({ left: 40, top: 200, width: 80, height: 40 }) } as Element;
    expect(rowHandleRect(scrolled, table).left).toBe(80);
  });

  it("行菜单:从行下方展开、左缘对齐手柄", () => {
    const h = rowHandleRect(cell, table);
    const p = menuPlacement("row", h, { width: 180, height: 120 }, { width: 1280, height: 720 });
    expect(p).toEqual({ left: 80, top: 231, flipped: false });
  });

  it("行菜单:下方放不下 → 翻到行上方", () => {
    const h = { left: 80, top: 660, width: 14, height: 14 };
    const p = menuPlacement("row", h, { width: 180, height: 120 }, { width: 1280, height: 720 });
    expect(p.flipped).toBe(true);
    expect(p.top).toBe(660 - 4 - 120);
  });

  it("列菜单:从列上方展开、水平居中", () => {
    const h = colHandleRect(cell, table);
    const p = menuPlacement("col", h, { width: 180, height: 120 }, { width: 1280, height: 720 });
    // 手柄中心在 x=140,菜单宽 180 → 左缘 50
    expect(p).toEqual({ left: 50, top: 56, flipped: false });
  });

  it("列菜单:上方放不下 → 翻到列下方", () => {
    const h = { left: 600, top: 20, width: 14, height: 14 };
    const p = menuPlacement("col", h, { width: 180, height: 120 }, { width: 1280, height: 720 });
    expect(p.flipped).toBe(true);
    expect(p.top).toBe(20 + 14 + 4);
  });

  it("菜单不越出视口:左右都夹进来", () => {
    const nearLeft = { left: -40, top: 300, width: 14, height: 14 };
    expect(menuPlacement("row", nearLeft, { width: 180, height: 100 }, { width: 1280, height: 720 }).left).toBe(8);
    const nearRight = { left: 1200, top: 300, width: 14, height: 14 };
    expect(menuPlacement("row", nearRight, { width: 180, height: 100 }, { width: 1280, height: 720 }).left).toBe(1280 - 8 - 180);
  });

  it("菜单比视口还高:顶边贴 margin,不返回负数", () => {
    const h = { left: 80, top: 300, width: 14, height: 14 };
    const p = menuPlacement("row", h, { width: 180, height: 2000 }, { width: 1280, height: 720 });
    expect(p.top).toBe(8);
  });
});

describe("表格 → Markdown", () => {
  it("表头 + 分隔行 + 各行", () => {
    const t = makeTable({ text: [["名称", "数量"], ["苹果", "3"], ["梨", "5"]] });
    expect(tableToMarkdown(t)).toBe(["| 名称 | 数量 |", "| --- | --- |", "| 苹果 | 3 |", "| 梨 | 5 |"].join("\n"));
  });

  it("首行不是 <th> 时也把第一行当表头(Markdown 表格必须有表头)", () => {
    expect(tableToMarkdown(makeTable({ header: false, rows: 2, cols: 1, text: [["列"], ["值"]] }))).toBe("| 列 |\n| --- |\n| 值 |");
  });

  it("单元格里的竖线会破坏列结构:转义掉", () => {
    const t = makeTable({ rows: 2, cols: 1, text: [["表达式"], ["a | b"]] });
    expect(tableToMarkdown(t)).toBe("| 表达式 |\n| --- |\n| a \\| b |");
  });

  it("单元格里的换行压成空格", () => {
    const t = makeTable({ rows: 2, cols: 1, text: [["说明"], ["第一行\n第二行"]] });
    expect(tableToMarkdown(t)).toContain("| 第一行 第二行 |");
  });

  it("某一行单元格少:补空列(保证每行列数一致)", () => {
    // 直接造 DOM:第二行只有 1 个单元格
    const t = document.createElement("table");
    t.innerHTML = "<tr><td>a</td><td>b</td></tr><tr><td>c</td></tr>";
    expect(tableToMarkdown(t)).toBe("| a | b |\n| --- | --- |\n| c |  |");
  });

  it("合并单元格(colspan):按占的列数重复写,保证每行列数一致", () => {
    const t = document.createElement("table");
    t.innerHTML = "<tr><td>a</td><td colspan=\"2\">b</td></tr><tr><td>c</td><td>d</td><td>e</td></tr>";
    expect(tableToMarkdown(t)).toBe("| a | b | b |\n| --- | --- | --- |\n| c | d | e |");
  });

  it("空表格 → 空字符串", () => {
    expect(tableToMarkdown(document.createElement("table"))).toBe("");
  });
});

describe("表格 → CSV", () => {
  it("默认:逗号分隔,CRLF 换行", () => {
    const t = makeTable({ text: [["名称", "数量"], ["苹果", "3"]] });
    expect(tableToCsv(t)).toBe("名称,数量\r\n苹果,3");
  });

  it("字段含逗号 / 引号 / 换行:用双引号包,内部引号翻倍(RFC 4180)", () => {
    const t = makeTable({ rows: 1, cols: 1, text: [['他说"你好",然后走了']] });
    expect(tableToCsv(t)).toBe('"他说""你好"",然后走了"');
  });
});

describe("按列排序", () => {
  it("表头行不动,正文按该列文字排序(数字按数值比)", () => {
    const t = makeTable({ rows: 4, cols: 2, text: [["序号", "名称"], ["10", "甲"], ["2", "乙"], ["1", "丙"]] });
    expect(sortRowIndexes(t, 0, "asc")).toEqual([0, 3, 2, 1]);
    expect(sortRowIndexes(t, 0, "desc")).toEqual([0, 1, 2, 3]);
  });

  it("中文按字符排序(不按拼音:浏览器没有内置拼音排序),结果稳定", () => {
    // 码点:丙 U+4E19 < 乙 U+4E59 < 甲 U+7532
    const t = makeTable({ rows: 4, cols: 1, text: [["名"], ["甲"], ["乙"], ["丙"]] });
    expect(sortRowIndexes(t, 0, "asc")).toEqual([0, 3, 2, 1]);
  });

  it("没有表头行时(headerRows=0)全部参与排序", () => {
    const t = makeTable({ rows: 3, cols: 1, text: [["c"], ["a"], ["b"]] });
    expect(sortRowIndexes(t, 0, "asc", 0)).toEqual([1, 2, 0]);
  });
});

describe("列对齐", () => {
  it("整列对齐方式一致 → 返回它;不一致 → null", () => {
    const t = makeTable({ rows: 3, cols: 2 });
    for (const r of Array.from(t.rows)) (r.cells[1] as HTMLElement).style.textAlign = "center";
    expect(columnAlignment(t, 1)).toBe("center");
    expect(columnAlignment(t, 0)).toBe("left"); // 没设过 = 默认左对齐
    (t.rows[2].cells[1] as HTMLElement).style.textAlign = "right";
    expect(columnAlignment(t, 1)).toBeNull();
  });
});
