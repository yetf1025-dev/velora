/**
 * MarkdownPaste:源码模式复制的 markdown 粘贴不再损坏。
 * 用真实 Editor(与 Web/桌面同一扩展集)直调 handlePaste,覆盖三类剪贴板形态
 * 与代码上下文回落;末尾做 md round-trip 断言(事故即出在保存转义链路)。
 */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { veloraBaseExtensions } from "@velora/editor-core";
import { hasMarkdownStructure, hasSemanticHtml } from "@velora/editor-core";

function makeEditor(): Editor {
  return new Editor({ extensions: veloraBaseExtensions(), content: "" });
}

/** 伪 ClipboardEvent:只提供 handlePaste 用到的接口 */
function pasteEvent(plain: string, html?: string): ClipboardEvent {
  return {
    clipboardData: {
      getData: (type: string) => (type === "text/plain" ? plain : type === "text/html" ? (html ?? "") : ""),
    },
    preventDefault: () => {},
  } as unknown as ClipboardEvent;
}

/** 按 ProseMirror 语义逐插件调用 handlePaste,任一接管即停 */
function runPaste(ed: Editor, plain: string, html?: string): boolean {
  const ev = pasteEvent(plain, html);
  for (const plugin of ed.state.plugins) {
    const fn = (plugin.props as { handlePaste?: (view: Editor["view"], event: ClipboardEvent, slice: Slice) => boolean }).handlePaste;
    if (typeof fn === "function" && fn(ed.view, ev, Slice.empty)) return true;
  }
  return false;
}

const REPORT_MD = [
  "# 测试报告",
  "",
  "> 结论:通过",
  "",
  "| 项 | 值 |",
  "|---|---|",
  "| 并发 | 4 |",
  "",
  "**粗体结论**与 `行内代码`",
].join("\n");

/** 源码模式(CodeMirror/VS Code)复制形态:高亮 span 泥,无语义标签 */
const HIGHLIGHT_HTML =
  '<div><span style="color:#b392f0"># 测试报告</span></div>\n<div><span style="color:#9ecbff">&gt; 结论:通过</span></div>';

describe("hasSemanticHtml / hasMarkdownStructure 纯函数", () => {
  it("div/span/br/font 高亮容器不算语义结构", () => {
    expect(hasSemanticHtml(HIGHLIGHT_HTML)).toBe(false);
    expect(hasSemanticHtml('<font color="red">x</font><br>')).toBe(false);
  });
  it("段落/标题/表格/加粗等标签算语义结构", () => {
    for (const html of ["<p>x</p>", "<h2>x</h2>", "<table><tr><td>1</td></tr></table>", "<strong>x</strong>", '<a href="#">x</a>', "<pre>x</pre>"]) {
      expect(hasSemanticHtml(html)).toBe(true);
    }
  });
  it("纯段落散文无结构;标题/引用/带格式行内则有", () => {
    expect(hasMarkdownStructure({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "散文" }] }] })).toBe(false);
    expect(hasMarkdownStructure({ type: "doc", content: [{ type: "heading" }] })).toBe(true);
    expect(hasMarkdownStructure({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "bold" }] }] }] })).toBe(true);
  });
});

describe("MarkdownPaste handlePaste", () => {
  it("源码模式形态(text/plain md + 高亮 span 泥):解析为结构化内容", () => {
    const ed = makeEditor();
    expect(runPaste(ed, REPORT_MD, HIGHLIGHT_HTML)).toBe(true);
    expect(ed.getJSON().content?.some((n) => n.type === "heading")).toBe(true);
    expect(ed.getJSON().content?.some((n) => n.type === "blockquote")).toBe(true);
    expect(ed.getJSON().content?.some((n) => n.type === "table")).toBe(true);
    // 保存链路 round-trip:引用/表格/粗体不转义、不折行(事故点)
    const md = ed.getMarkdown();
    expect(md).toContain("> 结论:通过");
    expect(md).toContain("**粗体结论**");
    expect(md).toMatch(/\|\s*项\s*\|\s*值\s*\|/); // 序列化会给单元格补对齐空格
    expect(md).not.toContain("&gt;");
    expect(md).not.toContain("\\*\\*");
    ed.destroy();
  });

  it("纯 text/plain 的 markdown(无 HTML):同样解析", () => {
    const ed = makeEditor();
    expect(runPaste(ed, REPORT_MD)).toBe(true);
    expect(ed.getJSON().content?.some((n) => n.type === "blockquote")).toBe(true);
    ed.destroy();
  });

  it("纯散文(无结构):回落默认粘贴,不接管", () => {
    const ed = makeEditor();
    expect(runPaste(ed, "就是几行普通文字\n没有 markdown 语法")).toBe(false);
    ed.destroy();
  });

  it("带语义 HTML(渲染页复制):回落默认 HTML 粘贴", () => {
    const ed = makeEditor();
    expect(runPaste(ed, REPORT_MD, "<h2>测试报告</h2><p>正文</p>")).toBe(false);
    expect(ed.getText()).toBe("");
    ed.destroy();
  });

  it("光标在代码块内:贴源码是本意,不接管", () => {
    const ed = new Editor({
      extensions: veloraBaseExtensions(),
      content: "```rust\nlet x = 1;\n```",
      contentType: "markdown",
    });
    // 光标放进代码块文本内
    ed.commands.setTextSelection(11);
    expect(runPaste(ed, REPORT_MD, HIGHLIGHT_HTML)).toBe(false);
    ed.destroy();
  });
});
