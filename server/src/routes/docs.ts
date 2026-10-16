/**
 * 文档核心路由:上云创建/读取/列表/提交/导出/权限/软删除。
 * 权限四级:owner > manager > editor > reader;软删除(status='deleted')对所有查询不可见。
 */
import { Hono } from "hono";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "../lib/db";
import { validateAndNormalize } from "../lib/docValidate";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { docCollaborators, documents } from "../schema";

export const docsRoute = new Hono<AppEnv>();

// 注意:子 app 的 use('*') 挂载后会覆盖整个 /api/*(含 auth 路由),必须按路径绑定
docsRoute.use("/docs", authMiddleware);
docsRoute.use("/docs/*", authMiddleware);

/** POST /api/docs —— 上云创建(contentMd 服务端校验归一;标题缺省取首个 heading) */
docsRoute.post("/docs", async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => null)) as
    | { title?: unknown; contentMd?: unknown }
    | null;
  if (!body || typeof body.contentMd !== "string") {
    return c.json({ error: { code: "BAD_REQUEST", message: "缺少 contentMd" } }, 400);
  }
  const validated = validateAndNormalize(body.contentMd);
  if (validated === null) {
    return c.json({ error: { code: "INVALID_MARKDOWN", message: "Markdown 无法解析" } }, 422);
  }
  const title =
    typeof body.title === "string" && body.title.trim() !== ""
      ? body.title.trim()
      : (validated.titleCandidate ?? "未命名文档");

  const docId = await db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(documents)
      .values({ title, ownerId: user.id, contentMd: validated.normalized });
    await tx.insert(docCollaborators).values({ docId: doc.insertId, userId: user.id, role: "owner" });
    return doc.insertId;
  });
  return c.json({ id: docId, version: 1, title });
});

/** GET /api/docs —— 我创建的文档列表 */
docsRoute.get("/docs", async (c) => {
  const user = c.get("user");
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      version: documents.version,
      status: documents.status,
      updatedAt: documents.updatedAt,
      role: docCollaborators.role,
    })
    .from(documents)
    .innerJoin(docCollaborators, eq(docCollaborators.docId, documents.id))
    .where(
      and(
        eq(docCollaborators.userId, user.id),
        inArray(docCollaborators.role, ["owner", "manager"]),
        ne(documents.status, "deleted"),
      ),
    )
    .orderBy(desc(documents.updatedAt));
  return c.json({ docs: rows });
});

/** GET /api/docs/shared —— 分享给我的(非 owner/manager 角色) */
docsRoute.get("/docs/shared", async (c) => {
  const user = c.get("user");
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      version: documents.version,
      updatedAt: documents.updatedAt,
      role: docCollaborators.role,
    })
    .from(documents)
    .innerJoin(docCollaborators, eq(docCollaborators.docId, documents.id))
    .where(
      and(
        eq(docCollaborators.userId, user.id),
        inArray(docCollaborators.role, ["editor", "reader"]),
        ne(documents.status, "deleted"),
      ),
    )
    .orderBy(desc(documents.updatedAt));
  return c.json({ docs: rows });
});
