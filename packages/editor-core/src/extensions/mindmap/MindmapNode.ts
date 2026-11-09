/**
 * MindmapNode —— 思维导图块(```mindmap 围栏,内容为 MindDoc JSON)。
 * 零依赖(只引 model.ts):server 归一化链路会加载本节点;渲染/编辑在 NodeView。
 * renderMarkdown 原样输出 source,保证 md 往返字节稳定。
 */
import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownParseResult,
  MarkdownRendererHelpers,
  MarkdownToken,
  RenderContext,
} from "@tiptap/core";
import { Node } from "@tiptap/core";
import { defaultMindDoc, mindFence, serializeMindDoc } from "./model";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mindmap: {
      /** 在当前位置插入思维导图(source 缺省为三分支模板) */
      insertMindmap: (source?: string) => ReturnType;
    };
  }
}

export const MindmapNode = Node.create<{ saveFile?: (data: Uint8Array, name: string, mime: string) => Promise<void> }>({
  name: "mindmap",
  group: "block",
  atom: true,
  selectable: true,
  priority: 200,

  addOptions() {
    return { saveFile: undefined };
  },

  addAttributes() {
    return {
      source: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="mindmap"]' }];
  },

  renderHTML({ node }) {
    return ["div", { "data-type": "mindmap", "data-source": (node.attrs.source as string) ?? "" }];
  },

  addCommands() {
    return {
      insertMindmap:
        (source = serializeMindDoc(defaultMindDoc())) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { source } }),
    };
  },

  markdownTokenName: "code",

  parseMarkdown(token: MarkdownToken, _helpers: MarkdownParseHelpers): MarkdownParseResult {
    if (token.lang !== "mindmap") return null as unknown as MarkdownParseResult;
    return { type: "mindmap", attrs: { source: (token.text ?? "").replace(/\n+$/, "") } };
  },

  renderMarkdown(node: JSONContent, _helpers: MarkdownRendererHelpers, _ctx: RenderContext): string {
    return mindFence(((node.attrs?.source as string) ?? "").replace(/\n+$/, ""));
  },
});
