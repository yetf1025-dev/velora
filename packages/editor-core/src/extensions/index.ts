/**
 * Velora 基础扩展集(无 NodeView 版本)
 * 供测试与导出等非 React 场景使用;VeloraEditor 使用带 NodeView 的 Mermaid/Svg。
 */
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { Image } from "@tiptap/extension-image";

export { Image };
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Mathematics } from "@tiptap/extension-mathematics";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { createLowlight, common } from "lowlight";
import { DetailsNode } from "./details/DetailsNode";
import { FrontmatterNode } from "./frontmatter/FrontmatterNode";
import { HtmlBlock, HtmlBlockParser } from "./htmlblock/HtmlNode";
import { IndentedCodeFix } from "./indentedCodeFix/IndentedCodeFix";
import { MermaidNode } from "./mermaid/MermaidNode";
import { MindmapNode } from "./mindmap/MindmapNode";
import { TocNode } from "./toc/TocNode";
import { SvgBlockParser, SvgNode } from "./svg/SvgNode";
import { BlockIdPlugin } from "../plugins/blockId";
import { MarkdownPaste } from "./markdownPaste";
import { VSpace } from "./vspace/VSpace";

/** 语法高亮代码块(lowlight common 全语言);替换 StarterKit 内置的无高亮版本 */
const lowlight = createLowlight(common);
export const CodeBlockHighlight = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      lineNumbers: {
        default: false,
        parseHTML: element => element.getAttribute('data-line-numbers') === 'true',
        renderHTML: attributes => {
          if (!attributes.lineNumbers) return {};
          return { 'data-line-numbers': 'true' };
        },
      },
    };
  },
}).configure({
  lowlight,
  defaultLanguage: "plaintext",
});

export function veloraBaseExtensions() {
  return [
    BlockIdPlugin,
    FrontmatterNode,
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      codeBlock: false,
    }),
    CodeBlockHighlight,
    Markdown,
    Image,
    TaskList,
    TaskItem.configure({ nested: true }),
    // renderWrapper 与桌面 VeloraEditor 一致:超宽表格在列内横向滚动
    TableKit.configure({ table: { renderWrapper: true } }),
    MermaidNode,
    MindmapNode,
    DetailsNode,
    TocNode,
    SvgNode,
    SvgBlockParser,
    HtmlBlock,
    HtmlBlockParser,
    VSpace,
    IndentedCodeFix,
    Mathematics,
    MarkdownPaste,
  ];
}
