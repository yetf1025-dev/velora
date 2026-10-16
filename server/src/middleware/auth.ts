/**
 * 鉴权中间件:校验 session cookie,注入 c.var.user;未登录 401。
 * 用法:route.use('*', authMiddleware) 或逐路由。
 */
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { db } from "../lib/db";
import { SESSION_COOKIE_NAME, verifySession } from "../lib/session";
import { users } from "../schema";

/** Hono 环境变量声明:经过 authMiddleware 后 c.get("user") 可用 */
export type AppEnv = {
  Variables: { user: AuthedUser };
};

export type AuthedUser = {
  id: number;
  username: string;
  email: string;
  displayName: string;
  feishuOpenId: string | null;
  avatarUrl: string | null;
};

export const authMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  // 桌面端:Authorization: Bearer <token>;Web:cookie
  const authHeader = c.req.header("authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  const token = bearer || getCookie(c, SESSION_COOKIE_NAME) || "";
  const uid = await verifySession(token);
  if (uid == null) {
    return c.json({ error: { code: "UNAUTHORIZED", message: "未登录" } }, 401);
  }
  const [user] = await db.select().from(users).where(eq(users.id, uid));
  if (!user) {
    return c.json({ error: { code: "UNAUTHORIZED", message: "用户不存在" } }, 401);
  }
  c.set("user", {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    feishuOpenId: user.feishuOpenId,
    avatarUrl: user.avatarUrl,
  } satisfies AuthedUser);
  await next();
};
