/**
 * 选中评论(reader 及以上可评;云端元数据,绝不写入 md)。
 * POST /api/docs/:id/comments {body, anchor} → 锚定校验(miss 422)→ 广播 commentAdded
 * GET /api/docs/:id/comments → 列表(含作者与时间)
 */
import { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import { db } from "../lib/db";
import { anchorResolvable, type Anchor } from "../lib/anchor";
import { roleOf } from "../lib/perm";
import { broadcast } from "../lib/wsHub";
import { notifyComment } from "../lib/notify";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { comments, documents, users } from "../schema";

export const commentsRoute = new Hono<AppEnv>();

commentsRoute.use("/docs/:id/comments*", authMiddleware);

/** :id 非整数直接 404,不进 SQL(NaN 曾打穿 WHERE 子句) */
function intParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

commentsRoute.post("/docs/:id/comments", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!role) return c.json({ error: { code: "NOT_FOUND" } }, 404);

  const body = (await c.req.json().catch(() => null)) as
    | { body?: string; anchor?: Anchor }
    | null;
  if (!body || typeof body.body !== "string" || !body.body.trim()) {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少评论内容" } }, 400);
  }
  const anchor = body.anchor;
  if (!anchor || typeof anchor.quote !== "string" || !anchor.quote.trim()) {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少锚定 quote" } }, 400);
  }
  const fullAnchor: Anchor = {
    quote: anchor.quote,
    prefix: typeof anchor.prefix === "string" ? anchor.prefix : "",
    suffix: typeof anchor.suffix === "string" ? anchor.suffix : "",
  };

  const [doc] = await db
    .select({ contentMd: documents.contentMd })
    .from(documents)
    .where(eq(documents.id, docId));
  if (!doc || !anchorResolvable(doc.contentMd, fullAnchor)) {
    return c.json({ error: { code: "ANCHOR_MISS", message: "锚定文字在文档中不存在" } }, 422);
  }

  const [row] = await db
    .insert(comments)
    .values({ docId, userId: user.id, body: body.body.trim(), anchorJson: fullAnchor });
  const comment = {
    id: row.insertId,
    docId,
    userId: user.id,
    displayName: user.displayName,
    body: body.body.trim(),
    anchor: fullAnchor,
    mismatch: false,
    createdAt: new Date().toISOString(),
  };
  broadcast(docId, { t: "commentAdded", comment });
  // 通知文档所有者(T30;需查文档 owner——评论路由未取 doc 行,补查)
  void (async () => {
    const { documents } = await import("../schema");
    const [d] = await db.select().from(documents).where(eq(documents.id, docId));
    if (d) notifyComment(docId, d.title, d.ownerId, user.displayName);
  })();
  return c.json({ comment });
});

commentsRoute.get("/docs/:id/comments", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!role) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const rows = await db
    .select({
      id: comments.id,
      userId: comments.userId,
      displayName: users.displayName,
      body: comments.body,
      anchorJson: comments.anchorJson,
      mismatch: comments.mismatch,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.userId))
    .where(eq(comments.docId, docId))
    .orderBy(desc(comments.createdAt));
  return c.json({ comments: rows });
});
