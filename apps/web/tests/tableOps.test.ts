/**
 * 表格结构操作(lib/tableOps.ts):排序、行 / 列对齐。
 * 在真实编辑器上跑(这些操作直接改 ProseMirror 文档节点,替身测不出真实结构)。
 *
 * 踩过的坑(2026-11-25):ProseMirror 的 forEach 回调是 (node, offset, index) ——
 * 第二个是【偏移量】,第三个才是序号。把第二个当序号,按行列过滤永远对不上,
 * setTableAlign 对任何目标都返回 false。下面的用例全部针对真实表格结构。
 */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { contentExtensions } from "../src/pages/DocPage";
import { sortTableByColumn, setTableAlign, tableAt, tableColumnAlign } from "../src/lib/tableOps";

const MD = "| 序号 | 名称 |\n| --- | --- |\n| 10 | 甲 |\n| 2 | 乙 |\n| 1 | 丙 |\n";
const BIG_MD = `前一段。

${MD}
后一段。
`;

function make(md = MD): Editor {
  return new Editor({ extensions: contentExtensions(), content: md, contentType: "markdown" });
}
/** 表格在文档里的位置(顶层块) */
const tablePosOf = (ed: Editor): number => {
  let pos = -1;
  ed.state.doc.forEach((n, offset) => {
    if (n.type.name === "table" && pos < 0) pos = offset;
  });
  return pos;
};
/** 每一行每格的文字 */
const grid = (ed: Editor): string[][] => {
  const out: string[][] = [];
  tableAt(ed.state.doc, tablePosOf(ed) + 1)!.node.forEach((row) => {
    const r: string[] = [];
    row.forEach((c) => r.push(c.textContent));
    out.push(r);
  });
  return out;
};
/** 每一行每格的对齐 */
const aligns = (ed: Editor): (string | null)[][] => {
  const out: (string | null)[][] = [];
  tableAt(ed.state.doc, tablePosOf(ed) + 1)!.node.forEach((row) => {
    const r: (string | null)[] = [];
    row.forEach((c) => r.push(c.attrs.align ?? null));
    out.push(r);
  });
  return out;
};

describe("tableAt:找表格节点", () => {
  it("表格内任意位置都能找到;表格外返回 null", () => {
    const ed = make(BIG_MD);
    expect(tableAt(ed.state.doc, 0)).toBeNull(); // 文档开头(第一段之前)
    expect(tableAt(ed.state.doc, 1)).toBeNull(); // 第一段里
    const t = tableAt(ed.state.doc, tablePosOf(ed) + 1)!;
    expect(t.node.type.name).toBe("table");
    expect(tableAt(ed.state.doc, tablePosOf(ed) + 2)!.pos).toBe(t.pos);
  });

  it("边界语义:块起点归上一块、块终点归本块(与 ProseMirror 选区 / blockIdAt 一致)", () => {
    const ed = make(BIG_MD);
    const pos = tablePosOf(ed);
    const size = tableAt(ed.state.doc, pos + 1)!.node.nodeSize;
    const firstPara = (() => { let p = -1; ed.state.doc.forEach((_n, o) => { if (p < 0) p = o; }); return p; })();
    const firstParaSize = ed.state.doc.firstChild!.nodeSize;
    // 表格的起点 pos:光标在表格最前面,属于上一块(第一段)的末尾
    expect(tableAt(ed.state.doc, pos)).toBeNull();
    // pos + 1 是表格内部第一个位置
    expect(tableAt(ed.state.doc, pos + 1)!.pos).toBe(pos);
    // 表格的终点 pos + size:仍在表格内(光标在表格最后)
    expect(tableAt(ed.state.doc, pos + size)!.pos).toBe(pos);
    // 再往后一格就是最后一段
    expect(tableAt(ed.state.doc, pos + size + 1)).toBeNull();
    // 第一段:起点不算,终点算(终点 = 表格起点,归表格)
    expect(tableAt(ed.state.doc, firstPara)).toBeNull();
    void firstParaSize;
  });

  it("表格是文档的第一个块:位置 0 仍不算在表格内,1 算", () => {
    const ed = make(); // 文档只有一张表
    expect(tableAt(ed.state.doc, 0)).toBeNull();
    expect(tableAt(ed.state.doc, 1)!.pos).toBe(0);
  });
});

