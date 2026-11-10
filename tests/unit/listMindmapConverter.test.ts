import { describe, it, expect } from "vitest";
import {
  parseMarkdownList,
  listToMindmap,
  mindmapToList,
  isMarkdownList,
} from "../../packages/editor-core/src/utils/listMindmapConverter";

describe("Markdown 列表 ↔ 思维导图互转", () => {
  describe("parseMarkdownList", () => {
    it("应解析简单列表", () => {
      const md = "- 项目 A\n- 项目 B\n- 项目 C";
      const result = parseMarkdownList(md);
      expect(result).toHaveLength(3);
      expect(result[0].text).toBe("项目 A");
      expect(result[1].text).toBe("项目 B");
      expect(result[2].text).toBe("项目 C");
    });

    it("应解析嵌套列表", () => {
      const md = `- 前端
  - React
  - TypeScript
- 后端
  - Node.js
  - PostgreSQL`;
      const result = parseMarkdownList(md);
      expect(result).toHaveLength(2);
      expect(result[0].text).toBe("前端");
      expect(result[0].children).toHaveLength(2);
      expect(result[0].children[0].text).toBe("React");
      expect(result[1].text).toBe("后端");
      expect(result[1].children).toHaveLength(2);
    });

    it("应解析有序列表", () => {
      const md = "1. 第一步\n2. 第二步\n3. 第三步";
      const result = parseMarkdownList(md);
      expect(result).toHaveLength(3);
      expect(result[0].text).toBe("第一步");
    });

    it("应忽略非列表内容", () => {
      const md = `# 标题
- 项目 A
普通文本
- 项目 B`;
      const result = parseMarkdownList(md);
      expect(result).toHaveLength(2);
    });
  });

  describe("listToMindmap", () => {
    it("应转换简单列表为思维导图", () => {
      const items = parseMarkdownList("- 根节点\n- 分支 1\n- 分支 2");
      const mind = listToMindmap(items);

      expect(mind.v).toBe(1);
      expect(mind.layout).toBe("mindMap");
      expect(mind.root.data.text).toBe("根节点");
      expect(mind.root.children).toHaveLength(2);
      expect(mind.root.children[0].data.text).toBe("分支 1");
    });

    it("应转换嵌套列表为层级思维导图", () => {
      const items = parseMarkdownList(`- 项目
  - 前端
    - React
  - 后端`);
      const mind = listToMindmap(items);

      expect(mind.root.data.text).toBe("项目");
      expect(mind.root.children).toHaveLength(2);
      expect(mind.root.children[0].data.text).toBe("前端");
      expect(mind.root.children[0].children[0].data.text).toBe("React");
    });

    it("应处理空列表", () => {
      const mind = listToMindmap([]);
      expect(mind.root.data.text).toBe("空文档");
      expect(mind.root.children).toHaveLength(0);
    });
  });

  describe("mindmapToList", () => {
    it("应转换思维导图为 Markdown 列表", () => {
      const mind = {
        v: 1 as const,
        layout: "mindMap",
        root: {
          data: { text: "项目" },
          children: [
            { data: { text: "前端" }, children: [] },
            { data: { text: "后端" }, children: [] },
          ],
        },
      };

      const md = mindmapToList(mind);
      expect(md).toContain("# 项目");
      expect(md).toContain("- 前端");
      expect(md).toContain("- 后端");
    });

    it("应保留层级结构", () => {
      const mind = {
        v: 1 as const,
        layout: "mindMap",
        root: {
          data: { text: "根" },
          children: [
            {
              data: { text: "一级" },
              children: [{ data: { text: "二级" }, children: [] }],
            },
          ],
        },
      };

      const md = mindmapToList(mind);
      const lines = md.split('\n').filter(l => l.trim());
      expect(lines[1]).toBe("- 一级");
      expect(lines[2]).toBe("  - 二级");
    });

    it("应支持有序列表格式", () => {
      const mind = {
        v: 1 as const,
        layout: "mindMap",
        root: {
          data: { text: "步骤" },
          children: [
            { data: { text: "第一步" }, children: [] },
            { data: { text: "第二步" }, children: [] },
          ],
        },
      };

      const md = mindmapToList(mind, true);
      expect(md).toContain("1. 第一步");
      expect(md).toContain("2. 第二步");
    });
  });

  describe("isMarkdownList", () => {
    it("应识别纯列表", () => {
      expect(isMarkdownList("- A\n- B\n- C")).toBe(true);
      expect(isMarkdownList("1. A\n2. B\n3. C")).toBe(true);
    });

    it("应识别大部分是列表的内容", () => {
      expect(isMarkdownList("- A\n- B\n- C\n普通文本")).toBe(true);
    });

    it("应拒绝非列表内容", () => {
      expect(isMarkdownList("普通文本\n没有列表")).toBe(false);
      expect(isMarkdownList("- A\n普通\n普通\n普通")).toBe(false);
    });

    it("应处理空字符串", () => {
      expect(isMarkdownList("")).toBe(false);
    });
  });
});
