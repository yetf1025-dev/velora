/**
 * 模拟实际打开流程:setContent → getMarkdown → 模拟光标移动触发
 * onSelectionUpdate 的位置计算(InspectorContext 计算用 $pos.before,
 * 是 Position outside 高发区)。
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { veloraBaseExtensions } from "@velora/editor-core";

const DIR = "/Volumes/BIGBANG/Download";

describe("真实文件 · 模拟打开后光标移动(触发位置计算)", () => {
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
      // 模拟 onSelectionUpdate 的位置计算:在文档各处移动光标
      const docLen = e.state.doc.content.size;
      const step = Math.max(1, Math.floor(docLen / 20));
      for (let pos = 1; pos < docLen; pos += step) {
        try {
          const $from = e.state.doc.resolve(pos);
          // 这正是 onSelectionUpdate 里做的位置计算
          if ($from.depth >= 1) {
            const p = $from.before($from.depth);
            e.state.doc.nodeAt(p);
          }
        } catch (err) {
          throw new Error(`${name} @pos ${pos}: ${String(err)}`);
        }
      }
      // 也模拟 setTextSelection(Inspector 跳转/大纲跳转会做)
      for (let pos = 1; pos < docLen; pos += step) {
        e.commands.setTextSelection(pos);
      }
      e.destroy();
    });
  }
});
