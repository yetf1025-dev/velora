/**
 * TableTools 行列增删:操作必须作用在「悬停的那一行/列」上。
 *
 * 线上问题:删除列永远删第一列。根因是 runCommand 里用 table.left + 1 作为
 * 目标点去 posAtCoords,横坐标永远是表格最左侧,于是无论悬停哪一列,选中位置
 * 都落在第 1 列;删除行之所以正常,是因为纵坐标取自目标行。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "@velora/editor-core";
import { TableTools } from "../src/components/TableTools";

const TABLE_HTML = `<table>
  <thead><tr><th>A1</th><th>B1</th><th>C1</th></tr></thead>
  <tbody>
    <tr><td>A2</td><td>B2</td><td>C2</td></tr>
    <tr><td>A3</td><td>B3</td><td>C3</td></tr>
  </tbody>
</table>`;

let editor: Editor;
let host: HTMLDivElement;
let root: Root;

/** 表格的纯文本内容,按行/列展开,便于断言结构(空单元格为 "") */
function grid(): string[][] {
  const table = editor.state.doc.firstChild;
  const rows: string[][] = [];
  table?.forEach(row => {
    const cells: string[] = [];
    row.forEach(cell => cells.push(cell.textContent));
    rows.push(cells);
  });
  return rows;
}

/** 按「第几行第几列」取 DOM 单元格(含 thead) */
function cellAt(row: number, col: number): HTMLElement {
  const tr = editor.view.dom.querySelectorAll("tr")[row];
  return tr.querySelectorAll<HTMLElement>("th, td")[col];
}

function hover(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });
}

function toolButton(label: string): HTMLButtonElement {
  const btn = Array.from(document.querySelectorAll<HTMLButtonElement>(".w-tbl-tools button")).find(
    b => b.textContent === label,
  );
  if (!btn) throw new Error(`工具条上没有「${label}」按钮`);
  return btn;
}

function pressTool(label: string): void {
  const btn = toolButton(label);
  act(() => {
    btn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor = new Editor({ element: el, extensions: veloraBaseExtensions(), content: TABLE_HTML });

  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<TableTools editor={editor} />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  editor.destroy();
  host.remove();
  vi.unstubAllGlobals();
});

describe("TableTools · 删除列", () => {
  it("悬停第 2 列删第 2 列(不能永远删第一列)", () => {
    hover(cellAt(0, 1));
    pressTool("删除列");

    expect(grid()).toEqual([
      ["A1", "C1"],
      ["A2", "C2"],
      ["A3", "C3"],
    ]);
  });

  it("悬停第 3 列删第 3 列", () => {
    hover(cellAt(0, 2));
    pressTool("删除列");

    expect(grid()).toEqual([
      ["A1", "B1"],
      ["A2", "B2"],
      ["A3", "B3"],
    ]);
  });
});

describe("TableTools · 插入列", () => {
  it("在第 2 列右侧插入,插到第 2 列之后", () => {
    hover(cellAt(0, 1));
    pressTool("→插入列");

    expect(grid()).toEqual([
      ["A1", "B1", "", "C1"],
      ["A2", "B2", "", "C2"],
      ["A3", "B3", "", "C3"],
    ]);
  });
});

describe("TableTools · 行操作(回归)", () => {
  it("悬停第 2 行删第 2 行", () => {
    hover(cellAt(1, 0));
    pressTool("删除行");

    expect(grid()).toEqual([
      ["A1", "B1", "C1"],
      ["A3", "B3", "C3"],
    ]);
  });
});
