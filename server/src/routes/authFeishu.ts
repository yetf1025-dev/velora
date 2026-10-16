/**
 * 飞书 OAuth 登录 + 身份合并:
 * - GET /auth/feishu/login → 302 授权页
 * - GET /auth/feishu/callback?code=
 *     · email 命中现有用户 → 绑定 feishuOpenId → 登录成功(302 /)
 *     · 已登录(带 session)→ 直接绑定当前账号
 *     · 未关联且未登录 → 302 /bind?ticket=xxx(5 分钟票据)
 * - POST /auth/feishu/bind {ticket}(需登录态)→ 绑定当前账号
 */
import { Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "../lib/db";
import {
  authorizeUrl,
  getFeishuUser,
  savePendingIdentity,
  takePendingIdentity,
} from "../lib/feishu";
import { SESSION_COOKIE_NAME, createSessionToken, verifySession } from "../lib/session";
import { users } from "../schema";

export const authFeishuRoute = new Hono();

async function issueSession(c: Context, uid: number): Promise<void> {
  const token = await createSessionToken(uid);
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 86400,
  });
}

authFeishuRoute.get("/auth/feishu/login", (c) => {
  return c.redirect(authorizeUrl("login"));
});

authFeishuRoute.get("/auth/feishu/callback", async (c) => {
  const code = c.req.query("code");
  if (!code) return c.json({ error: { code: "BAD_REQUEST", message: "缺少 code" } }, 400);
  const identity = await getFeishuUser(code);
  if (!identity) {
    return c.json({ error: { code: "FEISHU_AUTH_FAILED", message: "飞书授权失败" } }, 401);
  }

  // ① email 命中现有用户(排除已绑定到其他 openId 的行)
  if (identity.email) {
    const [hit] = await db.select().from(users).where(eq(users.email, identity.email));
    if (hit) {
      await db
        .update(users)
        .set({ feishuOpenId: identity.openId, avatarUrl: identity.avatarUrl, updatedAt: new Date() })
        .where(eq(users.id, hit.id));
      await issueSession(c, hit.id);
      return c.redirect("/");
    }
  }

  // ② 已登录 → 直接绑定当前账号
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME) ?? "";
  const currentUid = await verifySession(sessionToken);
  if (currentUid != null) {
    await db
      .update(users)
      .set({ feishuOpenId: identity.openId, avatarUrl: identity.avatarUrl, updatedAt: new Date() })
      .where(and(eq(users.id, currentUid), or(isNull(users.feishuOpenId), ne(users.feishuOpenId, identity.openId))));
    return c.redirect("/");
  }

  // ③ 未关联且未登录 → 绑定票据
  const ticket = savePendingIdentity(identity);
  return c.redirect(`/bind?ticket=${ticket}`);
});

authFeishuRoute.post("/auth/feishu/bind", async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME) ?? "";
  const uid = await verifySession(sessionToken);
  if (uid == null) {
    return c.json({ error: { code: "UNAUTHORIZED", message: "请先登录" } }, 401);
  }
  const body = (await c.req.json().catch(() => null)) as { ticket?: string } | null;
  if (!body?.ticket) {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少 ticket" } }, 400);
  }
  const identity = takePendingIdentity(body.ticket);
  if (!identity) {
    return c.json({ error: { code: "TICKET_INVALID", message: "票据无效或过期" } }, 400);
  }
  await db
    .update(users)
    .set({ feishuOpenId: identity.openId, avatarUrl: identity.avatarUrl, updatedAt: new Date() })
    .where(eq(users.id, uid));
  return c.json({ ok: true });
});
