/**
 * 大文档真实性能基线(可执行,不再是 todo)。
 *
 * 目的:给虚拟滚动提供决策依据 —— 先测「长文档打开/编辑到底慢在哪」,
 * 再决定是否值得引入视口裁剪(虚拟滚动会牺牲查找、打印、选区语义)。
 *
 * 跑法:pnpm vitest run tests/perf/large-doc-editing.test.ts
 */
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { veloraBaseExtensions } from "@velora/editor-core";

/** 生成 N 段文档,每段 20~40 字(接近真实工程文档密度) */
function makeDoc(paragraphs: number): string {
  const out: string[] = [];
  for (let i = 0; i < paragraphs; i++) {
    if (i % 20 === 0) out.push(`## 第 ${i / 20 + 1} 节\n`);
    out.push(`这是第 ${i + 1} 段内容。工程文档里常见这种密度的段落,用来模拟真实篇幅。`);
    out.push("");
  }
  return out.join("\n");
}

function createEditor(md: string): Editor {
  return new Editor({
    extensions: veloraBaseExtensions(),
    content: md,
    contentType: "markdown",
  });
}

const cases = [
  { paragraphs: 500, label: "500 段(约 1k 行)" },
  { paragraphs: 2000, label: "2000 段(约 4k 行)" },
  { paragraphs: 5000, label: "5000 段(约 1 万行)" },
];

describe("大文档性能基线", { timeout: 300_000 }, () => {
  for (const { paragraphs, label } of cases) {
    it(`${label}:解析 + 建编辑器耗时`, () => {
      const md = makeDoc(paragraphs);
      const t0 = performance.now();
      const editor = createEditor(md);
      const parseMs = performance.now() - t0;

      const nodes = editor.state.doc.childCount;
      console.log(`[${label}] 建编辑器 ${parseMs.toFixed(0)}ms,顶层块 ${nodes} 个,内容 ${md.length} 字符`);

      expect(editor.state.doc.childCount).toBeGreaterThan(0);
      editor.destroy();
    });

    it(`${label}:中段插入一段的耗时`, () => {
      const md = makeDoc(paragraphs);
      const editor = createEditor(md);
      const mid = Math.floor(editor.state.doc.content.size / 2);

      const t0 = performance.now();
      editor.commands.insertContentAt(mid, { type: "paragraph", content: [{ type: "text", text: "新插入的段落" }] });
      const insertMs = performance.now() - t0;
      console.log(`[${label}] 中段插入 ${insertMs.toFixed(1)}ms`);

      expect(insertMs).toBeGreaterThan(0);
      editor.destroy();
    });

    it(`${label}:序列化回 Markdown 耗时`, () => {
      const md = makeDoc(paragraphs);
      const editor = createEditor(md);

      const t0 = performance.now();
      const out = editor.getMarkdown();
      const serMs = performance.now() - t0;
      console.log(`[${label}] 序列化 ${serMs.toFixed(0)}ms,输出 ${out.length} 字符`);

      expect(out.length).toBeGreaterThan(0);
      editor.destroy();
    });
  }
});
