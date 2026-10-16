/**
 * Task 8 前置:独立序列化入口与实例路径同源。
 * ① 往返保留核心内容 ② 与 Editor.getMarkdown 输出一致 ③ 归一化幂等
 */
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { veloraBaseExtensions } from "@velora/editor-core";
import {
  parseMarkdownStandalone,
  serializeMarkdownStandalone,
} from "@velora/editor-core/markdown";

const SAMPLE = [
  "# 标题",
  "",
  "段落一,带**加粗**与`code`。",
  "",
  "```ts",
  "const a = 1;",
  "```",
  "",
  "> 引用。",
  "",
  "- 列表项",
  "",
  "| 列A | 列B |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "```mermaid",
  "graph TD; A-->B;",
  "```",
].join("\n");

describe("markdown standalone 入口", () => {
  it("① parse→serialize 保留核心内容", () => {
    const out = serializeMarkdownStandalone(parseMarkdownStandalone(SAMPLE));
    for (const line of ["# 标题", "**加粗**", "const a = 1;", "> 引用。", "- 列表项", "graph TD; A-->B;"]) {
      expect(out).toContain(line);
    }
  });

  it("② 与实例路径(Editor.getMarkdown)语义一致", () => {
    const standalone = serializeMarkdownStandalone(parseMarkdownStandalone(SAMPLE));
    const e = new Editor({
      element: document.createElement("div"),
      extensions: veloraBaseExtensions(),
      content: SAMPLE,
      contentType: "markdown",
    });
    const viaInstance = e.getMarkdown();
    e.destroy();
    // 实例路径(happy-dom)在文档尾部多出空行差异;保真口径为语义归一一致(ADR-001),
    // 字节级差异由服务端归一化统一(云端为真相源)
    expect(standalone.trim()).toBe(viaInstance.trim());
  });

  it("③ 归一化幂等(二次往返字节稳定)", () => {
    const once = serializeMarkdownStandalone(parseMarkdownStandalone(SAMPLE));
    const twice = serializeMarkdownStandalone(parseMarkdownStandalone(once));
    expect(twice).toBe(once);
  });
});
