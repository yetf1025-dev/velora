/**
 * 两个 agent 通过同一篇 Velora 文档对话的 e2e。
 *
 * 走真实 HTTP 路由 + 真实 DB,身份用两个不同的 vlt_ API Token(和线上 MCP/AI 工具同一条通道)。
 * 断言的是协议的两条承诺:
 *   ① 分槽写入 → 连续多轮提交,整条版本线干净(每版可归到具体作者,无 merge、无 conflict);
 *   ② 不同槽位并发修改 → 服务端三方合并不吞任何一方内容(人类插话也不丢)。
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docRevisions, users } from "../src/schema";
import { applyReply, parseState, renderTemplate } from "../../scripts/agent-dialog/protocol";

const AGENTS = ["A", "B"];
const P = {
  a: { username: "__ad_a", email: "__ad_a@test", displayName: "Agent A" },
  b: { username: "__ad_b", email: "__ad_b@test", displayName: "Agent B" },
};
const ids: Record<string, number> = {};
const cookies: Record<string, string> = {};
const tokens: Record<string, string> = {};
let docId = 0;

const jsonHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
  "Content-Type": "application/json",
  ...extra,
});
const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__ad_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__ad_%'`);
}

type DocBody = { id: number; version: number; contentMd: string; canEdit: boolean };

async function readDoc(token: string): Promise<DocBody> {
  const res = await app.request(`/api/docs/${docId}`, { headers: bearer(token) });
  expect(res.status).toBe(200);
  return (await res.json()) as DocBody;
}

async function putContent(
  authHeaders: Record<string, string>,
  baseVersion: number,
  contentMd: string,
): Promise<{ status: number; body: { version?: number; merged?: boolean; conflicts?: unknown[]; contentMd?: string } }> {
  const res = await app.request(`/api/docs/${docId}/content`, {
    method: "PUT",
    headers: jsonHeaders(authHeaders),
    body: JSON.stringify({ baseVersion, contentMd }),
  });
  return { status: res.status, body: (await res.json()) as { version?: number } };
}

/** 一个 agent 的完整一轮:读 → 校验轮次 → 协议写入 → 提交 */
async function agentTurn(
  token: string,
  agent: string,
  reply: string,
): Promise<{
  status: number;
  body: { version?: number; merged?: boolean; conflicts?: unknown[]; contentMd?: string };
  round: number;
  turn: string;
}> {
  const doc = await readDoc(token);
  expect(doc.canEdit).toBe(true);
  const state = parseState(doc.contentMd);
  expect(state.turn).toBe(agent);
  const applied = applyReply(doc.contentMd, { agent, agents: AGENTS, reply });
  const res = await putContent(bearer(token), doc.version, applied.md);
  return { ...res, round: applied.round, turn: applied.turn };
}

beforeEach(async () => {
  await cleanup();
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
    const [u] = await db.insert(users).values(P[key]);
    ids[key] = u.insertId;
    cookies[key] = `velora_session=${await createSessionToken(u.insertId)}`;
    const tokRes = await app.request("/api/tokens", {
      method: "POST",
      headers: jsonHeaders({ Cookie: cookies[key] }),
      body: JSON.stringify({ name: `agent ${key}` }),
    });
    expect(tokRes.status).toBe(200);
    tokens[key] = ((await tokRes.json()) as { token: string }).token;
  }

  const created = await app.request("/api/docs", {
    method: "POST",
    headers: jsonHeaders({ Cookie: cookies.a }),
    body: JSON.stringify({
      title: "对话 e2e",
      contentMd: renderTemplate("e2e 议题", AGENTS),
    }),
  });
  expect(created.status).toBe(200);
  docId = ((await created.json()) as { id: number }).id;

  // B 通过正常授权接口获得编辑权(与产品里加协作者同一条路径)
  const collab = await app.request(`/api/docs/${docId}/collaborators`, {
    method: "POST",
    headers: jsonHeaders({ Cookie: cookies.a }),
    body: JSON.stringify({ userId: ids.b, role: "editor" }),
  });
  expect(collab.status).toBe(200);
});

