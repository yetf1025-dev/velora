/**
 * 用完整编辑器扩展(含 Mermaid/Svg NodeView)测真实文件,
 * 更接近实际 VeloraEditor 实例。
 */
import { describe, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Mathematics } from "@tiptap/extension-mathematics";
import { DetailsNode } from "@velora/editor-core/extensions/details/DetailsNode";
import { FrontmatterNode } from "@velora/editor-core/extensions/frontmatter/FrontmatterNode";
import { TocNode } from "@velora/editor-core/extensions/toc/TocNode";
import { MermaidNode } from "@velora/editor-core/extensions/mermaid/MermaidNode";
import { SvgBlockParser, SvgNode } from "@velora/editor-core/extensions/svg/SvgNode";
import { SourceMarkers } from "@velora/editor-core/extensions/sourceMarkers";
import { FormattingKeymap } from "@velora/editor-core/extensions/FormattingKeymap";

const DIR = "/Volumes/BIGBANG/Download";

const fullExtensions = () => [
  FrontmatterNode,
  StarterKit.configure({ heading: { levels: [1, 2, 3, 4, 5, 6] } }),
  Markdown,
  Image,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit,
  MermaidNode,
  DetailsNode,
  TocNode,
  SvgNode,
  SvgBlockParser,
  Mathematics,
  SourceMarkers,
  FormattingKeymap,
];

describe("Download 全部 md · 完整扩展", () => {
  const files = readdirSync(DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => join(DIR, f));

  for (const file of files) {
    const name = file.split("/").pop()!;
    it(name, () => {
      const md = readFileSync(file, "utf-8");
      const e = new Editor({
        element: document.createElement("div"),
        extensions: fullExtensions(),
        content: md,
        contentType: "markdown",
      });
      e.getMarkdown();
      e.destroy();
    });
  }
});
