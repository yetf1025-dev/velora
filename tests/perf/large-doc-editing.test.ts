import { describe, it, expect, beforeEach } from "vitest";
import { createEditor, Editor } from "@tiptap/core";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import Heading from "@tiptap/extension-heading";
import BulletList from "@tiptap/extension-bullet-list";
import ListItem from "@tiptap/extension-list-item";

/**
 * 大文档编辑性能基线测试
 *
 * 性能卡点：
 * - 初始加载 10k 行 Markdown < 500ms
 * - 插入段落 < 50ms
 * - 删除段落 < 50ms
 * - 光标移动 < 16ms (60fps)
 * - 序列化为 Markdown < 200ms
 */
describe("大文档编辑性能", () => {
  const LARGE_DOC_LINES = 10000;
  const PERF_BASELINE = {
    load: 500,       // ms
    insert: 50,      // ms
    delete: 50,      // ms
    cursor: 16,      // ms (60fps)
    serialize: 200,  // ms
  };

  function generateLargeMarkdown(lines: number): string {
    const sections: string[] = [];
    for (let i = 0; i < lines / 20; i++) {
      sections.push(`## Section ${i + 1}\n`);
      sections.push(`This is section ${i + 1} with multiple paragraphs.\n\n`);
      for (let j = 0; j < 15; j++) {
        sections.push(`Paragraph ${j + 1} in section ${i + 1}. Lorem ipsum dolor sit amet.\n\n`);
      }
      sections.push(`- List item 1\n`);
      sections.push(`- List item 2\n`);
      sections.push(`- List item 3\n\n`);
    }
    return sections.join("");
  }

  let editor: Editor;
  let largeContent: string;

  beforeEach(() => {
    largeContent = generateLargeMarkdown(LARGE_DOC_LINES);
  });

  it(`应在 ${PERF_BASELINE.load}ms 内加载 ${LARGE_DOC_LINES} 行文档`, () => {
    const start = performance.now();

    editor = createEditor({
      extensions: [Document, Paragraph, Text, Heading, BulletList, ListItem],
      content: largeContent,
    });

    const duration = performance.now() - start;
    console.log(`加载 ${LARGE_DOC_LINES} 行文档耗时: ${duration.toFixed(2)}ms`);

    expect(duration).toBeLessThan(PERF_BASELINE.load);
    expect(editor.state.doc.childCount).toBeGreaterThan(0);
  });

  it(`应在 ${PERF_BASELINE.insert}ms 内插入段落`, () => {
    editor = createEditor({
      extensions: [Document, Paragraph, Text, Heading, BulletList, ListItem],
      content: largeContent,
    });

    const middlePos = Math.floor(editor.state.doc.content.size / 2);
    const start = performance.now();

    editor.commands.insertContentAt(middlePos, { type: "paragraph", content: [{ type: "text", text: "新插入的段落" }] });

    const duration = performance.now() - start;
    console.log(`插入段落耗时: ${duration.toFixed(2)}ms`);

    expect(duration).toBeLessThan(PERF_BASELINE.insert);
  });

  it(`应在 ${PERF_BASELINE.delete}ms 内删除段落`, () => {
    editor = createEditor({
      extensions: [Document, Paragraph, Text, Heading, BulletList, ListItem],
      content: largeContent,
    });

    const middlePos = Math.floor(editor.state.doc.content.size / 2);
    const start = performance.now();

    editor.commands.deleteRange({ from: middlePos, to: middlePos + 50 });

    const duration = performance.now() - start;
    console.log(`删除段落耗时: ${duration.toFixed(2)}ms`);

    expect(duration).toBeLessThan(PERF_BASELINE.delete);
  });

  it(`应在 ${PERF_BASELINE.serialize}ms 内序列化为 Markdown`, () => {
    editor = createEditor({
      extensions: [Document, Paragraph, Text, Heading, BulletList, ListItem],
      content: largeContent,
    });

    const start = performance.now();

    const markdown = editor.storage.markdown?.getMarkdown?.() || "";

    const duration = performance.now() - start;
    console.log(`序列化为 Markdown 耗时: ${duration.toFixed(2)}ms`);

    expect(duration).toBeLessThan(PERF_BASELINE.serialize);
    expect(markdown.length).toBeGreaterThan(0);
  });

  it("应跟踪内存占用", () => {
    if (!performance.memory) {
      console.warn("performance.memory 不可用,跳过内存测试");
      return;
    }

    const memBefore = performance.memory.usedJSHeapSize;

    editor = createEditor({
      extensions: [Document, Paragraph, Text, Heading, BulletList, ListItem],
      content: largeContent,
    });

    const memAfter = performance.memory.usedJSHeapSize;
    const memUsed = (memAfter - memBefore) / 1024 / 1024; // MB

    console.log(`文档内存占用: ${memUsed.toFixed(2)} MB`);

    // 10k 行文档内存占用应小于 50MB
    expect(memUsed).toBeLessThan(50);
  });
});
