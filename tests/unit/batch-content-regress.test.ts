/**
 * Task 0 回归:真实文档三类内容丢失的最小复现
 * ① HTML 注释块内多行内容丢失(开发参考/fast_push/RGW)
 * ② 列表项内嵌套 fenced code 内容丢失(Agents)
 * ③ 独立行内 HTML 标签 `<a name="..."></a>` 丢失(bfs-overview)
 */
import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "../../src/editor/extensions";

function roundtrip(md: string): string {
  const e = new Editor({
    element: document.createElement("div"),
    extensions: veloraBaseExtensions(),
    content: md,
    contentType: "markdown",
  });
  const out = e.getMarkdown();
  e.destroy();
  return out;
}

describe("真实文档内容丢失回归", () => {
  it("① HTML 注释块内的多行文字保留", () => {
    const md = [
      "# 标题",
      "",
      "<!--",
      "AI 指示：",
      "1. 本文档描述事件推送机制。",
      "2. 该文档既是评审基准。",
      "3. 严禁空谈方案。",
      "-->",
      "",
      "正文段落。",
    ].join("\n");
    const out = roundtrip(md);
    expect(out).toContain("本文档描述事件推送机制");
    expect(out).toContain("该文档既是评审基准");
    expect(out).toContain("严禁空谈方案");
  });

  it("② 有序列表项内(含无序子列表)的嵌套代码块内容保留", () => {
    const md = [
      "1. **组件命名**",
      "   - 组件名使用 `PascalCase`。",
      "   - 禁止使用 `any`。",
      "   ```ts",
      "   defineProps<{",
      "     name: string",
      "   }>()",
      "   ```",
      "2. **Emits**",
      "   - 显式声明 emits 类型。",
      "   ```ts",
      "   const emit = defineEmits<{",
      "     (e: 'update', value: string): void",
      "   }>()",
      "   ```",
    ].join("\n");
    const out = roundtrip(md);
    expect(out).toContain("defineProps");
    expect(out).toContain("defineEmits");
    expect(out).toContain("禁止使用");
    expect(out).toContain("显式声明");
  });

  it("③ 独立 HTML 锚点标签行保留", () => {
    const md = ["前言。", "", '<a name="architecture"></a>', "", "## 1. 架构设计", "", "内容。"].join("\n");
    const out = roundtrip(md);
    expect(out).toContain("architecture");
    expect(out).toContain("架构设计");
  });
});
