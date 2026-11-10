/**
 * Markdown 列表 ↔ 思维导图互转工具
 *
 * 功能：
 * 1. 解析 Markdown 列表（有序/无序）并转换为思维导图
 * 2. 将思维导图导出为 Markdown 大纲格式
 */
import type { MindDoc, MindNode } from "@velora/editor-core";

export interface ListItem {
  text: string;
  level: number;
  children: ListItem[];
}

/**
 * 解析 Markdown 列表为树形结构
 */
export function parseMarkdownList(markdown: string): ListItem[] {
  const lines = markdown.split('\n').filter(line => line.trim());
  const stack: ListItem[] = [];
  const root: ListItem[] = [];

  for (const line of lines) {
    // 匹配列表项：支持 -, *, +, 1., 2. 等
    const match = line.match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/);
    if (!match) continue;

    const indent = match[1].length;
    const text = match[3].trim();
    const level = Math.floor(indent / 2); // 每 2 个空格为一级

    const item: ListItem = { text, level, children: [] };

    // 弹出栈直到找到父级
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }

    if (stack.length === 0) {
      root.push(item);
    } else {
      stack[stack.length - 1].children.push(item);
    }

    stack.push(item);
  }

  return root;
}

/**
 * 列表转思维导图
 */
export function listToMindmap(listItems: ListItem[]): MindDoc {
  if (listItems.length === 0) {
    return {
      v: 1,
      layout: "mindMap",
      root: {
        data: { text: "空文档" },
        children: [],
      },
    };
  }

  // 取第一项作为根节点，其余作为子节点
  const firstItem = listItems[0];
  const convertItem = (item: ListItem): MindNode => ({
    data: { text: item.text },
    children: item.children.map(convertItem),
  });

  return {
    v: 1,
    layout: "mindMap",
    root: {
      data: { text: firstItem.text },
      children: [
        ...firstItem.children.map(convertItem),
        ...listItems.slice(1).map(convertItem),
      ],
    },
  };
}

/**
 * 思维导图转 Markdown 列表
 */
export function mindmapToList(doc: MindDoc, ordered = false): string {
  const lines: string[] = [];

  const walk = (node: MindNode, depth = 0, index = 1): number => {
    if (depth > 0) {
      const indent = '  '.repeat(depth - 1);
      const bullet = ordered ? `${index}.` : '-';
      lines.push(`${indent}${bullet} ${node.data.text}`);
    } else {
      // 根节点作为标题
      lines.push(`# ${node.data.text}\n`);
    }

    let childIndex = 1;
    for (const child of node.children) {
      childIndex = walk(child, depth + 1, childIndex);
    }

    return index + 1;
  };

  walk(doc.root, 0, 1);
  return lines.join('\n');
}

/**
 * 检测文本是否为列表格式
 */
export function isMarkdownList(text: string): boolean {
  const lines = text.split('\n').filter(line => line.trim());
  if (lines.length === 0) return false;

  let listCount = 0;
  for (const line of lines) {
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      listCount++;
    }
  }

  // 至少 60% 的行是列表项
  return listCount / lines.length >= 0.6;
}
