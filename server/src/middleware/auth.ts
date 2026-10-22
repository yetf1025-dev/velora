/**
 * 鉴权中间件:校验 session cookie / API Token,注入 c.var.user;未登录 401。
 * 三种凭证(优先级从高到低):
 * - Authorization: Bearer vlt_…(API Token,AI 工具/脚本用,权限=所属用户)
 * - Authorization: Bearer <jwt>(桌面端会话)
 * - Cookie velora_session(Web 端)
 */
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../lib/db";
import { SESSION_COOKIE_NAME, verifySession } from "../lib/session";
import { apiTokens, users } from "../schema";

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

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** API Token 鉴权:sha256 命中即注入用户;节流回写 last_used_at(每 token 每 10 分钟) */
const tokenLastWrite = new Map<number, number>();

async function userByApiToken(token: string): Promise<AuthedUser | null> {
  const [row] = await db
    .select({
      tokenId: apiTokens.id,
      id: users.id,
      username: users.username,
      email: users.email,
      displayName: users.displayName,
      feishuOpenId: users.feishuOpenId,
      avatarUrl: users.avatarUrl,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, sha256(token)))
    .limit(1);
  if (!row) return null;
  const now = Date.now();
  if (now - (tokenLastWrite.get(row.tokenId) ?? 0) > 600_000) {
    tokenLastWrite.set(row.tokenId, now);
    void db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.tokenId)).catch(() => {});
  }
  const { tokenId: _tokenId, ...user } = row;
  return user;
}

async function loadUser(uid: number): Promise<AuthedUser | null> {
  const [user] = await db.select().from(users).where(eq(users.id, uid));
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    feishuOpenId: user.feishuOpenId,
    avatarUrl: user.avatarUrl,
  };
}

export const authMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header("authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  let user: AuthedUser | null = null;
  if (bearer.startsWith("vlt_")) {
    // API Token:失败即 401,不回退其他凭证(避免语义混淆)
    user = await userByApiToken(bearer);
    if (!user) return c.json({ error: { code: "UNAUTHORIZED", message: "API Token 无效" } }, 401);
  } else {
    const token = bearer || getCookie(c, SESSION_COOKIE_NAME) || "";
    const uid = token ? await verifySession(token) : null;
    if (uid != null) user = await loadUser(uid);
  }
  if (!user) {
    return c.json({ error: { code: "UNAUTHORIZED", message: "未登录" } }, 401);
  }
  c.set("user", user satisfies AuthedUser);
  await next();
};
