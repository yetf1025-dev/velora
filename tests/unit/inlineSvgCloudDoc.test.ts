/**
 * 真实云端文档形态的解析回归(源自文档 32「块存储分布式缓存设计 V2.5」):
 * UML 用例图/时序图全部是「多行内联 <svg> 块」(生成脚本产物),
 * 后跟 HTML 注释;文档头有 <p style><font> 居中标题。
 * 防线:26 个此类 SVG 曾在 Web 端整体渲染空白,解析层认领不能回退。
 */
import { describe, expect, it } from "vitest";
import {
  parseMarkdownStandalone,
  serializeMarkdownStandalone,
} from "../../packages/editor-core/src/markdown";

const INLINE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="719" height="1204" viewBox="0 0 719 1204" font-family="Noto Sans CJK SC, PingFang SC, sans-serif">',
  '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3A4750"/></marker></defs>',
  '<rect width="719" height="1204" fill="#FFFFFF"/>',
  '<text x="187" y="21" font-size="12" fill="#5A6B78">块存储分布式缓存系统</text>',
  '<path d="M118.1,161.5 L 299.6,161.5 L 299.6,76.0" fill="none" stroke="#3A4750" stroke-width="1.5"/>',
  '<text x="30" y="1195" font-size="11" fill="#7A8894">图2　Use Case 用例图（UML）</text>',
  "</svg>",
].join("\n");

const DOC = [
  '<p style="text-align:center; font-weight:bold;">',
  '<font size=10>块存储分布式缓存</font>',
  "</p>",
  "",
  "# 1 概述",
  "",
  "| 角色 | 用例 |",
  "| --- | --- |",
  "| 平台管理员 | UC1 建卷自动启用缓存 |",
  "",
  INLINE_SVG,
  "",
  "<!-- 生成脚本 figures/fig2.py + orthogen.py；源文件 figures/fig2-orth.svg -->",
  "",
  "**图2：Use Case 用例图（UML）**",
].join("\n");

function walk(node: { type?: string; content?: unknown[] }, fn: (n: { type?: string }) => void): void {
  fn(node);
  for (const c of (node.content ?? []) as { type?: string; content?: unknown[] }[]) walk(c, fn);
}

describe("云端文档内联 SVG/HTML 块解析(文档 32 形态)", () => {
  it("多行内联 SVG 认领为 svgBlock,注释与 <p>/<font> 认领为 htmlBlock", () => {
    const doc = parseMarkdownStandalone(DOC);
    const types = new Map<string, number>();
    walk(doc, (n) => {
      const t = n.type ?? "(root)";
      types.set(t, (types.get(t) ?? 0) + 1);
    });
    expect(types.get("svgBlock")).toBe(1);
    expect(types.get("htmlBlock")).toBe(2); // <p><font> 块 + 生成脚本注释
    expect(types.get("heading")).toBe(1);
    expect(types.get("table")).toBe(1);

    // svgBlock 保有完整源码(含 defs/marker)
    let source: string | null = null;
    walk(doc, (n) => {
      const attrs = (n as { attrs?: { source?: string | null } }).attrs;
      if (n.type === "svgBlock") source = attrs?.source ?? null;
    });
    expect(source).toContain("<defs>");
    expect(source).toContain("</svg>");
  });

  it("序列化往返保真(SVG 源码不丢不逃逸)", () => {
    const out = serializeMarkdownStandalone(parseMarkdownStandalone(DOC));
    expect(out).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(out).toContain("图2　Use Case 用例图（UML）");
    expect(out).toContain("<!-- 生成脚本 figures/fig2.py");
    expect(out).toContain("<font size=10>");
    // 往返幂等:第二次解析再序列化结果一致
    const out2 = serializeMarkdownStandalone(parseMarkdownStandalone(out));
    expect(out2).toBe(out);
  });

  it("SVG 文中残留的文本不会被误当段落(无 <svg 字面文本节点)", () => {
    const doc = parseMarkdownStandalone(DOC);
    let residual = 0;
    walk(doc, (n) => {
      if (n.type === "text" && String((n as { text?: string }).text ?? "").includes("<svg")) residual += 1;
    });
    expect(residual).toBe(0);
  });
});
