/**
 * GET /api/users/search?q= —— 通讯录搜索(LIKE 转义,前 20 条)。
 */
import { Hono } from "hono";
import { like, or, sql } from "drizzle-orm";
import { db } from "../lib/db";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { users } from "../schema";

export const usersRoute = new Hono<AppEnv>();

usersRoute.use("/users/search", authMiddleware);

usersRoute.get("/users/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (!q) return c.json({ users: [] });
  // LIKE 转义:% _ \(默认转义符)
  const escaped = q.replace(/[\\%_]/g, (m) => `\\${m}`);
  const pattern = `%${escaped}%`;
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      boundRaw: sql<number>`(${users.feishuOpenId} IS NOT NULL)`,
    })
    .from(users)
    .where(or(like(users.username, pattern), like(users.displayName, pattern)))
    .limit(20);
  return c.json({
    users: rows.map((r) => ({ ...r, feishuBound: r.boundRaw === 1, boundRaw: undefined })),
  });
});
