/**
 * 选中评论(reader 及以上可评;云端元数据,绝不写入 md)。
 * POST /api/docs/:id/comments {body, anchor} → 锚定校验(miss 422)→ 广播 commentAdded
 * GET /api/docs/:id/comments → 列表(含作者与时间)
 */
import { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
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

/** 评论权限:协作者任意角色,或链接分享(read)的访问者——「有阅读权限的即可评论」 */
async function canComment(userId: number, docId: number): Promise<boolean> {
  if (await roleOf(userId, docId)) return true;
  const [doc] = await db
    .select({ linkShare: documents.linkShare })
    .from(documents)
    .where(eq(documents.id, docId));
  return doc?.linkShare === "read";
}

commentsRoute.post("/docs/:id/comments", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await canComment(user.id, docId))) {
    return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  }

  const body = (await c.req.json().catch(() => null)) as
    | { body?: string; anchor?: Anchor; parentId?: unknown }
    | null;
  if (!body || typeof body.body !== "string" || !body.body.trim()) {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少评论内容" } }, 400);
  }
  // 回复:父评论必须存在且属于同一文档
  let parentId: number | null = null;
  if (typeof body.parentId === "number" && Number.isInteger(body.parentId)) {
    const [parent] = await db
      .select({ id: comments.id })
      .from(comments)
      .where(and(eq(comments.id, body.parentId), eq(comments.docId, docId)));
    if (!parent) return c.json({ error: { code: "BAD_REQUEST", message: "父评论不存在" } }, 400);
    parentId = body.parentId;
  }
  const anchor = body.anchor;
  if (parentId === null && (!anchor || typeof anchor.quote !== "string" || !anchor.quote.trim())) {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少锚定 quote" } }, 400);
  }
  const fullAnchor: Anchor = anchor
    ? {
        quote: anchor.quote,
        prefix: typeof anchor.prefix === "string" ? anchor.prefix : "",
        suffix: typeof anchor.suffix === "string" ? anchor.suffix : "",
      }
    : { quote: "", prefix: "", suffix: "" };

  if (parentId === null) {
    const [doc] = await db
      .select({ contentMd: documents.contentMd })
      .from(documents)
      .where(eq(documents.id, docId));
    if (!doc || !anchorResolvable(doc.contentMd, fullAnchor)) {
      return c.json({ error: { code: "ANCHOR_MISS", message: "锚定文字在文档中不存在" } }, 422);
    }
  }

  const [row] = await db
    .insert(comments)
    .values({ docId, userId: user.id, body: body.body.trim(), anchorJson: fullAnchor, parentId });
  const comment = {
    id: row.insertId,
    docId,
    userId: user.id,
    displayName: user.displayName,
    body: body.body.trim(),
    anchor: fullAnchor,
    parentId,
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
  if (!(await canComment(user.id, docId))) {
    return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  }
  const rows = await db
    .select({
      id: comments.id,
      userId: comments.userId,
      displayName: users.displayName,
      body: comments.body,
      // 前端与 WS 广播都用 anchor 字段名;直出列名 anchorJson 曾让锚点文字永不显示
      anchor: comments.anchorJson,
      parentId: comments.parentId,
      mismatch: comments.mismatch,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.userId))
    .where(eq(comments.docId, docId))
    .orderBy(desc(comments.createdAt));
  return c.json({ comments: rows });
});
