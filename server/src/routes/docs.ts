/**
 * 文档核心路由:上云创建/读取/列表/提交/导出/权限/软删除。
 * 权限四级:owner > manager > editor > reader;软删除(status='deleted')对所有查询不可见。
 */
import { Hono } from "hono";
import { ZipArchive } from "archiver";
import { and, desc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { db, withDeadlockRetry } from "../lib/db";
import { mergeThreeWay, type MergeConflict } from "../lib/merge";
import {
  isLocalRef,
  readAssetFile,
  removeAssetFiles,
  rewriteAssetRefs,
  saveAssetFile,
  type SavedAsset,
} from "../lib/assets";
import { validateAndNormalize } from "../lib/docValidate";
import { revalidateAnchors } from "../lib/anchor";
import { atLeast, collaboratorsOfDoc, roleOf, softDeleteDoc } from "../lib/perm";
import { broadcast, notifyDocsChanged } from "../lib/wsHub";
import { notifyInvite, notifyUser } from "../lib/notify";
import type { MiddlewareHandler } from "hono";
import { authMiddleware, optionalAuth, AppEnv } from "../middleware/auth";

/** 链接分享(拿到链接可阅读)的匿名只读端点:GET /api/docs/:id 无凭证也放行,
 *  由 accessDoc 按 linkShare=read 判定可见;其余端点一律强制登录 */
const docsAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method === "GET" && /^\/docs\/\d+$/.test(c.req.path.replace("/api", ""))) {
    return optionalAuth(c, next);
  }
  return authMiddleware(c, next);
};
import { docAssets, docCollaborators, docRevisions, docStars, documents, folders, users } from "../schema";

/** :id 参数解析:非整数(NaN/小数/空串)返回 null,路由据此 404,绝不进 SQL */
function intParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

/** 文档 + 访问者角色;deleted 视为不存在;linkShare=read 时无协作者角色也给 reader 兜底 */
async function accessDoc(userId: number, docId: number): Promise<{
  doc: typeof documents.$inferSelect;
  role: string;
} | null> {
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc || doc.status === "deleted") return null;
  const role = await roleOf(userId, docId);
  if (role) return { doc, role };
  if (doc.linkShare === "read") return { doc, role: "reader" };
  return null;
}

const WRITE_ROLES = new Set(["owner", "manager", "editor"]);

export const docsRoute = new Hono<AppEnv>();

// 注意:子 app 的 use('*') 挂载后会覆盖整个 /api/*(含 auth 路由),必须按路径绑定
docsRoute.use("/docs", authMiddleware);
docsRoute.use("/docs/*", docsAuth);

/** POST /api/docs —— 上云创建。
 *  JSON:{title?, contentMd};或 multipart(assets 一步上云):
 *  fields: contentMd / title?,files 的 part 名 = 文档中的原相对路径引用。
 *  原子性:先建文档,资产全部落盘并改写正文;任一失败回滚并清理已写文件,云端不出现半篇。 */
