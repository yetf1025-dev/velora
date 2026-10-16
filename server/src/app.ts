/**
 * Hono app(与启动入口分离,便于测试用 app.request 直测)。
 */
import { Hono } from "hono";
import { AppEnv } from "./middleware/auth";
import { authFeishuRoute } from "./routes/authFeishu";
import { authLdapRoute } from "./routes/authLdap";
import { meRoute } from "./routes/me";

export const app = new Hono<AppEnv>();

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api", authFeishuRoute);
app.route("/api", authLdapRoute);
app.route("/api", meRoute);
