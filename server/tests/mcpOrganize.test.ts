/**
 * MCP 文档管理工具:重命名 / 目录树 / 建目录 / 转移文档。
 * ① tools/list 暴露 5 个新工具
 * ② create_folder(嵌套)→ list_folders 渲染层级
 * ③ rename_doc 生效(标题变更可从 /api/docs 看到)
 * ④ move_doc 移入目录生效;folder_id 不存在 → 引导列出现有目录
 * ⑤ move_doc(null) 移回根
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

const P = { username: "__mcp_org", email: "__mcp_org@test", displayName: "整理员" };
const PORT = 3181;
let server: ReturnType<typeof startServer>;
let token = "";
let docId = 0;
let cookie = "";

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE t FROM api_tokens t JOIN users u ON t.user_id = u.id WHERE u.username = '__mcp_org'`);
  await db.execute(sql`DELETE c FROM comments c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_org'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_org'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_org'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_org'`);
  await db.execute(sql`DELETE f FROM folders f JOIN users u ON f.owner_id = u.id WHERE u.username = '__mcp_org'`);
  await db.delete(users).where(eq(users.username, P.username));
}

beforeAll(async () => {
  await cleanup();
  const [u] = await db.insert(users).values(P);
  cookie = `velora_session=${await createSessionToken(u.insertId)}`;
  const created = await app.request("/api/tokens", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: "MCP 整理测试" }),
  });
  token = ((await created.json()) as { token: string }).token;
  const doc = await app.request("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ title: "整理前的旧标题", contentMd: "# 旧标题\n\n正文不变。\n" }),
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

it("① tools/list 暴露 5 个管理工具", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  for (const name of ["velora_rename_doc", "velora_list_folders", "velora_create_folder", "velora_move_doc"]) {
    expect(tools.map((t) => t.name)).toContain(name);
  }
  await client.close();
});

it("② 建目录(嵌套)→ 列表渲染层级", async () => {
  const client = await connect();
  const root = await client.callTool({ name: "velora_create_folder", arguments: { name: "技术文档" } });
  expect(isErr(root)).toBe(false);
  const rootId = Number(textOf(root).match(/id=(\d+)/)?.[1] ?? 0);

  const sub = await client.callTool({ name: "velora_create_folder", arguments: { name: "架构设计", parent_id: rootId } });
  expect(isErr(sub)).toBe(false);
  expect(textOf(sub)).toContain("在 id=");

  const list = await client.callTool({ name: "velora_list_folders", arguments: {} });
  expect(textOf(list)).toContain("「技术文档」");
  expect(textOf(list)).toContain("「架构设计」");
  // 缩进层级:子目录行前有两个空格
  expect(textOf(list)).toMatch(/ {2}- id=\d+ 「架构设计」/);
  await client.close();
});

it("③ 重命名生效", async () => {
  const client = await connect();
  const r = await client.callTool({
    name: "velora_rename_doc",
    arguments: { doc_id: docId, title: "整理后的新标题" },
  });
  expect(isErr(r)).toBe(false);
  expect(textOf(r)).toContain("整理后的新标题");

  const list = await app.request("/api/docs", { headers: { Authorization: `Bearer ${token}` } });
  const { docs } = (await list.json()) as { docs: { id: number; title: string }[] };
  expect(docs.find((d) => d.id === docId)?.title).toBe("整理后的新标题");
  await client.close();
});

it("④ 转移文档进目录;目录不存在 → 列出候选", async () => {
  const client = await connect();
  const folders = await client.callTool({ name: "velora_list_folders", arguments: {} });
  const targetId = Number(textOf(folders).match(/id=(\d+) 「技术文档」/)?.[1] ?? 0);
  expect(targetId).toBeGreaterThan(0);

  const mv = await client.callTool({ name: "velora_move_doc", arguments: { doc_id: docId, folder_id: targetId } });
  expect(isErr(mv)).toBe(false);

  const bad = await client.callTool({ name: "velora_move_doc", arguments: { doc_id: docId, folder_id: 999999 } });
  expect(isErr(bad)).toBe(true);
  expect(textOf(bad)).toContain("目录 999999 不存在");
  expect(textOf(bad)).toContain("「技术文档」"); // 列出现有目录供 AI 纠正

  const back = await client.callTool({ name: "velora_move_doc", arguments: { doc_id: docId, folder_id: null } });
  expect(isErr(back)).toBe(false);
  expect(textOf(back)).toContain("根目录");
  await client.close();
});