docsRoute.post("/docs", async (c) => {
  const user = c.get("user");
  const contentType = c.req.header("content-type") ?? "";
  let contentMd: unknown;
  let titleField: unknown;
  let folderField: unknown;
  const uploaded: { srcPath: string; bytes: Uint8Array; mime: string }[] = [];

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.parseBody({ all: true });
    contentMd = form["contentMd"];
    titleField = form["title"];
    folderField = form["folderId"];
    if (typeof contentMd !== "string") {
      return c.json({ error: { code: "BAD_REQUEST", message: "缺少 contentMd" } }, 400);
    }
    for (const [name, value] of Object.entries(form)) {
      if (name === "contentMd" || name === "title" || name === "folderId") continue;
      if (value instanceof File) {
        uploaded.push({
          srcPath: name,
          bytes: new Uint8Array(await value.arrayBuffer()),
          mime: value.type || "application/octet-stream",
        });
      }
    }
  } else {
    const body = (await c.req.json().catch(() => null)) as
      | { title?: unknown; contentMd?: unknown; folderId?: unknown }
      | null;
    if (!body || typeof body.contentMd !== "string") {
      return c.json({ error: { code: "BAD_REQUEST", message: "缺少 contentMd" } }, 400);
    }
    contentMd = body.contentMd;
    titleField = body.title;
    folderField = body.folderId;
  }

  const validated = validateAndNormalize(contentMd as string);
  if (validated === null) {
    return c.json({ error: { code: "INVALID_MARKDOWN", message: "Markdown 无法解析" } }, 422);
  }
  const title =
    typeof titleField === "string" && titleField.trim() !== ""
      ? titleField.trim()
      : (validated.titleCandidate ?? "未命名文档");
  const folderRaw = typeof folderField === "string" ? Number(folderField) : folderField;
  let folderId: number | null =
    typeof folderRaw === "number" && Number.isInteger(folderRaw) ? folderRaw : null;
  if (folderId !== null) {
    const [folder] = await db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.id, folderId), eq(folders.ownerId, user.id)));
    if (!folder) folderId = null; // 目录不存在/非本人 → 落根目录
  }

  // 收集正文引用到的本地资产(只处理引用到的;多余上传忽略)
  const used = uploaded.filter((f) => isLocalRef(f.srcPath) && validated.normalized.includes(f.srcPath));

  const saved: SavedAsset[] = [];
  let docId = 0;
  try {
    docId = await withDeadlockRetry(async (tx) => {
      const [doc] = await tx
        .insert(documents)
        .values({ title, ownerId: user.id, contentMd: validated.normalized, folderId });
      for (const f of used) {
        const asset = await saveAssetFile(f.srcPath, f.bytes, f.mime);
        saved.push(asset);
        await tx.insert(docAssets).values({
          docId: doc.insertId,
          assetId: asset.assetId,
          filename: asset.filename,
          srcPath: asset.srcPath,
          mime: asset.mime,
          sizeInt: f.bytes.byteLength,
        });
      }
      if (saved.length > 0) {
        const rewritten = rewriteAssetRefs(
          validated.normalized,
          saved.map((a) => ({ srcPath: a.srcPath, url: a.url })),
        );
        await tx.update(documents).set({ contentMd: rewritten }).where(eq(documents.id, doc.insertId));
      }
      // v1 快照:后续三方合并的初始基线(base=1 必须可解析)
      await tx.insert(docRevisions).values({
        docId: doc.insertId,
        version: 1,
        contentMd: saved.length > 0
          ? rewriteAssetRefs(
              validated.normalized,
              saved.map((a) => ({ srcPath: a.srcPath, url: a.url })),
            )
          : validated.normalized,
        userId: user.id,
      });
      await tx.insert(docCollaborators).values({ docId: doc.insertId, userId: user.id, role: "owner" });
      return doc.insertId;
    });
  } catch (e) {
    // 回滚磁盘文件,保证云端不出现半篇
    if (saved.length > 0) await removeAssetFiles(saved);
    throw e;
  }
  // 文档列表变化通知:同一用户的其它标签页/MCP 上传后立即刷新侧栏
  notifyDocsChanged([user.id], { kind: "created", docId: docId!, title, by: user.displayName });
  return c.json({ id: docId, version: 1, title });
});

/** POST /api/docs/:id/assets —— 向已有文档追加资产(multipart,part 名 = 引用路径) */
docsRoute.post("/docs/:id/assets", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc || doc.status === "deleted") return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [collab] = await db
    .select()
    .from(docCollaborators)
    .where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, user.id)));
  if (!collab || collab.role === "reader") {
    return c.json({ error: { code: "FORBIDDEN", message: "无编辑权限" } }, 403);
  }

  const form = await c.req.parseBody({ all: true });
  const results: { srcPath: string; assetId: string; url: string }[] = [];
  for (const [name, value] of Object.entries(form)) {
    if (!(value instanceof File)) continue;
    const asset = await saveAssetFile(name, new Uint8Array(await value.arrayBuffer()), value.type);
    results.push({ srcPath: asset.srcPath, assetId: asset.assetId, url: asset.url });
    await db.insert(docAssets).values({
      docId,
      assetId: asset.assetId,
      filename: asset.filename,
      srcPath: asset.srcPath,
      mime: asset.mime,
      sizeInt: asset.bytes.byteLength,
    });
  }
  return c.json({ assets: results });
});

