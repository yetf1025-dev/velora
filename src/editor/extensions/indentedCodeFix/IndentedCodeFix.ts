/**
 * IndentedCodeFix —— 兜底接住「带前导缩进的 fenced code」。
 *
 * 背景:@tiptap/extension-list 的 orderedList 自定义 tokenizer 对列表项内容
 * 列的 dedent 少去 1 列(contentIndent = indent + marker.length + 1,未把
 * '.' 分隔符计入),有序列表内嵌套 bullet 后的 fence 残留 1 空格前缀;
 * CodeBlock.parseMarkdown 严格要求 raw 以 ```/~~~ 开头,拒收后该 code token
 * 落入 fallback(无处理)被整块丢弃——真实文档(如 Agents.md 列表内嵌 ts
 * 代码块)round-trip 内容丢失。
 *
 * 本扩展在 registry 中排在 mermaid/codeBlock 之后作纯兜底:
 *   - raw 顶格或 lang 为特殊语言(mermaid)→ 返回 [] 让位,维持现状
 *   - raw 带 1~3 空格前导的 fence → dedent 后构造 codeBlock,内容零丢失
 */
import type {
  MarkdownParseHelpers,
  MarkdownParseResult,
  MarkdownToken,
} from "@tiptap/core";
import { Extension } from "@tiptap/core";

export const IndentedCodeFix = Extension.create({
  name: "indentedCodeFix",

  markdownTokenName: "code",

  parseMarkdown(
    token: MarkdownToken,
    helpers: MarkdownParseHelpers,
  ): MarkdownParseResult {
    const raw = (token as unknown as { raw?: string }).raw ?? "";
    const lang = (token as unknown as { lang?: string }).lang;
    if (lang === "mermaid") return []; // 让位给 Mermaid 节点

    // 仅接管 codeBlock 拒收的「带前导缩进的 fence」;顶格场景让位,维持现有行为
    const fenceOpen = raw.match(/^ {1,3}(?:```|~~~)/);
    if (!fenceOpen) return [];

    const leadingSpaces = raw.length - raw.trimStart().length;
    const pad = " ".repeat(leadingSpaces);
    const lines = raw.split("\n");
    // raw 首行为 fence 开、末行为 fence 闭(marked 保证);中间为代码体
    const bodyLines = lines
      .slice(1, lines.length - 1)
      .map((l) => (l.startsWith(pad) ? l.slice(leadingSpaces) : l.replace(/^ {1,3}/, "")));

    return helpers.createNode(
      "codeBlock",
      { language: lang ?? null },
      bodyLines.length ? [helpers.createTextNode(bodyLines.join("\n"))] : [],
    );
  },
});
