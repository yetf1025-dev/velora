/**
 * API Token 路由(用户本人管理):
 * - GET    /api/tokens       列表(不含明文)
 * - POST   /api/tokens       创建 {name} → 明文 vlt_… 仅此一次返回
 * - DELETE /api/tokens/:id   撤销
 * Token 用法:Authorization: Bearer vlt_…(权限=所属用户,如上传文档)
 */
import { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { db } from "../lib/db";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { apiTokens } from "../schema";

export const tokensRoute = new Hono<AppEnv>();

tokensRoute.use("/tokens", authMiddleware);
tokensRoute.use("/tokens/*", authMiddleware);

tokensRoute.get("/tokens", async (c) => {
  const user = c.get("user");
  const rows = await db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      prefix: apiTokens.prefix,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, user.id))
    .orderBy(desc(apiTokens.id));
  return c.json({ tokens: rows });
});

tokensRoute.post("/tokens", async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" && body.name.trim() !== "" ? body.name.trim() : "API Token";
  const token = `vlt_${randomBytes(24).toString("hex")}`;
  const [row] = await db.insert(apiTokens).values({
    userId: user.id,
    name,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    prefix: token.slice(0, 12),
  });
  return c.json({ id: row.insertId, name, token });
});

tokensRoute.delete("/tokens/:id", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  await db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id)));
  return c.json({ ok: true });
});
