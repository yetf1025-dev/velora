#!/usr/bin/env tsx
/**
 * 自定义节点脚手架 - 自动生成 Node/NodeView/Token/CSS/测试 模板
 *
 * 用法: pnpm create-node <name>
 * 示例: pnpm create-node callout
 *
 * 生成文件:
 * - src/editor/extensions/<name>/<Name>Node.ts
 * - src/editor/extensions/<name>/<Name>View.tsx
 * - src/editor/extensions/<name>/index.ts
 * - src/editor/extensions/<name>/<name>.css
 * - tests/unit/<name>.test.ts
 */

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("用法: pnpm create-node <name>");
  console.error("示例: pnpm create-node callout");
  process.exit(1);
}

const nodeName = args[0];
const NodeName = nodeName.charAt(0).toUpperCase() + nodeName.slice(1);
const kebabName = nodeName.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();

const extDir = join(process.cwd(), "src/editor/extensions", nodeName);
if (existsSync(extDir)) {
  console.error(`错误: 扩展目录已存在: ${extDir}`);
  process.exit(1);
}

mkdirSync(extDir, { recursive: true });

// 1. Node 定义
const nodeContent = `import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin } from "prosemirror-state";
import { ${NodeName}View } from "./${NodeName}View";

export interface ${NodeName}Options {
  HTMLAttributes: Record<string, unknown>;
}

/**
 * ${NodeName} 自定义节点
 *
 * Markdown 语法: TODO
 */
export const ${NodeName}Node = Node.create<${NodeName}Options>({
  name: "${nodeName}",

  group: "block",

  content: "block+", // 或 "inline*" / "text*" 根据需求调整

  defining: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  parseHTML() {
    return [
      {
        tag: \`div[data-type="\${this.name}"]\`,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { "data-type": this.name }), 0];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      return new ${NodeName}View(node, getPos as () => number, editor);
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        // TODO: 添加插件逻辑(如快捷键/拖拽)
      }),
    ];
  },
});
`;

writeFileSync(join(extDir, `${NodeName}Node.ts`), nodeContent);

// 2. NodeView
const viewContent = `import { Node as PMNode } from "prosemirror-model";
import { Editor } from "@tiptap/core";
import { NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import { createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import "./${nodeName}.css";

/**
 * ${NodeName} NodeView - React 渲染封装
 */
export class ${NodeName}View {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  root: Root;

  constructor(
    public node: PMNode,
    public getPos: () => number,
    public editor: Editor
  ) {
    this.dom = document.createElement("div");
    this.dom.classList.add("vl-${kebabName}");

    this.contentDOM = document.createElement("div");
    this.contentDOM.classList.add("vl-${kebabName}-content");

    this.root = createRoot(this.dom);
    this.render();
  }

  render() {
    this.root.render(
      createElement(NodeViewWrapper, {
        className: "vl-${kebabName}-wrapper",
        // 三段式选中(参考 CLAUDE.md 已验证模式)
        onMouseDownCapture: (e: MouseEvent) => {
          e.preventDefault();
          requestAnimationFrame(() => {
            const pos = this.getPos();
            this.editor.commands.setNodeSelection(pos);
          });
        },
      }, [
        createElement("div", { key: "header", className: "vl-${kebabName}-header" }, "${NodeName}"),
        createElement(NodeViewContent, { key: "content", className: "vl-${kebabName}-content" }),
      ])
    );
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    this.render();
    return true;
  }

  destroy() {
    this.root.unmount();
  }
}
`;

writeFileSync(join(extDir, `${NodeName}View.tsx`), viewContent);

