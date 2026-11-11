/**
 * blockId 跨端一致性 —— 这是协作锁能否工作的根本前提。
 *
 * 线上事故:A、B 两端打开同一篇文档,A 锁的是 mwCAiISZD2、B 锁的是 QJf9-cW0R8,
 * 一个都对不上,虚线框永不出现。原因是 id 由 nanoid 随机生成(会话内唯一,
 * 跨客户端完全无关)。改成内容确定性推导后,必须有测试钉住「两端算出同一串 id」,
 * 否则下次有人换回随机 id 也不会有测试报警。
 */
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { veloraBaseExtensions } from "@velora/editor-core";

function makeEditor(md: string): Editor {
  return new Editor({
    element: document.createElement("div"),
    extensions: veloraBaseExtensions(),
    content: md,
    contentType: "markdown",
  });
}

function ids(e: Editor): (string | null)[] {
  const out: (string | null)[] = [];
  e.state.doc.forEach((n) => out.push((n.attrs.blockId as string | null) ?? null));
  return out;
}

const DOC = [
  "# 标题",
  "",
  "第一段内容。",
  "",
  "```ts",
  "const a = 1;",
  "```",
  "",
  "> 引用",
  "",
  "- 列表项",
].join("\n");

describe("blockId 跨端一致性", () => {
  it("同一份 Markdown 在两次独立打开时算出完全相同的 id 序列", () => {
    const a = makeEditor(DOC);
    const b = makeEditor(DOC);
    const ia = ids(a);
    const ib = ids(b);
    a.destroy();
    b.destroy();

    expect(ia.length).toBeGreaterThan(3);
    // 这是协作锁的命门:两端必须逐个相同
    expect(ia).toEqual(ib);
  });

  it("id 不是随机串:重复打开 N 次结果恒等", () => {
    const runs = Array.from({ length: 5 }, () => {
      const e = makeEditor(DOC);
      const v = ids(e);
      e.destroy();
      return v;
    });
    for (const r of runs) expect(r).toEqual(runs[0]);
  });

  it("内容相同的多个块仍拿到不同 id(靠同类序号区分)", () => {
    // 三个完全相同的段落
    const e = makeEditor("一样。\n\n一样。\n\n一样。");
    const v = ids(e).filter(Boolean) as string[];
    e.destroy();
    expect(v).toHaveLength(3);
    expect(new Set(v).size).toBe(3);
  });

  it("内容不同的块 id 不同", () => {
    const e = makeEditor("甲。\n\n乙。");
    const v = ids(e).filter(Boolean) as string[];
    e.destroy();
    expect(new Set(v).size).toBe(2);
  });

  it("编辑块内容不改变 id(锁必须扛得住打字)", () => {
    // 这是选「序号」而非「内容哈希」的原因:锁的语义是「这块正被编辑」,
    // 而编辑本身就在改内容。若 id 含内容哈希,A 打一个字 id 就变,
    // B 端手里还是旧内容算出的 id,两端永远错开 —— 等于回到随机 id。
    const e = makeEditor("第一段。\n\n第二段。\n\n第三段。");
    const before = ids(e);
    const second = e.state.doc.child(1);
    e.commands.insertContentAt(second.nodeSize + 2, "改");
    const after = ids(e);
    e.destroy();

    expect(after).toEqual(before);
  });

  it("两端在不同时刻打开,同一位置仍是同一 id(内容已不同也能对上)", () => {
    const a = makeEditor("甲。\n\n乙。");
    const b = makeEditor("甲。\n\n乙。");
    // a 端改了第二块
    a.commands.insertContentAt(a.state.doc.child(0).nodeSize + 2, "x");
    const ia = ids(a);
    const ib = ids(b);
    a.destroy();
    b.destroy();
    // 内容已分叉,但 id 序列仍一致 —— 锁才能命中
    expect(ia).toEqual(ib);
  });

  it("新插入的块也能得到非空 id", () => {
    const e = makeEditor("原有段落。");
    e.commands.insertContentAt(e.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "新段落" }],
    });
    const v = ids(e);
    e.destroy();
    expect(v).toHaveLength(2);
    for (const id of v) expect(id).toBeTruthy();
  });
});
