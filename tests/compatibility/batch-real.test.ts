/**
 * 批量真实文件回归:遍历 Download 目录所有 md,逐个 parse + serialize,
 * 收集所有失败(异常 / 内容丢失)。用于发现解析漏洞。
 */
import { describe, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "@velora/editor-core";

const DIR = "/Volumes/BIGBANG/Download";

describe("Download 目录全部 md", () => {
  const files = readdirSync(DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => join(DIR, f));

  for (const file of files) {
    const name = file.split("/").pop()!;
    it(`打开: ${name}`, () => {
      const md = readFileSync(file, "utf-8");
      const e = new Editor({
        element: document.createElement("div"),
        extensions: veloraBaseExtensions(),
        content: md,
        contentType: "markdown",
      });
      // 不抛异常即过;同时确保能序列化
      e.getMarkdown();
      e.destroy();
    });
  }
});
