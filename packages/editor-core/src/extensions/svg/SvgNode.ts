/**
 * SvgNode —— SVG 是 Velora 的一等公民 Document Node(ADR-001)。
 *
 * 两种来源:
 *   1. 文件引用:![alt](diagram.svg)  → attrs.src,经平台层读源后内联渲染
 *   2. 内联 SVG:markdown 里的 <svg>...</svg> → attrs.source,直接渲染
 *
 * 一个扩展只能注册一个 markdownTokenName,因此:
 *   - image token 由 parseMarkdown 认领(.svg 后缀);不认领的交给真正的 image 扩展
 *   - 内联 <svg> 由自定义 block tokenizer(marked 内置 html tokenizer 只认多行块,
 *     单行 <svg> 会被吞进段落,故自行拦截)
 *
 * 【renderMarkdown 会同时被 image 节点调用到】
 * tiptap-markdown 序列化时【先按 token 名查、查到就用第一个】(实测:序列化 image 节点时
 * 调的是 registry["image"] 的第一个,即本扩展;svgBlock 节点调的是 svgBlockParser)。
 * 本扩展的 token 名是 "image"、priority 200,排在真正的 image 扩展前面 ——
 * 普通图片节点序列化时一定会落到这里。
 * 以前这里只输出 `![alt](src)`,把普通图片的 title 丢了
 * (线上:带标题的图片一保存标题就没)。
 * 不挂 renderMarkdown 也不行:库照样选中它,发现没有序列化函数就输出空字符串,图片整个消失。
 * 所以这里按"图片 / SVG 引用"的完整写法写(带 title)。内联 SVG(有 source)原样写回。
 * 对普通图片和 SVG 引用来说这个写法是一样的,不需要按节点类型分流。
 */
import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownParseResult,
  MarkdownRendererHelpers,
  MarkdownToken,
  RenderContext,
} from "@tiptap/core";
import { Extension, Node } from "@tiptap/core";

export interface SvgAttrs {
  src: string | null;
  alt: string | null;
  title: string | null;
  source: string | null;
}

/** 运行时约定 null = 不认领,交给后续 handler(类型定义未包含 null) */
function decline(): MarkdownParseResult {
  return null as unknown as MarkdownParseResult;
}

/** alt 里的方括号要转义(不转义会破坏 ![alt](src) 语法,解析器会把 \[ \] 还原)。
 *  反斜杠【不要】转义:解析器对 alt 里的反斜杠是原样保留的(不还原 \\),
 *  转义了的话每保存一次就翻一倍。下划线、星号同理(解析器不还原,原样写出去就是对的) */
function escapeAlt(s: string): string {
  return s.replace(/[[\]]/g, "\\$&");
}
/** title 在双引号里,双引号要转义(解析器会还原 \")。反斜杠原样写:解析器把 \\ 压成 \ */
function escapeTitle(s: string): string {
  return s.replace(/"/g, '\\"');
}
function formatHref(src: string): string {
  // href 里有空格 / 括号时用尖括号包起来,否则会被当成语法
  return /[()\s]/.test(src) ? `<${src}>` : src;
}

/** `![alt](src "title")` */
function imageMarkdown(alt: string, src: string, title: string): string {
  const a = escapeAlt(alt);
  const href = formatHref(src);
  return title ? `![${a}](${href} "${escapeTitle(title)}")` : `![${a}](${href})`;
}

/** 图片 / SVG 引用 / 内联 SVG → markdown。
 *  width / height 目前不写:Markdown 图片语法没有尺寸字段,现有几种写法({width=…} 属性语法、
 *  HTML <img>)本项目的解析器都不认,写了也读不回来 */
function renderSvgMarkdown(node: JSONContent): string {
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  if (attrs.source) return String(attrs.source);
  return imageMarkdown((attrs.alt as string) ?? "", (attrs.src as string) ?? "", (attrs.title as string) ?? "");
}

export const SvgNode = Node.create({
  name: "svgBlock",
  group: "block",
  atom: true,
  selectable: true,
  priority: 200,

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      source: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="svg-block"]' }];
  },

  renderHTML() {
    return ["div", { "data-type": "svg-block" }];
  },

  // ── Markdown 映射:只解析 ──────────────────────────────
  markdownTokenName: "image",

  parseMarkdown(
    token: MarkdownToken,
    _helpers: MarkdownParseHelpers,
  ): MarkdownParseResult {
    // image token:仅认领 .svg 引用
    const t = token as unknown as { href?: string; text?: string; title?: string | null };
    const href = t.href ?? "";
    if (!/\.svg(\?|#|$)/i.test(href)) return decline();
    return {
      type: "svgBlock",
      attrs: {
        src: href,
        alt: t.text ?? null,
        title: t.title ?? null,
        source: null,
      } satisfies SvgAttrs,
    };
  },

  // 见文件头:普通图片节点序列化时也会落到这里,所以要写完整的图片语法(带 title)
  renderMarkdown(
    node: JSONContent,
    _helpers: MarkdownRendererHelpers,
    _ctx: RenderContext,
  ): string {
    return renderSvgMarkdown(node);
  },
});

/**
 * 内联 <svg> 块的 tokenizer + 解析认领。
 * 与 SvgNode 拆开是因为一个扩展只能注册一个 markdownTokenName。
 * 自定义 block tokenizer 捕获行首 <svg>...</svg>(单行/多行均可),
 * 先于 marked 内置 html / paragraph tokenizer 执行。
 */
export const SvgBlockParser = Extension.create({
  name: "svgBlockParser",
  priority: 200,

  markdownTokenName: "svgBlock",

  parseMarkdown(
    token: MarkdownToken,
    _helpers: MarkdownParseHelpers,
  ): MarkdownParseResult {
    const raw = (token as unknown as { raw?: string }).raw ?? "";
    return {
      type: "svgBlock",
      attrs: { src: null, alt: null, title: null, source: raw.trim() } satisfies SvgAttrs,
    };
  },

  // 注意:序列化查找先查 token 注册表(getHandlerForToken),
  // 'svgBlock' 键由本扩展持有,因此 renderMarkdown 必须也挂在这里,
  // 否则会返回无 render 能力的 spec 导致输出为空。
  renderMarkdown(
    node: JSONContent,
    _helpers: MarkdownRendererHelpers,
    _ctx: RenderContext,
  ): string {
    return renderSvgMarkdown(node);
  },

  markdownTokenizer: {
    name: "svgBlock",
    level: "block",
    start(src: string): number {
      const match = src.match(/^<svg[\s>]/m);
      return match?.index ?? -1;
    },
    tokenize(src: string) {
      const match = src.match(/^<svg[\s\S]*?<\/svg>[ \t]*(\n|$)/);
      if (!match) return undefined;
      return {
        type: "svgBlock",
        raw: match[0],
      };
    },
  },
});