afterAll(async () => {
  await cleanup();
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
  }
  await pool.end();
});

describe("两个 agent 互抛三轮", () => {
  it("每轮只有作者那一节变化,版本线干净(7 版 = 初始 + 6 条发言)", async () => {
    const texts: string[] = [];
    for (let round = 1; round <= 3; round++) {
      for (const [key, agent] of [
        ["a", "A"],
        ["b", "B"],
      ] as const) {
        const text = `${agent} 第 ${round} 条:${agent === "A" ? "我赞成先做小闭环" : "我担心并发下的丢更新"}`;
        texts.push(text);
        const r = await agentTurn(tokens[key], agent, text);
        expect(r.status).toBe(200);
        // 顺序提交不应触发合并/冲突:baseVersion 始终是最新
        expect(r.body.merged).toBeFalsy();
        expect(r.body.conflicts ?? []).toHaveLength(0);
      }
    }

    const doc = await readDoc(tokens.a);
    expect(doc.version).toBe(7);
    const state = parseState(doc.contentMd);
    expect(state.maxRound).toBe(6);
    expect(state.turn).toBe("A");
    expect(state.status).toBe("进行中");
    expect(state.messages.map((m) => `${m.round}${m.agent}`)).toEqual([
      "1A",
      "2B",
      "3A",
      "4B",
      "5A",
      "6B",
    ]);
    for (const t of texts) expect(doc.contentMd).toContain(t);

    // 版本线:1..7 齐全,且每条发言的作者可追溯
    const revs = await app.request(`/api/docs/${docId}/revisions`, { headers: bearer(tokens.a) });
    const rows = ((await revs.json()) as { revisions: { version: number }[] }).revisions;
    expect(rows.map((r) => r.version).sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    // v2 = A 的第 1 条,v3 = B 的第 1 条:版本线可归到具体作者
    const [v2] = await db
      .select()
      .from(docRevisions)
      .where(and(eq(docRevisions.docId, docId), eq(docRevisions.version, 2)));
    const [v3] = await db
      .select()
      .from(docRevisions)
      .where(and(eq(docRevisions.docId, docId), eq(docRevisions.version, 3)));
    expect(v2.userId).toBe(ids.a);
    expect(v3.userId).toBe(ids.b);
  });
});

describe("不同块并发写", () => {
  it("人类改结论区 + agent 基于旧版本提交 → 三方合并,两边内容都在", async () => {
    // A 说第一轮 → v2,回合翻给 B
    const a = await agentTurn(tokens.a, "A", "A:R1 我倾向先做协议,不急着写服务端代码");
    expect(a.status).toBe(200);
    const snapshotV2 = (await readDoc(tokens.b)).contentMd;

    // 人类(A 的会话身份)在 v2 上改「结论区」
    const humanEdit = snapshotV2.replace(
      /- 结论[：:].*/,
      "- 结论：人类插话——先把 e2e 跑通，再谈产品化。",
    );
    expect(humanEdit).not.toBe(snapshotV2);
    const human = await putContent({ Cookie: cookies.a }, 2, humanEdit);
    expect(human.status).toBe(200);
    const afterHuman = await readDoc(tokens.a);
    expect(afterHuman.version).toBe(3);

    // B 仍然拿着 v2 的正文提交(模拟「读完之后云端被别人改了」)
    const stale = applyReply(snapshotV2, {
      agent: "B",
      agents: AGENTS,
      reply: "B:R2 同意先做协议,但回合行必须和正文同一笔提交",
    });
    const res = await putContent(bearer(tokens.b), 2, stale.md);
    expect(res.status).toBe(200);
    expect(res.body.merged).toBe(true);
    expect(res.body.conflicts ?? []).toHaveLength(0);

    const merged = (await readDoc(tokens.a)).contentMd;
    expect(merged).toContain("人类插话——先把 e2e 跑通");
    expect(merged).toContain("B:R2 同意先做协议");
    expect(merged).toContain("A:R1 我倾向先做协议");
    // 回合行被合并成 B 的版本(翻给 A)
    expect(parseState(merged).turn).toBe("A");
    expect(parseState(merged).maxRound).toBe(2);
  });
});
