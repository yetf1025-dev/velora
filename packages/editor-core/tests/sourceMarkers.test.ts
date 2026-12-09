/**
 * SourceMarkers(光标处显示 Markdown 源码标记)回归:
 * ① 表格单元格内不显示 —— 行内 widget 里的 `](完整URL)` 会把单元格撑开,
 *    点一下表格里的链接整张表就重新布局(线上反馈:都不知道点到哪了)
 * ② 表格外仍然正常显示,功能不被误伤
 * ③ 点标记两半 = 两个可选光标位置 —— 开标记左半外侧 / 右半内侧,闭标记对称
 */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "../src";
import { SourceMarkers } from "../src/extensions/sourceMarkers";

const MD = `普通段落里有[外链](https://example.com/outside)。

| 编号 | 链接 |
| --- | --- |
| 1 | [表内](https://example.com/in-table) |
`;

function makeEditor(): Editor {
  return makeEditorWith(MD);
}

function makeEditorWith(markdown: string): Editor {
  return new Editor({
    element: document.createElement("div"),
    extensions: [...veloraBaseExtensions(), SourceMarkers],
    content: markdown,
    contentType: "markdown",
  });
}

/** 找到含指定文字的链接,把光标放进去,返回是否找到 */
function selectInsideLink(e: Editor, text: string): boolean {
  let pos: number | null = null;
  e.state.doc.descendants((node, at) => {
    if (pos !== null) return false;
    if (node.isText && node.text?.includes(text) && node.marks.some((m) => m.type.name === "link")) {
      pos = at + node.text.indexOf(text) + 1;
    }
    return true;
  });
  if (pos === null) return false;
  e.commands.setTextSelection(pos);
  return true;
}

function markerCount(e: Editor): number {
  return e.view.dom.querySelectorAll(".vl-md-marker").length;
}

function markerEl(e: Editor, edge: "start" | "end"): HTMLElement {
  const el = [...e.view.dom.querySelectorAll<HTMLElement>(".vl-md-marker")].find(
    (m) => m.getAttribute("data-md-edge") === edge,
  );
  if (!el) throw new Error(`没有找到 ${edge} 标记`);
  return el;
}

/** 模拟 PM 在 mouseup 时把一次点击交给 handleClick(标记左右半边) */
function clickMarker(e: Editor, marker: HTMLElement, half: "left" | "right"): boolean {
  Object.defineProperty(marker, "getBoundingClientRect", {
    value: () => ({ left: 100, right: 120, width: 20, top: 0, bottom: 16, height: 16 }) as DOMRect,
    configurable: true,
  });
  const clientX = half === "left" ? 101 : 119;
  let handled = false;
  const listener = (event: Event): void => {
    handled = !!e.view.someProp("handleClick", (f) => f(e.view, e.state.selection.from, event as MouseEvent));
  };
  marker.addEventListener("click", listener);
  marker.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX }));
  marker.removeEventListener("click", listener);
  return handled;
}

/** 行内标记 widget 的 side:外侧态开标记会翻成 1(PM 锚点落到标记之前) */
function markerSides(e: Editor): number[] {
  const set = e.view.someProp("decorations", (f) => f(e.state));
  if (!set) return [];
  return set
    .find()
    .map((d) => (d.type as { side?: number }).side)
    .filter((side): side is number => typeof side === "number");
}

/** 段落里每段连续文本是否带粗体 */
function boldRuns(e: Editor): { text: string; bold: boolean }[] {
  const runs: { text: string; bold: boolean }[] = [];
  e.state.doc.firstChild?.forEach((node) => {
    runs.push({ text: node.text ?? "", bold: node.marks.some((m) => m.type.name === "bold") });
  });
  return runs;
}

