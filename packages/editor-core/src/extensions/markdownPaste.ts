/**
 * MarkdownPaste —— markdown 感知粘贴。
 *
 * 事故背景(生产 doc 25/26):从「源码模式」(桌面端 CodeMirror / VS Code 等)
 * 复制 markdown,剪贴板是 text/plain(原始 md)+ text/html(语法高亮的
 * div/span 泥,无语义结构)。ProseMirror 粘贴优先走 HTML 分支,markdown 语法
 * 字符全部成为字面文本;自动保存时序列化器再转义(&gt;、\*\*、表格行间插
 * 空行),结构永久损坏,重开文档即「整篇显示为源码」。
 *
 * 接管条件(全部满足才按 markdown 解析插入,否则回落默认粘贴):
 * 1. 光标不在代码上下文(代码块 / 行内 code)——往代码块里贴源码是本意
 * 2. 剪贴板无 text/html,或 text/html 无语义标签(只剩高亮容器 div/span/br)
 *    ——从渲染页或富文本编辑器复制出的带结构 HTML 仍走默认分支
 * 3. text/plain 按 markdown 解析后确实产生了结构(标题/列表/表格/引用/
 *    代码块,或行内带格式)——纯散文回落默认,不劫持普通文本粘贴
 *
 * 实现走 addProseMirrorPlugins(Tiptap 3 扩展贡献 view props 的方式,同
 * 内置 paste 扩展):返回 true 即接管,ProseMirror 不再走默认粘贴。
 */
import { Extension } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Slice } from "@tiptap/pm/model";

/** HTML 中出现这些标签视为「带语义结构」(div/span/br/font/center 等纯容器不算) */
const SEMANTIC_TAGS =
  /<(?:p|h[1-6]|ul|ol|li|dl|dt|dd|table|thead|tbody|tr|td|th|pre|blockquote|strong|b|em|i|u|s|code|a|img|hr|sup|sub|mark)[\s/>]/i;

export function hasSemanticHtml(html: string): boolean {
  return SEMANTIC_TAGS.test(html);
}

/**
 * 解析结果是否「确有 markdown 结构」:
 * 块级存在非段落节点(标题/列表/表格/引用/代码块…),
 * 或段落行内带 mark / 含 text·hardBreak 之外的节点(链接/图片…)。
 */
export function hasMarkdownStructure(json: JSONContent): boolean {
  return (json.content ?? []).some((node) => {
    if (node.type !== "paragraph") return true;
    return (node.content ?? []).some(
      (inline) =>
        (inline.marks?.length ?? 0) > 0 ||
        (inline.type != null && inline.type !== "text" && inline.type !== "hardBreak"),
    );
  });
}

export const markdownPasteKey = new PluginKey("veloraMarkdownPaste");

export const MarkdownPaste = Extension.create({
  name: "markdownPaste",

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: markdownPasteKey,
        props: {
          handlePaste: (view, event) => {
            const dt = event.clipboardData;
            if (!dt) return false;
            const md = dt.getData("text/plain");
            if (!md.trim()) return false;

            // 1) 代码上下文:粘贴源码文本是本意,不接管
            const { $from } = view.state.selection;
            if ($from.parent.type.spec.code || $from.marks().some((m) => m.type.name === "code")) {
              return false;
            }

            // 2) 带语义结构的富文本(渲染页 / 自家编辑器复制)走默认 HTML 粘贴
            const html = dt.getData("text/html");
            if (html && hasSemanticHtml(html)) return false;

            // 3) 按 markdown 解析;仍是纯段落则与默认粘贴等价,回落默认
            const manager = editor.markdown;
            if (!manager) return false;
            let json: JSONContent;
            try {
              json = manager.parse(md);
            } catch {
              return false; // 解析异常不硬塞,按普通文本粘贴兜底
            }
            if (!json.content?.length || !hasMarkdownStructure(json)) return false;

            event.preventDefault();
            // 深度 0 的闭合切片:按完整块插入(标题还是标题)。不用 maxOpen——
            // 它会打开进首个子节点,把首块的块壳剥掉、内容内联合并进当前段落
            const doc = view.state.schema.nodeFromJSON({ ...json, type: "doc" });
            view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, 0, 0)).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