/** GET /assets/:assetId/:filename —— 资产直链(assetId 随机不可猜测) */
docsRoute.get("/assets/:assetId/:filename", async (c) => {
  const data = await readAssetFile(c.req.param("assetId"), c.req.param("filename"));
  if (data === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [meta] = await db
    .select({ mime: docAssets.mime })
    .from(docAssets)
    .where(eq(docAssets.assetId, c.req.param("assetId")));
  return c.body(data as unknown as ArrayBuffer, 200, {
    "Content-Type": meta?.mime ?? "application/octet-stream",
    "Cache-Control": "private, max-age=86400",
  });
});

/** 当前用户是否星标了某文档(EXISTS 子查询;MySQL 返回 1/0,须 mapWith(Boolean)) */
const starredExpr = (userId: number) =>
  sql`EXISTS(SELECT 1 FROM doc_stars ds WHERE ds.doc_id = ${documents.id} AND ds.user_id = ${userId})`.mapWith(Boolean);

/** 独立导图文档 = 全文仅一个 ```mindmap 围栏(JSON 正文无空行,出现空行即有其它块) */
const kindExpr = sql<"doc" | "mindmap">`CASE WHEN LEFT(${documents.contentMd}, 3) = '\`\`\`'
  AND TRIM(LEADING '\`' FROM LEFT(${documents.contentMd}, 40)) LIKE 'mindmap%'
  AND LOCATE('\n\n', TRIM(TRAILING '\n' FROM ${documents.contentMd})) = 0
  THEN 'mindmap' ELSE 'doc' END`;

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
      folderId: documents.folderId,
      role: docCollaborators.role,
      starred: starredExpr(user.id),
      kind: kindExpr,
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
      folderId: documents.folderId,
      role: docCollaborators.role,
      starred: starredExpr(user.id),
      kind: kindExpr,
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

/** PUT /api/docs/:id/star —— 收藏(reader 及以上;个人视角,幂等) */
docsRoute.put("/docs/:id/star", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!role) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  await db.insert(docStars).values({ userId: user.id, docId }).onDuplicateKeyUpdate({
    set: { docId },
  });
  return c.json({ starred: true });
});

/** DELETE /api/docs/:id/star —— 取消收藏(幂等) */
docsRoute.delete("/docs/:id/star", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!role) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  await db.delete(docStars).where(and(eq(docStars.userId, user.id), eq(docStars.docId, docId)));
  return c.json({ starred: false });
});

/** GET /api/docs/:id —— 文档全文(reader 及以上;linkShare=read 兜底只读) */
docsRoute.get("/docs/:id", async (c) => {
  // 匿名链接读者无 user;uid=0 时 accessDoc 只认 linkShare=read
  const uid = c.get("user")?.id ?? 0;
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(uid, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const { doc, role } = access;
  const [owner] = await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, doc.ownerId));
  const [star] = await db
    .select({ id: docStars.id })
    .from(docStars)
    .where(and(eq(docStars.userId, uid), eq(docStars.docId, docId)));
  return c.json({
    id: doc.id,
    title: doc.title,
    contentMd: doc.contentMd,
    version: doc.version,
    status: doc.status,
    linkShare: doc.linkShare,
    updatedAt: doc.updatedAt,
    role,
    canEdit: WRITE_ROLES.has(role),
    ownerName: owner?.displayName ?? "",
    starred: star != null,
    folderId: doc.folderId,
  });
});