describe("sortTableByColumn:按列排序", () => {
  it("数字按数值排(10 在 2 后面),表头行不动", () => {
    const ed = make();
    const tr = ed.state.tr;
    expect(sortTableByColumn(tr, tablePosOf(ed), 0, "asc")).toBe(true);
    ed.view.dispatch(tr);
    expect(grid(ed)).toEqual([
      ["序号", "名称"],
      ["1", "丙"],
      ["2", "乙"],
      ["10", "甲"],
    ]);
  });

  it("降序", () => {
    const ed = make();
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "desc");
    ed.view.dispatch(tr);
    expect(grid(ed).map((r) => r[0])).toEqual(["序号", "10", "2", "1"]);
  });

  it("中文列:按字符排序(不按拼音 —— 浏览器没有内置拼音排序),结果稳定可复现", () => {
    // 码点:甲 U+7532、乙 U+4E59、丙 U+4E19 → 码点序 升序 丙 乙 甲
    const ed = make();
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 1, "asc");
    ed.view.dispatch(tr);
    expect(grid(ed).map((r) => r[1])).toEqual(["名称", "丙", "乙", "甲"]);
    const tr2 = ed.state.tr;
    sortTableByColumn(tr2, tablePosOf(ed), 1, "desc");
    ed.view.dispatch(tr2);
    expect(grid(ed).map((r) => r[1])).toEqual(["名称", "甲", "乙", "丙"]);
  });

  it("英文不区分大小写(大写字母的码点比小写小,区分大小写时 Z 会排到 a 前面)", () => {
    // 码点序(区分大小写):Z < a < b;不区分大小写:a < b < Z
    const ed = make("| k |\n| --- |\n| b |\n| Z |\n| a |\n");
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "asc");
    ed.view.dispatch(tr);
    expect(grid(ed).map((r) => r[0])).toEqual(["k", "a", "b", "Z"]);
  });

  it("只差大小写的两个值:稳定的次序(区分大小写时 A 排在 a 前;不区分时保持原顺序)", () => {
    // 这组数据专门守 sensitivity: "base":去掉它之后 A 会排到 a 前面
    const ed = make("| k |\n| --- |\n| a |\n| A |\n");
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "asc");
    ed.view.dispatch(tr);
    expect(grid(ed).map((r) => r[0])).toEqual(["k", "a", "A"]);
  });

  it("空表格的列对齐是 null(没有任何单元格可看)", () => {
    const ed = new Editor({ extensions: contentExtensions(), content: "| a |\n| --- |\n", contentType: "markdown" });
    // 只有表头没有正文:列 0 存在且有单元格,但列 1 不存在
    const pos = tablePosOf(ed);
    expect(tableColumnAlign(tableAt(ed.state.doc, pos + 1)!.node, 1)).toBeNull();
  });

  it("数字开头 / 小数 / 百分比按数值排", () => {
    const ed = make("| v |\n| --- |\n| 10% |\n| 3.5% |\n| 2% |\n");
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "asc");
    ed.view.dispatch(tr);
    expect(grid(ed).map((r) => r[0])).toEqual(["v", "2%", "3.5%", "10%"]);
  });

  it("行里的单元格内容整体跟着走(不串行)", () => {
    const ed = make();
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "asc");
    ed.view.dispatch(tr);
    // 10 对应 甲:排序后它仍在最后一行
    expect(grid(ed)[3]).toEqual(["10", "甲"]);
  });

  it("列号超出列数:按最后一列排(不崩、不返回 false)", () => {
    const ed = make(); // 2 列:序号 10/2/1,名称 甲/乙/丙
    const tr = ed.state.tr;
    expect(sortTableByColumn(tr, tablePosOf(ed), 99, "asc")).toBe(true);
    ed.view.dispatch(tr);
    // 最后一列是名称:码点序 升序 丙 乙 甲
    expect(grid(ed).map((r) => r[1])).toEqual(["名称", "丙", "乙", "甲"]);
  });

  it("比较前去掉首尾空白(「 10 」和「10」是同一个键)", () => {
    const ed = make("| v |\n| --- |\n| 10 |\n| 2 |\n| 1 |\n");
    const pos = tablePosOf(ed);
    // 第 1 个正文行(行序号 1)第 1 格:遍历文档找 "10" 这个文本块,不手算位置
    let textPos = -1;
    ed.state.doc.descendants((n, at) => {
      if (textPos < 0 && n.isTextblock && n.textContent === "10") textPos = at + 1;
    });
    expect(textPos, "没找到内容为 10 的段落").toBeGreaterThan(-1);
    // 把它整段替换成前后带空格的
    ed.view.dispatch(ed.state.tr.insertText(" 10 ", textPos, textPos + 2));
    expect(grid(ed)[1][0]).toBe(" 10 ");
    const tr = ed.state.tr;
    sortTableByColumn(tr, pos, 0, "asc");
    ed.view.dispatch(tr);
    expect(grid(ed).map((r) => r[0])).toEqual(["v", "1", "2", " 10 "]);
  });

  it("表格前后的大段内容不受影响", () => {
    const ed = make(BIG_MD);
    const before = ed.getMarkdown();
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "asc");
    ed.view.dispatch(tr);
    const after = ed.getMarkdown();
    expect(after).toContain("前一段。");
    expect(after).toContain("后一段。");
    expect(after).not.toBe(before);
  });

  it("表格的 blockId 不变(它也是协作段落锁的键)", () => {
    const ed = make();
    const before = tableAt(ed.state.doc, tablePosOf(ed) + 1)!.node.attrs.blockId;
    const tr = ed.state.tr;
    sortTableByColumn(tr, tablePosOf(ed), 0, "asc");
    ed.view.dispatch(tr);
    expect(tableAt(ed.state.doc, tablePosOf(ed) + 1)!.node.attrs.blockId).toBe(before);
  });

  it("只有一个正文行 / 没有正文行 → 不排,返回 false", () => {
    for (const md of ["| a |\n| --- |\n| 1 |\n", "| a |\n| --- |\n"]) {
      const ed = make(md);
      const tr = ed.state.tr;
      expect(sortTableByColumn(tr, tablePosOf(ed), 0, "asc"), md).toBe(false);
      expect(tr.docChanged).toBe(false);
    }
  });

  it("合并单元格的表格不排(行列不一一对应,排了会错位)", () => {
    // 用事务直接给一个单元格加 colspan(HTML 表格在本项目里不会被解析成 table 节点)
    const ed = make("| a | b |\n| --- | --- |\n| 2 | x |\n| 1 | y |\n");
    const pos = tablePosOf(ed);
    const table = tableAt(ed.state.doc, pos + 1)!.node;
    // 第 2 行第 1 格的位置
    let cellPos = -1;
    let rowOffset = pos + 1;
    table.forEach((row, _o, r) => {
      if (r === 2) cellPos = rowOffset + 1;
      rowOffset += row.nodeSize;
    });
    const cell = ed.state.doc.nodeAt(cellPos)!;
    const tr0 = ed.state.tr.setNodeMarkup(cellPos, undefined, { ...cell.attrs, colspan: 2 });
    ed.view.dispatch(tr0);
    // 现在这一行只有 1 个单元格、占 2 列
    const tr = ed.state.tr;
    expect(sortTableByColumn(tr, pos, 0, "asc", 1)).toBe(false);
    expect(tr.docChanged).toBe(false);
  });

  it("位置不对 / 越界 / 不是表格 → false,不抛错", () => {
    const ed = make(BIG_MD);
    expect(sortTableByColumn(ed.state.tr, 1, 0, "asc")).toBe(false); // 第一段的位置
    // nodeAt 对越界位置会抛 RangeError:必须先判范围
    for (const bad of [9999, -1, 0.5, Number.NaN]) {
      expect(() => sortTableByColumn(ed.state.tr, bad, 0, "asc"), `pos=${bad}`).not.toThrow();
      expect(sortTableByColumn(ed.state.tr, bad, 0, "asc"), `pos=${bad}`).toBe(false);
      expect(() => setTableAlign(ed.state.tr, bad, { kind: "all" }, "left"), `align pos=${bad}`).not.toThrow();
    }
    expect(setTableAlign(ed.state.tr, 1, { kind: "all" }, "left")).toBe(false);
  });
});

