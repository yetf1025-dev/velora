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

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api", authFeishuRoute);
app.route("/api", commentsRoute);
app.route("/api", docsRoute);
app.route("/api", authLdapRoute);
app.route("/api", meRoute);
app.route("/api", usersRoute);
app.route("/api", foldersRoute);
app.route("/api", tokensRoute);
