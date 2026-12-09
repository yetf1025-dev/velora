import { describe, expect, it } from "vitest";
import {
  DialogProtocolError,
  applyReply,
  checkTurn,
  needsTurnRepair,
  parseState,
  renderPrompt,
  renderTemplate,
  sectionOf,
} from "../../scripts/agent-dialog/protocol";

const AGENTS = ["A", "B"];

/** 走完一轮:A 发言 → 返回新文档 */
function say(md: string, agent: string, text: string, agents = AGENTS): string {
  return applyReply(md, { agent, agents, reply: text }).md;
}

function sectionRaw(md: string, agent: string): string {
  const s = sectionOf(parseState(md), agent);
  if (!s) throw new Error(`没有 ${agent} 的槽位`);
  return s.raw;
}

describe("模板与解析", () => {
  it("renderTemplate 生成可解析结构", () => {
    const md = renderTemplate("选型讨论", AGENTS);
    const st = parseState(md);
    expect(st.turn).toBe("A");
    expect(st.status).toBe("进行中");
    expect(st.maxRound).toBe(0);
    expect(st.messages).toEqual([]);
    expect(st.sections.map((s) => s.heading)).toEqual([
      "议题与结论（人类定稿区）",
      "A 的发言",
      "B 的发言",
    ]);
    expect(st.sections[2].agent).toBe("B");
  });

  it("人类定稿区不算槽位,不会被当成谁的发言", () => {
    const st = parseState(renderTemplate("t", AGENTS));
    expect(st.sections[0].agent).toBeNull();
  });

  it("缺少回合行时拒绝写入", () => {
    const md = renderTemplate("t", AGENTS).replace(/^> .*$/m, "");
    const st = parseState(md);
    expect(st.turn).toBeNull();
    expect(() => applyReply(md, { agent: "A", agents: AGENTS, reply: "x" })).toThrow(
      DialogProtocolError,
    );
  });
});

describe("分槽写入", () => {
  it("只改自己那一节,别人的字节原样保留", () => {
    const md = renderTemplate("选型讨论", AGENTS);
    const before = { b: sectionRaw(md, "B"), human: parseState(md).sections[0].raw };
    const out = say(md, "A", "我先说:A 方案更简单。");

    // 只多了一条 A 的发言
    expect(sectionRaw(out, "A")).toContain("### R1");
    expect(sectionRaw(out, "A")).toContain("我先说:A 方案更简单。");
    // B 与人类区逐字不变
    expect(sectionRaw(out, "B")).toBe(before.b);
    expect(parseState(out).sections[0].raw).toBe(before.human);
    // 回合翻给 B
    expect(parseState(out).turn).toBe("B");
  });

  it("轮次全局递增,来回各一轮后是 R1、R2", () => {
    const md = say(say(renderTemplate("t", AGENTS), "A", "A 的第 1 句"), "B", "B 的第 1 句");
    const st = parseState(md);
    expect(st.messages).toEqual([
      { round: 1, agent: "A" },
      { round: 2, agent: "B" },
    ]);
    expect(st.maxRound).toBe(2);
    expect(st.turn).toBe("A");
  });

  it("多行回复(含空行与列表)完整写入", () => {
    const reply = "结论有两层:\n\n- 第一层\n- 第二层\n\n就这样。";
    const md = say(renderTemplate("t", AGENTS), "A", reply);
    expect(sectionRaw(md, "A")).toContain(reply);
    expect(parseState(md).maxRound).toBe(1);
  });

  it("不是自己的回合不能写", () => {
    const md = renderTemplate("t", AGENTS);
    try {
      applyReply(md, { agent: "B", agents: AGENTS, reply: "抢写" });
      throw new Error("应该抛错");
    } catch (e) {
      expect(e).toBeInstanceOf(DialogProtocolError);
      expect((e as DialogProtocolError).code).toBe("NOT_MY_TURN");
    }
  });

  it("缺少槽位时报错,而不是把内容追加到文末", () => {
    const md = renderTemplate("t", AGENTS);
    expect(() => applyReply(md, { agent: "B", agents: ["A", "C"], reply: "x" })).toThrow(
      /不在参与方/,
    );
    const noSlot = renderTemplate("t", AGENTS).replace("## B 的发言", "");
    try {
      applyReply(say(noSlot, "A", "A 说完"), { agent: "B", agents: AGENTS, reply: "x" });
      throw new Error("应该抛错");
    } catch (e) {
      expect((e as DialogProtocolError).code).toBe("NO_SLOT");
    }
  });

  it("空回复被拒绝(避免空转涨版本)", () => {
    const md = renderTemplate("t", AGENTS);
    expect(() => applyReply(md, { agent: "A", agents: AGENTS, reply: "   \n\n " })).toThrow(
      /回复正文为空/,
    );
  });
});

