/**
 * MCP 评论工具(AI 标识):调用 MCP 的必然是 AI,评论云端带 via_ai 标识。
 * ① MCP(stdio 语义)创建锚定评论 → viaAi=true;同正文同片段 quote 预校验放行
 * ② quote 不在正文 → 工具层直接引导(不打到服务端)
 * ③ 回复(parent_id)无需锚点 → viaAi=true
 * ④ resolve/delete 走通;⑤ Web 会话创建的评论 viaAi=false(标识不可伪造)
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app } from "../src/app";
import { startServer } from "../src/index";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { users } from "../src/schema";

const P = { username: "__mcp_cmt", email: "__mcp_cmt@test", displayName: "AI评论员" };
const PORT = 3179;
let server: ReturnType<typeof startServer>;
let token = "";
let docId = 0;
let cookie = "";

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE t FROM api_tokens t JOIN users u ON t.user_id = u.id WHERE u.username = '__mcp_cmt'`);
  await db.execute(sql`DELETE c FROM comments c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_cmt'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_cmt'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_cmt'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_cmt'`);
  await db.delete(users).where(eq(users.username, P.username));
}

beforeAll(async () => {
  await cleanup();
  const [u] = await db.insert(users).values(P);
  cookie = `velora_session=${await createSessionToken(u.insertId)}`;
  const created = await app.request("/api/tokens", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: "MCP 评论测试" }),
  });
  token = ((await created.json()) as { token: string }).token;
  const doc = await app.request("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ title: "MCP 评论标识验证", contentMd: "# 标题\n\n这是被 AI 评论的句子,保持原样。\n\n结尾段。\n" }),
  });
  docId = ((await doc.json()) as { id: number }).id;
  server = startServer(PORT);
});

afterAll(async () => {
  await cleanup();
  server?.close();
  await pool.end();
});

async function connect(): Promise<Client> {
  const client = new Client({ name: "velora-test", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp?token=${token}`)));
  return client;
}

function textOf(result: unknown): string {
  const r = result as { content: { type: string; text?: string }[] };
  return r.content.map((p) => p.text ?? "").join("\n");
}

function isErr(result: unknown): boolean {
  return (result as { isError?: boolean }).isError === true;
}

it("① MCP 锚定评论 → 云端 viaAi=true 且返回带 🤖", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toContain("velora_add_comment");

  const r = await client.callTool({
    name: "velora_add_comment",
    arguments: { doc_id: docId, body: "这句建议补充来源引用", quote: "这是被 AI 评论的句子" },
  });
  expect(isErr(r)).toBe(false);
  expect(textOf(r)).toContain("🤖");

  const list = await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } });
  const { comments } = (await list.json()) as { comments: { id: number; viaAi?: boolean; parentId: number | null }[] };
  expect(comments.some((c) => c.viaAi === true && c.parentId === null)).toBe(true);
  await client.close();
});

it("② quote 不在正文 → 工具层直接引导原样复制", async () => {
  const client = await connect();
  const r = await client.callTool({
    name: "velora_add_comment",
    arguments: { doc_id: docId, body: "评一段不存在的话", quote: "正文里根本没有这句话" },
  });
  expect(isErr(r)).toBe(true);
  expect(textOf(r)).toContain("原样复制");
  await client.close();
});

it("③ 回复评论(parent_id,无锚点)→ viaAi=true", async () => {
  const client = await connect();
  const list0 = await client.callTool({ name: "velora_get_comments", arguments: { doc_id: docId } });
  const id = Number(textOf(list0).match(/#(\d+)/)?.[1] ?? 0);
  expect(id).toBeGreaterThan(0);

  const r = await client.callTool({
    name: "velora_add_comment",
    arguments: { doc_id: docId, body: "已按建议补上引用,请复核", parent_id: id },
  });
  expect(isErr(r)).toBe(false);
  expect(textOf(r)).toContain(`回复 #${id}`);

  const list = await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } });
  const { comments } = (await list.json()) as { comments: { parentId: number | null; viaAi?: boolean }[] };
  expect(comments.some((c) => c.parentId === id && c.viaAi === true)).toBe(true);
  await client.close();
});

it("④ resolve 走通(AI 完成修改后关闭评论)", async () => {
  const client = await connect();
  const list0 = await client.callTool({ name: "velora_get_comments", arguments: { doc_id: docId } });
  const id = Number(textOf(list0).match(/#(\d+)/)?.[1] ?? 0);
  const r = await client.callTool({ name: "velora_resolve_comment", arguments: { doc_id: docId, comment_id: id, resolved: true } });
  expect(isErr(r)).toBe(false);
  expect(textOf(r)).toContain("标记解决");

  const list = await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } });
  const { comments } = (await list.json()) as { comments: { id: number; resolved: boolean }[] };
  expect(comments.find((c) => c.id === id)?.resolved).toBe(true);
  await client.close();
});

it("⑤ Web 会话创建的评论 viaAi=false(标识由认证通道决定,不可请求体伪造)", async () => {
  const res = await app.request(`/api/docs/${docId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      body: "人工评论",
      anchor: { quote: "结尾段", prefix: "", suffix: "" },
      viaAi: true, // 恶意伪造:应被忽略
    }),
  });
  expect(res.status).toBe(200);
  const list = await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } });
  const { comments } = (await list.json()) as { comments: { body: string; viaAi?: boolean }[] };
  expect(comments.find((c) => c.body === "人工评论")?.viaAi).toBe(false);
});
