/**
 * MCP over HTTP 的文档上传与读取:AI 客户端(远端)只能直传正文,工具必须据此建文档。
 * ① initialize + tools/list 可见 velora_upload_doc 且其 schema 含 content_md
 * ② content_md 直传 → 云端真建出文档(可被 /api/docs 列到)
 * ③ 只给 local_path → 明确报错引导(不静默失败)
 * ④ velora_get_doc 按 title 读回真实正文与版本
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

const P = { username: "__mcp_probe", email: "__mcp@test", displayName: "MCP探针" };
const PORT = 3177;
let server: ReturnType<typeof startServer>;
let token = "";

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE t FROM api_tokens t JOIN users u ON t.user_id = u.id WHERE u.username = '__mcp_probe'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_probe'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_probe'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__mcp_probe'`);
  await db.delete(users).where(eq(users.username, P.username));
}

beforeAll(async () => {
  await cleanup();
  const [u] = await db.insert(users).values(P);
  const cookie = `velora_session=${await createSessionToken(u.insertId)}`;
  const created = await app.request("/api/tokens", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: "MCP 上传测试" }),
  });
  token = ((await created.json()) as { token: string }).token;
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
  const r = result as { content: { type: string; text?: string }[]; isError?: boolean };
  return r.content.map((p) => p.text ?? "").join("\n");
}

it("远端接入:upload_doc 暴露 content_md,直传正文能真建出云端文档", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const upload = tools.find((t) => t.name === "velora_upload_doc");
  expect(upload).toBeDefined();
  expect(Object.keys(upload!.inputSchema.properties ?? {})).toContain("content_md");

  const result = await client.callTool({
    name: "velora_upload_doc",
    arguments: { content_md: "# MCP 直传\n\n这是通过 content_md 建的文档。\n", title: "MCP 直传验证" },
  });
  expect((result as { isError?: boolean }).isError).not.toBe(true);
  expect(textOf(result)).toContain("已上云");

  const list = await app.request("/api/docs", { headers: { Authorization: `Bearer ${token}` } });
  const { docs } = (await list.json()) as { docs: { title: string; version: number }[] };
  expect(docs.map((d) => d.title)).toContain("MCP 直传验证");
  await client.close();
});

it("远端接入:只给 local_path 时明确引导改用 content_md", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "velora_upload_doc",
    arguments: { local_path: "/var/lib/jenkins/workspace/设计.md" },
  });
  expect((result as { isError?: boolean }).isError).toBe(true);
  expect(textOf(result)).toContain("content_md");
  await client.close();
});

it("远端接入:缺省 title 时取正文首个标题", async () => {
  const client = await connect();
  await client.callTool({
    name: "velora_upload_doc",
    arguments: { content_md: "# 标题取自正文\n\n正文。\n" },
  });
  const list = await app.request("/api/docs", { headers: { Authorization: `Bearer ${token}` } });
  const { docs } = (await list.json()) as { docs: { title: string }[] };
  expect(docs.map((d) => d.title)).toContain("标题取自正文");
  await client.close();
});

it("远端接入:get_doc 按 title 读回云端真实正文与版本", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toContain("velora_get_doc");

  const result = await client.callTool({
    name: "velora_get_doc",
    arguments: { title: "MCP 直传验证" },
  });
  expect((result as { isError?: boolean }).isError).not.toBe(true);
  const text = textOf(result);
  expect(text).toContain("「MCP 直传验证」");
  expect(text).toContain("# MCP 直传");
  expect(text).toContain("建的文档"); // 正文真实读回(_ 被服务端转义,断言避开下划线)
  expect(text).toMatch(/ v1 /);
  await client.close();
});

it("远端接入:get_doc 命中不存在标题时返回指引而非静默", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "velora_get_doc",
    arguments: { title: "根本不存在的文档标题 xyz" },
  });
  expect((result as { isError?: boolean }).isError).toBe(true);
  expect(textOf(result)).toContain("velora_list_docs");
  await client.close();
});
