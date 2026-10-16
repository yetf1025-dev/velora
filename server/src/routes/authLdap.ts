/**
 * POST /api/auth/ldap {username, password} → LDAP 验证 → upsert user → 签发 session cookie。
 * 身份合并约定:同一 username 复用已有行(更新 displayName/email/ldapDn),不重复建户。
 */
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { db } from "../lib/db";
import { authenticateLdap } from "../lib/ldap";
import { SESSION_COOKIE_NAME, createSessionToken } from "../lib/session";
import { users } from "../schema";

export const authLdapRoute = new Hono();

authLdapRoute.post("/auth/ldap", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | { username?: string; password?: string }
    | null;
  const { username, password } = body ?? {};
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return c.json({ error: { code: "BAD_REQUEST", message: "需要 username 与 password" } }, 400);
  }

  const ldapUser = await authenticateLdap(username, password);
  if (!ldapUser) {
    return c.json({ error: { code: "UNAUTHORIZED", message: "LDAP 用户名或密码错误" } }, 401);
  }

  const [existing] = await db.select().from(users).where(eq(users.username, username));
  let uid: number;
  if (existing) {
    uid = existing.id;
    await db
      .update(users)
      .set({
        displayName: ldapUser.displayName,
        email: ldapUser.email ?? existing.email,
        ldapDn: ldapUser.dn,
        updatedAt: new Date(),
      })
      .where(eq(users.id, uid));
  } else {
    const [created] = await db
      .insert(users)
      .values({
        username,
        email: ldapUser.email ?? `${username}@ldap.local`,
        displayName: ldapUser.displayName,
        ldapDn: ldapUser.dn,
      });
    uid = created.insertId;
  }

  const token = await createSessionToken(uid);
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 86400,
  });
  // 桌面端(跨源 WebView)无法依赖 cookie,返回 token 走 Bearer
  return c.json({ id: uid, username, displayName: ldapUser.displayName, token });
});