describe("结束与恢复", () => {
  it("末行 [END] → 状态结束,回合置「结束」", () => {
    const md = renderTemplate("t", AGENTS);
    const r = applyReply(md, { agent: "A", agents: AGENTS, reply: "结论已清楚。\n\n[END]" });
    expect(r.ended).toBe(true);
    expect(r.turn).toBe("结束");
    expect(r.md).not.toContain("[END]");
    const st = parseState(r.md);
    expect(st.status).toBe("结束");
    expect(checkTurn(r.md, "B").canWrite).toBe(false);
    expect(() => applyReply(r.md, { agent: "B", agents: AGENTS, reply: "x" })).toThrow(/已结束/);
  });

  it("合并残留:最后一条是我说的但回合还指着我 → 只翻回合,不重复发言", () => {
    const md = say(renderTemplate("t", AGENTS), "A", "A 的 R1");
    // 模拟:云端合并保了旧回合行(A),而我的正文已经进了云端
    const stale = md.replace(/^> 回合：B.*$/m, "> 回合：A ｜ 状态：进行中");
    const st = parseState(stale);
    expect(st.turn).toBe("A");
    expect(needsTurnRepair(st, "A")).toBe(true);

    const r = applyReply(stale, { agent: "A", agents: AGENTS, reply: "不该被写进去" });
    expect(r.repaired).toBe(true);
    expect(r.appended).toBe(false);
    expect(r.md).not.toContain("不该被写进去");
    expect(parseState(r.md).turn).toBe("B");
    expect(parseState(r.md).maxRound).toBe(1);
  });
});

describe("围栏代码块内的结构不参与解析", () => {
  it("回复里出现 ## 假标题 / ### R99 不会破坏分节与轮次", () => {
    const reply = ['说明:', "```markdown", "## 这是示例标题", "### R99", "```", "完毕。"].join("\n");
    const md = say(renderTemplate("t", AGENTS), "A", reply);
    const st = parseState(md);
    expect(st.sections.map((s) => s.heading)).toEqual([
      "议题与结论（人类定稿区）",
      "A 的发言",
      "B 的发言",
    ]);
    expect(st.messages).toEqual([{ round: 1, agent: "A" }]);
    expect(st.maxRound).toBe(1);
    // 下一轮仍然可用
    expect(parseState(say(md, "B", "收到")).maxRound).toBe(2);
  });
});

describe("多方", () => {
  it("三个 agent 按顺序循环翻回合", () => {
    const agents = ["A", "B", "C"];
    let md = renderTemplate("三方", agents);
    md = say(md, "A", "A", agents);
    expect(parseState(md).turn).toBe("B");
    md = say(md, "B", "B", agents);
    expect(parseState(md).turn).toBe("C");
    md = say(md, "C", "C", agents);
    expect(parseState(md).turn).toBe("A");
    expect(parseState(md).maxRound).toBe(3);
  });
});

describe("prompt", () => {
  it("包含对方名字、规则与全文", () => {
    const md = renderTemplate("议题 X", AGENTS);
    const p = renderPrompt(md, "A", AGENTS);
    expect(p).toContain("「B」");
    expect(p).toContain("[END]");
    expect(p).toContain("议题 X");
  });
});