// 3. 入口文件
const indexContent = `import { Extension } from "@tiptap/core";
import { ${NodeName}Node } from "./${NodeName}Node";

/**
 * ${NodeName} 扩展 - 包含 Node + Markdown Token
 */
export const ${NodeName} = Extension.create({
  name: "${nodeName}Extension",

  addExtensions() {
    return [${NodeName}Node];
  },

  addStorage() {
    return {
      markdown: {
        // TODO: 定义独立 token 名称(关键!)
        // 不能复用通用 token 如 "paragraph"(参考 CLAUDE.md 踩坑经验)
        tokenName: "${nodeName}Block",

        // TODO: 实现 Markdown 解析器(remark 插件)
        parser: (state: any, token: any) => {
          // 从 token 构建 PM Node
        },

        // TODO: 实现 Markdown 序列化器
        serializer: (state: any, node: any) => {
          // 从 PM Node 生成 Markdown
        },
      },
    };
  },
});
`;

writeFileSync(join(extDir, "index.ts"), indexContent);

// 4. CSS 样式
const cssContent = `.vl-${kebabName} {
  margin: 1em 0;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 1em;
  background: var(--bg-secondary);
}

.vl-${kebabName}-header {
  font-weight: 600;
  margin-bottom: 0.5em;
  color: var(--text-primary);
}

.vl-${kebabName}-content {
  color: var(--text-secondary);
}

.vl-${kebabName}-wrapper {
  position: relative;
}

/* 选中状态 */
.ProseMirror-selectednode .vl-${kebabName} {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
`;

writeFileSync(join(extDir, `${nodeName}.css`), cssContent);

// 5. 单元测试
const testDir = join(process.cwd(), "tests/unit");
const testContent = `import { describe, it, expect } from "vitest";
import { createEditor } from "@tiptap/core";
import { ${NodeName} } from "../../src/editor/extensions/${nodeName}";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";

describe("${NodeName} Node", () => {
  it("应该注册 ${nodeName} 节点", () => {
    const editor = createEditor({
      extensions: [Document, Paragraph, Text, ${NodeName}],
    });

    expect(editor.schema.nodes.${nodeName}).toBeDefined();
  });

  it("应该解析 HTML", () => {
    const editor = createEditor({
      extensions: [Document, Paragraph, Text, ${NodeName}],
      content: \`<div data-type="${nodeName}"><p>测试内容</p></div>\`,
    });

    const json = editor.getJSON();
    expect(json.content?.[0].type).toBe("${nodeName}");
  });

  it("应该序列化为 HTML", () => {
    const editor = createEditor({
      extensions: [Document, Paragraph, Text, ${NodeName}],
    });

    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "${nodeName}",
          content: [{ type: "paragraph", content: [{ type: "text", text: "测试" }] }],
        },
      ],
    });

    const html = editor.getHTML();
    expect(html).toContain('data-type="${nodeName}"');
  });

  // TODO: 添加 Markdown 往返测试
  it.todo("应该正确解析 Markdown");
  it.todo("应该正确序列化为 Markdown");
});
`;

writeFileSync(join(testDir, `${nodeName}.test.ts`), testContent);

console.log(`✅ 自定义节点脚手架已生成:`);
console.log(`   📁 ${extDir}/`);
console.log(`      ├── ${NodeName}Node.ts`);
console.log(`      ├── ${NodeName}View.tsx`);
console.log(`      ├── index.ts`);
console.log(`      └── ${nodeName}.css`);
console.log(`   📁 tests/unit/`);
console.log(`      └── ${nodeName}.test.ts`);
console.log();
console.log(`⚠️  接下来需要手动完成:`);
console.log(`   1. 实现 Markdown Token 解析器(独立 token 名,不复用 paragraph 等通用 token)`);
console.log(`   2. 实现 Markdown 序列化器`);
console.log(`   3. 在 src/editor/extensions/index.ts 中注册扩展`);
console.log(`   4. 在 packages/editor-core/src/plugins/blockId.ts 的 BLOCK_ID_NODE_TYPES 中添加 "${nodeName}"`);
console.log(`   5. 补全单元测试的 TODO 用例`);
console.log(`   6. 运行 pnpm test tests/unit/${nodeName}.test.ts 验证`);
