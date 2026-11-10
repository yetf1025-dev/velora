/**
 * 定位大文档建编辑器的耗时构成:markdown 解析 vs schema/扩展构建 vs 其它。
 * 结论用于判断虚拟滚动是否有意义(虚拟滚动只影响 DOM 渲染,不影响解析)。
 */
import { getSchema } from "@tiptap/core";
import { Editor } from "@tiptap/core";
import { describe, it } from "vitest";
import { veloraBaseExtensions } from "@velora/editor-core";
import { parseMarkdownStandalone } from "@velora/editor-core/markdown";

function makeDoc(paragraphs: number): string {
  const out: string[] = [];
  for (let i = 0; i < paragraphs; i++) {
    if (i % 20 === 0) out.push(`## 第 ${i / 20 + 1} 节\n`);
    out.push(`这是第 ${i + 1} 段内容。工程文档里常见这种密度的段落,用来模拟真实篇幅。`);
    out.push("");
  }
  return out.join("\n");
}

describe("建编辑器耗时拆解", { timeout: 600_000 }, () => {
  const N = 5000;

  it("① 仅 markdown 解析(不建编辑器)", () => {
    const md = makeDoc(N);
    const t0 = performance.now();
    const json = parseMarkdownStandalone(md);
    const ms = performance.now() - t0;
    const count = (json.content ?? []).length;
    console.log(`[拆解] markdown 解析 ${ms.toFixed(0)}ms,顶层节点 ${count}`);
  });

  it("② 仅 getSchema(构建 schema 与扩展)", () => {
    const t0 = performance.now();
    getSchema(veloraBaseExtensions());
    const ms = performance.now() - t0;
    console.log(`[拆解] getSchema ${ms.toFixed(0)}ms`);
  });

  it("③ 建编辑器但用空内容(扩展装配 + DOM 初始化)", () => {
    const t0 = performance.now();
    const ed = new Editor({ extensions: veloraBaseExtensions(), content: "" });
    const ms = performance.now() - t0;
    console.log(`[拆解] 空编辑器 ${ms.toFixed(0)}ms`);
    ed.destroy();
  });

  it("④ 建编辑器且灌入解析好的 JSON(隔离解析成本)", () => {
    const md = makeDoc(N);
    const json = parseMarkdownStandalone(md);
    const t0 = performance.now();
    const ed = new Editor({
      extensions: veloraBaseExtensions(),
      content: json,
      contentType: "json",
    });
    const ms = performance.now() - t0;
    console.log(`[拆解] JSON 直灌编辑器 ${ms.toFixed(0)}ms`);
    ed.destroy();
  });

  it("⑤ markdown(contentType)路径完整链", () => {
    const md = makeDoc(N);
    const t0 = performance.now();
    const ed = new Editor({ extensions: veloraBaseExtensions(), content: md, contentType: "markdown" });
    const ms = performance.now() - t0;
    console.log(`[拆解] markdown 直灌编辑器 ${ms.toFixed(0)}ms`);
    ed.destroy();
  });
});