/** PUT /api/docs/:id/content —— 版本化提交(快路径)+ 三方合并(慢路径)。
 *  baseVersion == head → 直接落库;
 *  baseVersion <  head → 取 revision[baseVersion] 作 base 做 diff3 块级合并,
 *                       不相交修改自动归并,同块冲突保 theirs 并返回冲突明细;
 *  baseVersion 超出快照窗口(默认 100 版)→ 409 BASE_TOO_OLD(整篇二选一兜底)。
 *  每次成功落库都存 doc_revisions 快照,任何一版内容可找回。 */
const REVISION_KEEP = 100;

/** 冲突明细截断(防超大 payload;全文在 revisions 里) */
function capConflicts(conflicts: MergeConflict[]): MergeConflict[] {
  const cap = (s: string | null): string | null => (s && s.length > 2000 ? `${s.slice(0, 2000)}…` : s);
  return conflicts.map((cf) => ({ base: cap(cf.base), ours: cap(cf.ours), theirs: cap(cf.theirs) }));
}

docsRoute.put("/docs/:id/content", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const body = (await c.req.json().catch(() => null)) as
    | { baseVersion?: unknown; contentMd?: unknown }
    | null;
  if (!body || typeof body.baseVersion !== "number" || typeof body.contentMd !== "string") {
    return c.json({ error: { code: "BAD_REQUEST", message: "需要 baseVersion 与 contentMd" } }, 400);
  }
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  if (!WRITE_ROLES.has(access.role)) {
    return c.json({ error: { code: "FORBIDDEN", message: "无编辑权限" } }, 403);
  }
  const validated = validateAndNormalize(body.contentMd);
  if (validated === null) {
    return c.json({ error: { code: "INVALID_MARKDOWN", message: "Markdown 无法解析" } }, 422);
  }
  // 闭包内保持类型收窄
  const baseVersion = body.baseVersion;

  type Outcome = { version: number; contentMd: string; merged: boolean; conflicts: MergeConflict[] };

  const outcome = await withDeadlockRetry(async (tx): Promise<Outcome | null> => {
    // 事务内重读并锁行,防并发提交丢更新
    const [locked] = await tx
      .select({ version: documents.version, contentMd: documents.contentMd })
      .from(documents)
      .where(eq(documents.id, docId))
      .for("update");

    let finalMd: string;
    let conflicts: MergeConflict[] = [];
    let merged = false;
    if (locked.version === baseVersion) {
      finalMd = validated.normalized;
    } else if (baseVersion < locked.version) {
      const [baseRev] = await tx
        .select({ contentMd: docRevisions.contentMd })
        .from(docRevisions)
        .where(and(eq(docRevisions.docId, docId), eq(docRevisions.version, baseVersion)));
      if (!baseRev) return null; // 基线超出快照窗口 → 409 兜底
      const r = mergeThreeWay(baseRev.contentMd, validated.normalized, locked.contentMd);
      finalMd = r.merged;
      conflicts = r.conflicts;
      merged = true;
    } else {
      return null; // baseVersion 超前于 head(异常):409 兜底
    }

    // 快路径下内容与云端一致(没改/改回原样):幂等返回当前版本,不写库、不涨版本、
    // 不广播——「只是点进去没动」不再产生新版本。比对用原始串:云端存的就是客户端
    // 上次序列化的串,同源相等即未改;规范化串(normalized)作第二判据兜底无害差异。
    // 合并路径(merged)除外:冲突明细与版本推进是客户端「找回自己版本」的依据。
    if (!merged && (body.contentMd === locked.contentMd || finalMd === locked.contentMd)) {
      return { version: locked.version, contentMd: locked.contentMd, merged, conflicts: [] };
    }

    const next = locked.version + 1;
    await tx
      .update(documents)
      .set({ contentMd: finalMd, version: next, updatedAt: new Date() })
      .where(eq(documents.id, docId));
    await tx.insert(docRevisions).values({
      docId,
      version: next,
      contentMd: finalMd,
      userId: user.id,
    });
    await tx
      .delete(docRevisions)
      .where(and(eq(docRevisions.docId, docId), lte(docRevisions.version, next - REVISION_KEEP)));
    return { version: next, contentMd: finalMd, merged, conflicts };
  });

  if (outcome === null) {
    const [current] = await db
      .select({ version: documents.version, contentMd: documents.contentMd })
      .from(documents)
      .where(eq(documents.id, docId));
    const tooOld = baseVersion < current.version;
    return c.json(
      {
        error: {
          code: tooOld ? "BASE_TOO_OLD" : "VERSION_CONFLICT",
          message: tooOld ? "基线版本过老,无法自动合并" : "云端已有他人更新",
        },
        current: { version: current.version, contentMd: current.contentMd },
      },
      409,
    );
  }
  // AD-02:提交成功 → 房间整篇广播(各端 ≤3s 刷新;提交者其他端靠 blockId 恢复选区)
  broadcast(docId, {
    t: "docUpdated",
    version: outcome.version,
    contentMd: outcome.contentMd,
    by: { userId: user.id, displayName: user.displayName },
  });
  // 锚点失效重匹配(fire-and-forget,失败仅影响 mismatch 展示)
  void revalidateAnchors(docId, outcome.contentMd)
    .then((changed) => {
      if (changed) broadcast(docId, { t: "commentsInvalidated" });
    })
    .catch(() => {});
  return c.json({
    version: outcome.version,
    merged: outcome.merged,
    ...(outcome.merged
      ? { contentMd: outcome.contentMd, conflicts: capConflicts(outcome.conflicts) }
      : {}),
  });
});

