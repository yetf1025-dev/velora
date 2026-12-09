/**
 * 选中评论(reader 及以上可评;云端元数据,绝不写入 md)。
 * POST /api/docs/:id/comments {body, anchor} → 锚定校验(miss 422)→ 广播 commentAdded
 * GET /api/docs/:id/comments → 列表(含作者与时间)
 */
import { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../lib/db";
import { anchorHit, isMindNodeAnchor, type Anchor, type AnyAnchor } from "../lib/anchor";
import { accessDoc, atLeast } from "../lib/perm";
import { broadcast } from "../lib/wsHub";
import { notifyComment } from "../lib/notify";
import type { MiddlewareHandler } from "hono";
import { authMiddleware, optionalAuth, AppEnv } from "../middleware/auth";

/** 匿名只读:GET /api/docs/:id/comments(链接读者可看评论);POST/PATCH 强制登录 */
const commentsAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method === "GET" && /^\/docs\/\d+\/comments$/.test(c.req.path.replace("/api", ""))) {
    return optionalAuth(c, next);
  }
  return authMiddleware(c, next);
};
import { comments, documents, users } from "../schema";

export const commentsRoute = new Hono<AppEnv>();

commentsRoute.use("/docs/:id/comments*", commentsAuth);

/** :id 非整数直接 404,不进 SQL(NaN 曾打穿 WHERE 子句) */
function intParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

/** 评论权限:协作者任意角色,或链接分享(read)的访问者——「有阅读权限的即可评论」 */
async function canComment(userId: number, docId: number): Promise<boolean> {
  const access = await accessDoc(userId, docId, { allowLinkShare: true });
  return access != null;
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
  const rawAnchor: unknown = body.anchor;
  const anchor = rawAnchor as Anchor | undefined;
  const isMind = isMindNodeAnchor(rawAnchor);
  if (
    parentId === null &&
    (isMind
      ? !String(rawAnchor.uid ?? "").trim()
      : !anchor || typeof anchor.quote !== "string" || !anchor.quote.trim())
  ) {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少锚定 quote" } }, 400);
  }
  const fullAnchor: AnyAnchor = isMind
    ? {
        kind: "mind-node",
        uid: String(rawAnchor.uid),
        quote: typeof rawAnchor.quote === "string" ? rawAnchor.quote : "",
      }
    : anchor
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
    if (!doc || !anchorHit(doc.contentMd, fullAnchor)) {
      return c.json({ error: { code: "ANCHOR_MISS", message: "锚定位置在文档中不存在" } }, 422);
    }
  }

  const [row] = await db
    .insert(comments)
    .values({ docId, userId: user.id, body: body.body.trim(), anchorJson: fullAnchor, parentId, viaAi: user.viaApiToken });
  const comment = {
    id: row.insertId,
    docId,
    userId: user.id,
    displayName: user.displayName,
    body: body.body.trim(),
    anchor: fullAnchor,
    parentId,
    mismatch: false,
    resolved: false,
    viaAi: user.viaApiToken,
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
  const uid = c.get("user")?.id ?? 0;
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await canComment(uid, docId))) {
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
      resolved: comments.resolved,
      viaAi: comments.viaAi,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.userId))
    .where(eq(comments.docId, docId))
    .orderBy(desc(comments.createdAt));
  return c.json({ comments: rows });
});

/** PATCH /api/docs/:id/comments/:commentId {resolved} —— 标记解决/重新打开
 *  (飞书模型:解决是轻量终态,不删除;回复跟随顶层卡归属)
 *  权限:editor 及以上,或评论作者本人;链接分享读者不可(能评不能解决) */
commentsRoute.patch("/docs/:id/comments/:commentId", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  const commentId = intParam(c.req.param("commentId"));
  if (docId === null || commentId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [row] = await db
    .select({ userId: comments.userId })
    .from(comments)
    .where(and(eq(comments.id, commentId), eq(comments.docId, docId)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "评论不存在" } }, 404);
  const access = await accessDoc(user.id, docId, { allowLinkShare: true });
  const role = access?.role ?? null;
  // 非协作者:先按文档不可见 404(不泄露评论存在性),再看作者/编辑者权限
  if (role == null && row.userId !== user.id) {
    return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  }
  if (row.userId !== user.id && !atLeast(role, "editor")) {
    return c.json({ error: { code: "FORBIDDEN", message: "仅评论作者或文档编辑者可标记解决" } }, 403);
  }
  const body = (await c.req.json().catch(() => null)) as { resolved?: unknown } | null;
  if (!body || typeof body.resolved !== "boolean") {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少 resolved 布尔值" } }, 400);
  }
  await db.update(comments).set({ resolved: body.resolved }).where(eq(comments.id, commentId));
  broadcast(docId, { t: "commentResolved", id: commentId, resolved: body.resolved });
  return c.json({ id: commentId, resolved: body.resolved });
});

/** DELETE /api/docs/:id/comments/:commentId —— 删除评论(连同全部回复;楼中楼随根走)
 *  权限:作者本人或 editor 及以上(与 resolve 一致;非协作者 404 防存在性泄露) */
commentsRoute.delete("/docs/:id/comments/:commentId", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  const commentId = intParam(c.req.param("commentId"));
  if (docId === null || commentId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [row] = await db
    .select({ userId: comments.userId })
    .from(comments)
    .where(and(eq(comments.id, commentId), eq(comments.docId, docId)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "评论不存在" } }, 404);
  const access = await accessDoc(user.id, docId, { allowLinkShare: true });
  const role = access?.role ?? null;
  if (role == null && row.userId !== user.id) {
    return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  }
  if (row.userId !== user.id && !atLeast(role, "editor")) {
    return c.json({ error: { code: "FORBIDDEN", message: "仅评论作者或文档编辑者可删除" } }, 403);
  }
  // 收集后代(回复可再嵌回复):按 parent 关系自目标向下扩散
  const all = await db
    .select({ id: comments.id, parentId: comments.parentId })
    .from(comments)
    .where(eq(comments.docId, docId));
  const ids = [commentId];
  for (;;) {
    const kids = all.filter((r) => r.parentId != null && ids.includes(r.parentId!) && !ids.includes(r.id)).map((r) => r.id);
    if (kids.length === 0) break;
    ids.push(...kids);
  }
  await db.delete(comments).where(inArray(comments.id, ids));
  broadcast(docId, { t: "commentDeleted", ids });
  return c.json({ deleted: ids.length });
});
