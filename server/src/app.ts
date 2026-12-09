/**
 * Hono app(与启动入口分离,便于测试用 app.request 直测)。
 */
import { Hono } from "hono";
import { cors } from "hono/cors";
import { AppEnv } from "./middleware/auth";
import { authFeishuRoute } from "./routes/authFeishu";
import { foldersRoute } from "./routes/folders";
import { tokensRoute } from "./routes/tokens";
import { commentsRoute } from "./routes/comments";
import { docsRoute } from "./routes/docs";
import { authLdapRoute } from "./routes/authLdap";
import { meRoute } from "./routes/me";
import { usersRoute } from "./routes/users";
import { mcpRoute } from "./routes/mcp";
import { kbsRoute } from "./routes/kbs";

export const app = new Hono<AppEnv>();

// 桌面 WebView(tauri://localhost / http(s)://tauri.localhost)与本地 dev 前端跨域访问
app.use(
  "*",
  cors({
    origin: [
      "tauri://localhost",
      "http://tauri.localhost",
      "https://tauri.localhost",
      "http://localhost:1420",
      "http://localhost:1422",
    ],
    credentials: true,
  }),
);
// MCP 端点直连(header Token 鉴权,无 cookie 风险):放开任意来源
app.use("/api/mcp", cors(
  { origin: "*", allowHeaders: ["Content-Type", "Authorization", "VELORA_TOKEN", "Mcp-Session-Id", "MCP-Protocol-Version", "Last-Event-ID"], allowMethods: ["GET", "POST", "DELETE", "OPTIONS"] },
));
app.use("/mcp", cors({ origin: "*", allowHeaders: ["Content-Type", "Authorization", "VELORA_TOKEN", "Mcp-Session-Id", "MCP-Protocol-Version", "Last-Event-ID"], allowMethods: ["GET", "POST", "DELETE", "OPTIONS"] }));

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api", authFeishuRoute);
app.route("/api", commentsRoute);
app.route("/api", docsRoute);
app.route("/api", authLdapRoute);
app.route("/api", meRoute);
app.route("/api", usersRoute);
app.route("/api", foldersRoute);
app.route("/api", kbsRoute);
app.route("/api", tokensRoute);
// MCP over HTTP:自带 vlt_ Token 鉴权,不走 authMiddleware;
// 双路径注册 —— 客户端 URL 习惯不一(claude code http 传输会拼 /mcp),两种都通
app.route("/api", mcpRoute);
app.route("/", mcpRoute);