/** PATCH /api/docs/:id/folder {folderId|null} —— 移动文档到目录(manager 及以上;
 *  仅云端组织路径,不影响本地文件与同步) */
docsRoute.patch("/docs/:id/folder", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!atLeast(role, "manager")) {
    return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  }
  const body = (await c.req.json().catch(() => null)) as { folderId?: unknown } | null;
  const raw = body?.folderId;
  let folderId: number | null = typeof raw === "number" && Number.isInteger(raw) ? raw : null;
  if (folderId !== null) {
    const [folder] = await db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.id, folderId), eq(folders.ownerId, user.id)));
    if (!folder) return c.json({ error: { code: "BAD_REQUEST", message: "目录不存在" } }, 400);
  }
  await db.update(documents).set({ folderId }).where(eq(documents.id, docId));
  const affectedMove = await collaboratorsOfDoc(docId).catch(() => [user.id]);
  notifyDocsChanged(affectedMove, { kind: "moved", docId, by: user.displayName });
  return c.json({ folderId });
});

/** GET /api/docs/:id/assets —— 资产清单(reader 及以上;桌面「打开云端文档」
 *  下载资产到本地相对路径并还原引用用) */
docsRoute.get("/docs/:id/assets", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const rows = await db
    .select({
      assetId: docAssets.assetId,
      filename: docAssets.filename,
      srcPath: docAssets.srcPath,
      mime: docAssets.mime,
    })
    .from(docAssets)
    .where(eq(docAssets.docId, docId));
  return c.json({ assets: rows });
});

/** GET /api/docs/:id/revisions —— 版本快照列表(不含正文;用于历史面板/调试) */
docsRoute.get("/docs/:id/revisions", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const rows = await db
    .select({
      version: docRevisions.version,
      userId: docRevisions.userId,
      displayName: users.displayName,
      createdAt: docRevisions.createdAt,
    })
    .from(docRevisions)
    .innerJoin(users, eq(users.id, docRevisions.userId))
    .where(eq(docRevisions.docId, docId))
    .orderBy(desc(docRevisions.version));
  return c.json({ revisions: rows });
});

