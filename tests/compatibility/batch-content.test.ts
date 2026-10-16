/**
 * 严格内容校验:每个文件 round-trip 后,关键段落(每段非空文本)
 * 都不应被吞。检查是否有 tokenizer 误吞大量内容(如 frontmatter/svg)。
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "../../src/editor/extensions";

const DIR = join(import.meta.dirname, "../fixtures/real-docs");

describe("真实文件 · 内容不丢失", () => {
  const files = readdirSync(DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => join(DIR, f));

  for (const file of files) {
    const name = file.split("/").pop()!;
    it(name, () => {
      const md = readFileSync(file, "utf-8");
      const e = new Editor({
        element: document.createElement("div"),
        extensions: veloraBaseExtensions(),
        content: md,
        contentType: "markdown",
      });
      const out = e.getMarkdown();
      e.destroy();

      // 关键检查:原文的每个"独特句子"(≥8 字符的行)都应在输出里
      // 若被吞,说明某 tokenizer 误判
      const originalLines = md
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length >= 12 && !/^[#\-*>|\s`]/.test(l) && !/^```/.test(l));
      const lost: string[] = [];
      for (const line of originalLines.slice(0, 30)) {
        // 取行内一个有代表性的片段(连续中文/英文 8 字符以上)
        const m = line.match(/[一-龥，。、]{6,}|[A-Za-z]{8,}|\d{4,}/);
        if (m && !out.includes(m[0])) {
          lost.push(`"${m[0]}" (来自: ${line.slice(0, 30)}…)`);
        }
      }
      if (lost.length > 0) {
        throw new Error(`内容丢失 ${lost.length} 处:\n${lost.slice(0, 5).join("\n")}`);
      }
    });
  }
});