describe("setTableAlign:行 / 列对齐(会进 Markdown)", () => {
  it("按列:整列设为居中", () => {
    const ed = make();
    const tr = ed.state.tr;
    expect(setTableAlign(tr, tablePosOf(ed), { kind: "col", col: 1 }, "center")).toBe(true);
    ed.view.dispatch(tr);
    expect(aligns(ed)).toEqual([
      [null, "center"],
      [null, "center"],
      [null, "center"],
      [null, "center"],
    ]);
  });

  it("按行:只有那一行设对齐", () => {
    const ed = make();
    const tr = ed.state.tr;
    expect(setTableAlign(tr, tablePosOf(ed), { kind: "row", row: 2 }, "center")).toBe(true);
    ed.view.dispatch(tr);
    const a = aligns(ed);
    expect(a[2]).toEqual(["center", "center"]);
    expect(a[0]).toEqual([null, null]);
    expect(a[1]).toEqual([null, null]);
    expect(a[3]).toEqual([null, null]);
  });

  it("整个表格", () => {
    const ed = make();
    const tr = ed.state.tr;
    expect(setTableAlign(tr, tablePosOf(ed), { kind: "all" }, "right")).toBe(true);
    ed.view.dispatch(tr);
    expect(aligns(ed).every((r) => r.every((x) => x === "right"))).toBe(true);
  });

  it("整列已是该对齐 → 再设一次就清除(按钮是开关)", () => {
    const ed = make();
    let tr = ed.state.tr;
    setTableAlign(tr, tablePosOf(ed), { kind: "col", col: 0 }, "center");
    ed.view.dispatch(tr);
    expect(tableColumnAlign(tableAt(ed.state.doc, tablePosOf(ed) + 1)!.node, 0)).toBe("center");
    tr = ed.state.tr;
    setTableAlign(tr, tablePosOf(ed), { kind: "col", col: 0 }, "center");
    ed.view.dispatch(tr);
    expect(tableColumnAlign(tableAt(ed.state.doc, tablePosOf(ed) + 1)!.node, 0)).toBe("left");
  });

  it("越界的行 / 列 → false,不改文档", () => {
    const ed = make();
    for (const target of [{ kind: "col", col: 9 } as const, { kind: "row", row: 9 } as const]) {
      const tr = ed.state.tr;
      expect(setTableAlign(tr, tablePosOf(ed), target, "left")).toBe(false);
      expect(tr.docChanged).toBe(false);
    }
});

  it("tableColumnAlign:列内对齐不一致 → null;没有该列 → null;null 属性当左对齐", () => {
    const ed = make();
    const pos = tablePosOf(ed);
    const table0 = tableAt(ed.state.doc, pos + 1)!.node;
    expect(tableColumnAlign(table0, 0)).toBe("left"); // 全是 null = 左对齐
    expect(tableColumnAlign(table0, 99)).toBeNull(); // 没有这一列
    // 只把第 2 行第 1 格设居中 → 列内不一致
    const tr = ed.state.tr;
    setTableAlign(tr, pos, { kind: "row", row: 1 }, "center");
    ed.view.dispatch(tr);
    const table1 = tableAt(ed.state.doc, pos + 1)!.node;
    expect(tableColumnAlign(table1, 0)).toBeNull();
    // 整列居中
    const tr2 = ed.state.tr;
    setTableAlign(tr2, pos, { kind: "col", col: 0 }, "center");
    ed.view.dispatch(tr2);
    expect(tableColumnAlign(tableAt(ed.state.doc, pos + 1)!.node, 0)).toBe("center");
  });

  it("对齐会写进 Markdown(GFM 的 :---:),再读回来还是居中 —— 所以它是文档内容,会产生新版本", () => {
    const ed = make();
    const tr = ed.state.tr;
    setTableAlign(tr, tablePosOf(ed), { kind: "col", col: 1 }, "center");
    ed.view.dispatch(tr);
    const md = ed.getMarkdown();
    expect(md).toMatch(/\| ---\s*\|\s*:---:\s*\|/);
    const again = make(md);
    expect(tableColumnAlign(tableAt(again.state.doc, tablePosOf(again) + 1)!.node, 1)).toBe("center");
    expect(tableColumnAlign(tableAt(again.state.doc, tablePosOf(again) + 1)!.node, 0)).toBe("left");
  });
});