/** GET /api/docs/:id/revisions/:version —— 单版本正文(历史面板预览) */
docsRoute.get("/docs/:id/revisions/:version", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  const version = intParam(c.req.param("version"));
  if (docId === null || version === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const [row] = await db
    .select({
      version: docRevisions.version,
      contentMd: docRevisions.contentMd,
      displayName: users.displayName,
      createdAt: docRevisions.createdAt,
    })
    .from(docRevisions)
    .innerJoin(users, eq(users.id, docRevisions.userId))
    .where(and(eq(docRevisions.docId, docId), eq(docRevisions.version, version)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "版本不存在或已超出保留窗口" } }, 404);
  return c.json(row);
});

/** POST /api/docs/:id/rollback { version } —— 回滚到历史版本。
 *  回滚 = 以该版内容创建新版本:历史链不断,回滚本身可再回滚;广播 docUpdated。 */
docsRoute.post("/docs/:id/rollback", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  if (!WRITE_ROLES.has(access.role)) {
    return c.json({ error: { code: "FORBIDDEN", message: "无编辑权限" } }, 403);
  }
  const body = (await c.req.json().catch(() => null)) as { version?: unknown } | null;
  if (!body || typeof body.version !== "number" || !Number.isInteger(body.version)) {
    return c.json({ error: { code: "BAD_REQUEST", message: "需要 version" } }, 400);
  }
  const targetVersion = body.version;

  const result = await withDeadlockRetry(async (tx): Promise<{ version: number; contentMd: string } | null> => {
    const [locked] = await tx
      .select({ version: documents.version })
      .from(documents)
      .where(eq(documents.id, docId))
      .for("update");
    if (targetVersion === locked.version) return null; // 已是当前版本,无需回滚
    const [rev] = await tx
      .select({ contentMd: docRevisions.contentMd })
      .from(docRevisions)
      .where(and(eq(docRevisions.docId, docId), eq(docRevisions.version, targetVersion)));
    if (!rev) return null; // 超出保留窗口
    const next = locked.version + 1;
    await tx
      .update(documents)
      .set({ contentMd: rev.contentMd, version: next, updatedAt: new Date() })
      .where(eq(documents.id, docId));
    await tx.insert(docRevisions).values({
      docId,
      version: next,
      contentMd: rev.contentMd,
      userId: user.id,
    });
    await tx
      .delete(docRevisions)
      .where(and(eq(docRevisions.docId, docId), lte(docRevisions.version, next - REVISION_KEEP)));
    return { version: next, contentMd: rev.contentMd };
  });

  if (result === null) {
    return c.json({ error: { code: "BAD_REQUEST", message: "版本无效(不存在/已是当前版本/超出保留窗口)" } }, 400);
  }
  broadcast(docId, {
    t: "docUpdated",
    version: result.version,
    contentMd: result.contentMd,
    by: { userId: user.id, displayName: user.displayName },
  });
  void revalidateAnchors(docId, result.contentMd)
    .then((changed) => {
      if (changed) broadcast(docId, { t: "commentsInvalidated" });
    })
    .catch(() => {});
  return c.json({ version: result.version, contentMd: result.contentMd, rolledBackTo: targetVersion });
});

/** DELETE /api/docs/:id —— 软删除(manager 及以上) */
docsRoute.delete("/docs/:id", async (c) => {
  const user = c.get("user");
  const docId = Number(c.req.param("id"));
  const affected = await collaboratorsOfDoc(docId).catch(() => [user.id]);
  const ok = await softDeleteDoc(user.id, docId);
  if (!ok) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  notifyDocsChanged(affected, { kind: "deleted", docId, by: user.displayName });
  return c.json({ ok: true });
});