describe("SourceMarkers", () => {
  it("① 表格内不显示源码标记(否则长 URL 撑开单元格)", () => {
    const e = makeEditor();
    expect(selectInsideLink(e, "表内")).toBe(true);
    expect(markerCount(e)).toBe(0);
    e.destroy();
  });

  it("② 表格外照常显示 [文字](url)", () => {
    const e = makeEditor();
    expect(selectInsideLink(e, "外链")).toBe(true);
    expect(markerCount(e)).toBe(2);
    const markers = [...e.view.dom.querySelectorAll(".vl-md-marker")].map((m) => m.textContent);
    expect(markers.join("")).toContain("](https://example.com/outside)");
    e.destroy();
  });

  it("③ 开标记左半边 → 标记外侧:纯文本,源码标记仍显示", () => {
    const e = makeEditorWith("**一二三**");
    e.commands.setTextSelection(1);
    expect(clickMarker(e, markerEl(e, "start"), "left")).toBe(true);
    // 外侧:storedMarks 清空,标记仍显示(源码可见),开标记 side 翻转(光标锚到标记前)
    expect(e.state.storedMarks).toEqual([]);
    expect(markerCount(e)).toBe(2);
    expect(markerSides(e)).toEqual([1, 1]);

    e.view.dispatch(e.state.tr.insertText("测试"));
    expect(e.state.doc.textContent).toBe("测试一二三");
    expect(boldRuns(e)).toEqual([
      { text: "测试", bold: false },
      { text: "一二三", bold: true },
    ]);
    e.destroy();
  });

  it("④ 开标记右半边 → 标记内侧:继承粗体", () => {
    const e = makeEditorWith("**一二三**");
    e.commands.setTextSelection(1);

    expect(clickMarker(e, markerEl(e, "start"), "right")).toBe(true);
    // 内侧:显式继承这一段 marks(边界处 marks() 可能取不到)
    expect(e.state.storedMarks?.map((m) => m.type.name)).toEqual(["bold"]);
    expect(markerCount(e)).toBe(2);
    expect(markerSides(e)).toEqual([-1, 1]);

    e.view.dispatch(e.state.tr.insertText("测试"));
    expect(e.state.doc.textContent).toBe("测试一二三");
    expect(boldRuns(e)).toEqual([{ text: "测试一二三", bold: true }]);
    e.destroy();
  });

  it("⑤ 闭标记右半边 → 标记外侧:纯文本(WebKit 光标停在标记内侧)", () => {
    const e = makeEditorWith("**一二三**后");
    e.commands.setTextSelection(1);

    expect(clickMarker(e, markerEl(e, "end"), "right")).toBe(true);
    expect(e.state.storedMarks).toEqual([]);
    expect(markerCount(e)).toBe(2);
    // 闭标记不翻 side:WebKit 不接受标记之后的光标锚点
    expect(markerSides(e)).toEqual([-1, 1]);

    e.view.dispatch(e.state.tr.insertText("测试"));
    expect(e.state.doc.textContent).toBe("一二三测试后");
    expect(boldRuns(e)).toEqual([
      { text: "一二三", bold: true },
      { text: "测试后", bold: false },
    ]);
    e.destroy();
  });

  it("⑥ 闭标记左半边 → 标记内侧:继承粗体", () => {
    const e = makeEditorWith("**一二三**后");
    e.commands.setTextSelection(1);

    expect(clickMarker(e, markerEl(e, "end"), "left")).toBe(true);
    expect(e.state.storedMarks?.map((m) => m.type.name)).toEqual(["bold"]);
    expect(markerCount(e)).toBe(2);

    e.view.dispatch(e.state.tr.insertText("测试"));
    expect(e.state.doc.textContent).toBe("一二三测试后");
    expect(boldRuns(e)).toEqual([
      { text: "一二三测试", bold: true },
      { text: "后", bold: false },
    ]);
    e.destroy();
  });

  it("⑦ 只读编辑器(阅读者)不接管标记点击", () => {
    const e = makeEditorWith("**一二三**");
    e.setEditable(false);
    e.commands.setTextSelection(1);
    expect(clickMarker(e, markerEl(e, "start"), "left")).toBe(false);
    expect(e.state.storedMarks ?? null).toBeNull();
    e.destroy();
  });
});
