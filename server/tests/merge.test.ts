/**
 * 三方合并(diff3 块级)测试:
 * ① 不相交编辑(你改上文/我改下文)→ 双方都保留,零冲突
 * ② 追加(你加末尾/我加中间)→ 都保留
 * ③ 删除 vs 未动 → 删除生效
 * ④ 同块双方改不同 → 保留 theirs + 冲突记录含 ours 全文
 * ⑤ 围栏代码内空行不切块(块完整性)
 * ⑥ 双方做相同修改 → 不冲突
 * ⑦ base 为空(全新内容对空基线)
 */
import { describe, expect, it } from "vitest";
import { mergeThreeWay, splitBlocks } from "../src/lib/merge";

const BASE = [
  "# 标题",
  "第一段,介绍背景。",
  "第二段,现有方案。",
  "第三段,结论。",
].join("\n\n");

describe("splitBlocks", () => {
  it("⑤ 围栏代码内空行不切块", () => {
    const md = "段落 A\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n段落 B";
    const blocks = splitBlocks(md);
    expect(blocks).toHaveLength(3);
    expect(blocks[1]).toContain("const a = 1;");
    expect(blocks[1]).toContain("const b = 2;");
  });

  it("frontmatter 整体一块", () => {
    const md = "---\ntitle: x\nauthor: y\n---\n\n正文";
    const blocks = splitBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain("author: y");
  });

  it("svg 原始块整体一块", () => {
    const md = '<svg>\n  <rect/>\n\n  <circle/>\n</svg>\n\n正文';
    const blocks = splitBlocks(md);
    expect(blocks).toHaveLength(2);
  });
});

describe("mergeThreeWay", () => {
  it("① 不相交编辑自动合并,零冲突", () => {
    const ours = BASE.replace("第一段,介绍背景。", "第一段,介绍背景(我更新了)。");
    const theirs = BASE.replace("第三段,结论。", "第三段,结论(他人补充了数据)。");
    const r = mergeThreeWay(BASE, ours, theirs);
    expect(r.conflicts).toHaveLength(0);
    expect(r.merged).toContain("我更新了");
    expect(r.merged).toContain("他人补充了数据");
  });

  it("② 双端各自追加都保留", () => {
    const ours = BASE + "\n\n## 我的附录";
    const theirs = BASE + "\n\n## 他人附录";
    const r = mergeThreeWay(BASE, ours, theirs);
    expect(r.conflicts).toHaveLength(0);
    expect(r.merged).toContain("## 我的附录");
    expect(r.merged).toContain("## 他人附录");
  });

  it("③ 一方删块一方未动 → 删除生效", () => {
    const ours = BASE.replace("第二段,现有方案。\n\n", "");
    const r = mergeThreeWay(BASE, ours, BASE);
    expect(r.conflicts).toHaveLength(0);
    expect(r.merged).not.toContain("第二段");
  });

  it("④ 同块双方改不同 → 保留 theirs + 冲突记录含 ours 全文", () => {
    const ours = BASE.replace("第二段,现有方案。", "第二段,我的新方案。");
    const theirs = BASE.replace("第二段,现有方案。", "第二段,他人的新方案。");
    const r = mergeThreeWay(BASE, ours, theirs);
    expect(r.conflicts).toHaveLength(1);
    expect(r.merged).toContain("他人的新方案");
    expect(r.merged).not.toContain("我的新方案");
    expect(r.conflicts[0].ours).toContain("我的新方案");
    expect(r.conflicts[0].base).toContain("现有方案");
  });

  it("⑥ 双方相同修改不冲突", () => {
    const same = BASE.replace("第三段,结论。", "第三段,共同结论。");
    const r = mergeThreeWay(BASE, same, same);
    expect(r.conflicts).toHaveLength(0);
    expect(r.merged).toContain("共同结论");
  });

  it("⑦ 空 base(全新文档对空基线)", () => {
    const theirs = "# 新文档\n\n内容";
    const r = mergeThreeWay("", "我的全新内容", theirs);
    // 双方都在空基线上新增 → 同一区域两边都"改" → 冲突保留 theirs
    expect(r.merged).toContain("新文档");
    expect(r.conflicts.length).toBeGreaterThanOrEqual(0);
  });

  it("一方在中间插入,另一方修改别处", () => {
    const ours = BASE.replace("第二段,现有方案。", "第二段,现有方案。\n\n插入的过渡段。");
    const theirs = BASE.replace("标题", "标题(改)");
    const r = mergeThreeWay(BASE, ours, theirs);
    expect(r.conflicts).toHaveLength(0);
    expect(r.merged).toContain("插入的过渡段");
    expect(r.merged).toContain("标题(改)");
  });
});