/** PATCH /api/docs/:id/title —— 重命名(editor 及以上) */
docsRoute.patch("/docs/:id/title", async (c) => {
  const user = c.get("user");
  const docId = Number(c.req.param("id"));
  const role = await roleOf(user.id, docId);
  if (!atLeast(role, "editor")) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const body = (await c.req.json().catch(() => null)) as { title?: string } | null;
  const title = body?.title?.trim();
  if (!title || title.length > 200) {
    return c.json({ error: { code: "BAD_REQUEST", message: "标题不能为空且不超过 200 字" } }, 400);
  }
  await db.update(documents).set({ title, updatedAt: new Date() }).where(eq(documents.id, docId));
  broadcast(docId, { t: "docRenamed", title, by: { userId: user.id, displayName: user.displayName } });
  const affected = await collaboratorsOfDoc(docId).catch(() => [user.id]);
  notifyDocsChanged(affected, { kind: "renamed", docId, title, by: user.displayName });
  return c.json({ title });
});

/** PATCH /api/docs/:id/share —— 链接分享开关(manager 及以上) */
docsRoute.patch("/docs/:id/share", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!atLeast(role, "manager")) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const body = (await c.req.json().catch(() => null)) as { linkShare?: string } | null;
  if (body?.linkShare !== "none" && body?.linkShare !== "read") {
    return c.json({ error: { code: "BAD_REQUEST", message: "linkShare 仅 none|read" } }, 400);
  }
  await db.update(documents).set({ linkShare: body.linkShare, updatedAt: new Date() }).where(eq(documents.id, docId));
  return c.json({ linkShare: body.linkShare });
});

/** POST /api/docs/:id/collaborators —— 邀请/更新协作者(manager 及以上;owner 角色仅 owner 可设) */
docsRoute.post("/docs/:id/collaborators", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!atLeast(role, "manager")) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const body = (await c.req.json().catch(() => null)) as { userId?: number; role?: string } | null;
  const targetRole = body?.role;
  const targetUser = body?.userId;
  if (typeof targetUser !== "number" || !["owner", "manager", "editor", "reader"].includes(targetRole ?? "")) {
    return c.json({ error: { code: "BAD_REQUEST", message: "需要 userId 与合法 role" } }, 400);
  }
  if (targetRole === "owner" && role !== "owner") {
    return c.json({ error: { code: "FORBIDDEN", message: "仅 owner 可授予 owner" } }, 403);
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetUser));
  if (!target) return c.json({ error: { code: "NOT_FOUND", message: "用户不存在" } }, 404);
  const [existing] = await db
    .select()
    .from(docCollaborators)
    .where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, targetUser)));
  if (existing) {
    // 不允许通过更新把自己降级/移除 owner 唯一性:若目标是现任 owner,仅 owner 可改
    if (existing.role === "owner" && role !== "owner") {
      return c.json({ error: { code: "FORBIDDEN", message: "仅 owner 可变更 owner" } }, 403);
    }
    await db
      .update(docCollaborators)
      .set({ role: targetRole as "owner" | "manager" | "editor" | "reader" })
      .where(eq(docCollaborators.id, existing.id));
  } else {
    await db.insert(docCollaborators).values({
      docId,
      userId: targetUser,
      role: targetRole as "owner" | "manager" | "editor" | "reader",
    });
  }
  // 飞书机器人通知(T30;未绑定/失败静默)
  const [docRow] = await db.select({ title: documents.title }).from(documents).where(eq(documents.id, docId));
  notifyInvite(docId, docRow?.title ?? "", targetUser);
  return c.json({ userId: targetUser, role: targetRole });
});

/** GET /api/docs/:id/collaborators —— 协作者列表(reader 及以上可看) */
docsRoute.get("/docs/:id/collaborators", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc || doc.status === "deleted") return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!role && doc.linkShare !== "read") return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const rows = await db
    .select({
      userId: docCollaborators.userId,
      role: docCollaborators.role,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
    })
    .from(docCollaborators)
    .innerJoin(users, eq(users.id, docCollaborators.userId))
    .where(eq(docCollaborators.docId, docId));
  return c.json({ collaborators: rows });
});

