/**
 * MCP over HTTP(/api/mcp):StreamableHTTP 传输,免本地安装——
 * AI 客户端(Claude Code / Codex / Cursor 等)直接填 URL 即接入。
 * 鉴权:Header `VELORA_TOKEN: vlt_…`(或 Authorization: Bearer vlt_…),按 Token 所属用户行权。
 * 工具实现与 stdio 版同源(apps/mcp-server/src/tools.ts 经相对路径导入)。
 */
import { Hono, type Context } from "hono";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../lib/db";
import { apiTokens, users } from "../schema";
// stdio 版工具注册(mcp-server 不进 server 的依赖图,直接相对路径引源码会有 TS 工程
// 边界问题;这里用 dist 产物:构建脚本先 build mcp-server 再 build server)
// mcp-server 是独立包:server 直接用其构建产物(部署脚本先 build mcp-server)
// @ts-ignore -- 构建产物无 .d.ts
import { registerTools } from "../../../apps/mcp-server/dist/tools.js";
// @ts-ignore
import { VeloraApi } from "../../../apps/mcp-server/dist/api.js";

export const mcpRoute = new Hono();

/** Token → 用户(与 middleware/auth.ts 同 hash 规则;不复用是避免 cookie 语义耦合) */
async function userByToken(raw: string): Promise<{ id: number } | null> {
  if (!raw.startsWith("vlt_")) return null;
  const hash = createHash("sha256").update(raw).digest("hex");
  const [row] = await db
    .select({ tokenId: apiTokens.id, userId: apiTokens.userId })
    .from(apiTokens)
    .where(eq(apiTokens.tokenHash, hash))
    .limit(1);
  if (!row) return null;
  // last_used_at 节流回写省略(该表本路由只读;统计可在 tokens 面板看)
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, row.userId));
  return u ?? null;
}

const handler = async (c: Context) => {
  // 鉴权三通道(按优先级):?token= query(部分客户端 HTTP 传输无法自定义 header,如
  // claude code 对 401 强制走 OAuth 探测)→ VELORA_TOKEN header → Authorization Bearer
  const raw =
    new URL(c.req.url).searchParams.get("token") ??
    c.req.header("VELORA_TOKEN") ??
    (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const user = await userByToken(raw);
  if (!user) {
    return c.json(
      { error: { code: "UNAUTHORIZED", message: "需要有效的 VELORA_TOKEN header(vlt_…)" } },
      401,
      { "WWW-Authenticate": 'Bearer realm="velora", error="invalid_token"' },
    );
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // 无状态模式(客户端每请求自带会话头),适配多实例
    enableJsonResponse: true,
  });
  const server = new McpServer({ name: "velora-mcp", version: "0.1.0" });
  // API 基地址 = 本服务自身:Host 头优先(经 nginx 代理时 $host 不带端口,须用 $http_host——
  // 由 nginx 侧修正转发头);兜底 X-Forwarded-Host / req.url origin。
  const host = c.req.header("x-forwarded-host") ?? c.req.header("host") ?? new URL(c.req.url).host;
  const proto = c.req.header("x-forwarded-proto") ?? "http";
  const api = new VeloraApi(`${proto}://${host}`, raw);
  // HTTP 接入:工具跑在服务端,读不到客户端文件 → 关闭本地文件/关联语义,上传走 content_md
  registerTools(server, api, { localFs: false });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
};

mcpRoute.all("/mcp", handler);
mcpRoute.all("/api/mcp", handler);

// OAuth 发现路径:客户端收到 401 会来探测 OAuth 元数据;声明"非 OAuth 资源"(404 JSON),
// 引导其用 WWW-Authenticate 提示的 header 方式。nginx 兜底会返回 index.html → SDK JSON 解析报错的根因。
// well-known 全域兜底:一律 404 JSON(SDK 解析任何发现响应都不会撞上 HTML)
mcpRoute.all("/.well-known/*", (c) => c.json({ error: "not_found" }, 404));
mcpRoute.all("/.well-known/*/*", (c) => c.json({ error: "not_found" }, 404));
// OAuth 动态客户端注册探测:明确拒绝(JSON),不让 nginx 静态兜底回 405 HTML
mcpRoute.all("/register", (c) => c.json({ error: "registration_disabled" }, 404));