/** DELETE /api/docs/:id/collaborators/:userId —— 移除协作者(manager 及以上;owner 仅 owner 可移) */
docsRoute.delete("/docs/:id/collaborators/:userId", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  const targetUser = intParam(c.req.param("userId"));
  if (docId === null || targetUser === null) {
    return c.json({ error: { code: "NOT_FOUND" } }, 404);
  }
  const role = await roleOf(user.id, docId);
  if (!atLeast(role, "manager")) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const [existing] = await db
    .select()
    .from(docCollaborators)
    .where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, targetUser)));
  if (!existing) return c.json({ error: { code: "NOT_FOUND", message: "协作者不存在" } }, 404);
  if (existing.role === "owner" && role !== "owner") {
    return c.json({ error: { code: "FORBIDDEN", message: "仅 owner 可移除 owner" } }, 403);
  }
  await db.delete(docCollaborators).where(eq(docCollaborators.id, existing.id));
  return c.json({ ok: true });
});

/** POST /api/docs/:id/access-request —— 申请编辑权限(Web 只读用户触发)。
 *  飞书私聊通知 owner(未绑定则返回 delivered:false 供前端提示线下联系);
 *  内存限频:同一用户同一文档 1 小时最多 1 次。 */
const accessRequestAt = new Map<string, number>();

docsRoute.post("/docs/:id/access-request", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc || doc.status === "deleted") return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOf(user.id, docId);
  if (!role && doc.linkShare !== "read") {
    return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  }

  const key = `${user.id}:${docId}`;
  if (Date.now() - (accessRequestAt.get(key) ?? 0) < 3600_000) {
    return c.json({ ok: true, throttled: true, delivered: true, ownerName: "" });
  }
  accessRequestAt.set(key, Date.now());

  const [owner] = await db.select().from(users).where(eq(users.id, doc.ownerId));
  await notifyUser(
    owner?.feishuOpenId ?? null,
    `【Velora】${user.displayName} 申请编辑「${doc.title}」的权限,请到协作者面板为其开通`,
    `/#/doc/${docId}/read`,
  );
  return c.json({ ok: true, delivered: owner?.feishuOpenId != null, ownerName: owner?.displayName ?? "" });
});

/** Content-Disposition:ASCII fallback + RFC 5987 filename*(中文文件名) */
function disposition(base: string, ext: string): string {
  const ascii = base.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "") || "doc";
  return `attachment; filename="${ascii}${ext}"; filename*=UTF-8''${encodeURIComponent(base)}${ext}`;
}

/** GET /api/docs/:id/export —— 无损导出:md(srcPath 还原)+ 资产 zip(reader 及以上)。
 *  ?filename= 自定义主文件名(弹窗确认;非法字符清洗,缺省用文档标题) */
docsRoute.get("/docs/:id/export", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const { doc } = access;
  const base =
    (c.req.query("filename") ?? "")
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "")
      .trim()
      .slice(0, 120) ||
    doc.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim().slice(0, 120) ||
    "doc";

  const assets = await db.select().from(docAssets).where(eq(docAssets.docId, docId));
  if (assets.length === 0) {
    return c.body(doc.contentMd, 200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": disposition(base, ".md"),
    });
  }

  // 云端引用 → 原相对路径还原
  let md = doc.contentMd;
  for (const a of assets) {
    const cloudUrl = `/api/assets/${a.assetId}/${a.filename}`;
    md = md.split(cloudUrl).join(a.srcPath ?? cloudUrl);
  }

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.append(md, { name: "doc.md" });
  for (const a of assets) {
    // assets/ 下按原相对路径目录结构展开(避免同名文件撞名)
    const rel = (a.srcPath ?? `assets/${a.filename}`).replace(/^\.?\//, "");
    const data = await readAssetFile(a.assetId, a.filename);
    if (data !== null) archive.append(Buffer.from(data), { name: `assets/${rel}` });
  }
  await archive.finalize();
  // Response body 直接用 archiver 流
  return c.body(archive as unknown as ReadableStream, 200, {
    "Content-Type": "application/zip",
    "Content-Disposition": disposition(base, ".zip"),
  });
});

