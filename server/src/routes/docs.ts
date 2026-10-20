/**
 * 文档核心路由:上云创建/读取/列表/提交/导出/权限/软删除。
 * 权限四级:owner > manager > editor > reader;软删除(status='deleted')对所有查询不可见。
 */
import { Hono } from "hono";
import { ZipArchive } from "archiver";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db, withDeadlockRetry } from "../lib/db";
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
import { atLeast, roleOf, softDeleteDoc } from "../lib/perm";
import { broadcast } from "../lib/wsHub";
import { notifyInvite, notifyUser } from "../lib/notify";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { docAssets, docCollaborators, documents, users } from "../schema";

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
docsRoute.use("/docs/*", authMiddleware);

/** POST /api/docs —— 上云创建。
 *  JSON:{title?, contentMd};或 multipart(assets 一步上云):
 *  fields: contentMd / title?,files 的 part 名 = 文档中的原相对路径引用。
 *  原子性:先建文档,资产全部落盘并改写正文;任一失败回滚并清理已写文件,云端不出现半篇。 */
docsRoute.post("/docs", async (c) => {
  const user = c.get("user");
  const contentType = c.req.header("content-type") ?? "";
  let contentMd: unknown;
  let titleField: unknown;
  const uploaded: { srcPath: string; bytes: Uint8Array; mime: string }[] = [];

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.parseBody({ all: true });
    contentMd = form["contentMd"];
    titleField = form["title"];
    if (typeof contentMd !== "string") {
      return c.json({ error: { code: "BAD_REQUEST", message: "缺少 contentMd" } }, 400);
    }
    for (const [name, value] of Object.entries(form)) {
      if (name === "contentMd" || name === "title") continue;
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
      | { title?: unknown; contentMd?: unknown }
      | null;
    if (!body || typeof body.contentMd !== "string") {
      return c.json({ error: { code: "BAD_REQUEST", message: "缺少 contentMd" } }, 400);
    }
    contentMd = body.contentMd;
    titleField = body.title;
  }

  const validated = validateAndNormalize(contentMd as string);
  if (validated === null) {
    return c.json({ error: { code: "INVALID_MARKDOWN", message: "Markdown 无法解析" } }, 422);
  }
  const title =
    typeof titleField === "string" && titleField.trim() !== ""
      ? titleField.trim()
      : (validated.titleCandidate ?? "未命名文档");

  // 收集正文引用到的本地资产(只处理引用到的;多余上传忽略)
  const used = uploaded.filter((f) => isLocalRef(f.srcPath) && validated.normalized.includes(f.srcPath));

  const saved: SavedAsset[] = [];
  let docId = 0;
  try {
    docId = await withDeadlockRetry(async (tx) => {
      const [doc] = await tx
        .insert(documents)
        .values({ title, ownerId: user.id, contentMd: validated.normalized });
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
      await tx.insert(docCollaborators).values({ docId: doc.insertId, userId: user.id, role: "owner" });
      return doc.insertId;
    });
  } catch (e) {
    // 回滚磁盘文件,保证云端不出现半篇
    if (saved.length > 0) await removeAssetFiles(saved);
    throw e;
  }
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

/** GET /api/docs/:id —— 文档全文(reader 及以上;linkShare=read 兜底只读) */
docsRoute.get("/docs/:id", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const { doc, role } = access;
  const [owner] = await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, doc.ownerId));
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
  });
});

/** PUT /api/docs/:id/content —— 乐观锁提交;版本冲突 409 带云端当前内容 */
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

  const nextVersion = await withDeadlockRetry(async (tx) => {
    // 事务内重读并锁行,防并发提交丢更新
    const [locked] = await tx
      .select({ version: documents.version })
      .from(documents)
      .where(eq(documents.id, docId))
      .for("update");
    if (locked.version !== body.baseVersion) {
      return null;
    }
    await tx
      .update(documents)
      .set({ contentMd: validated.normalized, version: locked.version + 1, updatedAt: new Date() })
      .where(eq(documents.id, docId));
    return locked.version + 1;
  });

  if (nextVersion === null) {
    const [current] = await db
      .select({ version: documents.version, contentMd: documents.contentMd })
      .from(documents)
      .where(eq(documents.id, docId));
    return c.json(
      {
        error: { code: "VERSION_CONFLICT", message: "云端已有他人更新" },
        current: { version: current.version, contentMd: current.contentMd },
      },
      409,
    );
  }
  // AD-02:提交成功 → 房间整篇广播(各端 ≤3s 刷新;提交者其他端靠 blockId 恢复选区)
  broadcast(docId, {
    t: "docUpdated",
    version: nextVersion,
    contentMd: validated.normalized,
    by: { userId: user.id, displayName: user.displayName },
  });
  // 锚点失效重匹配(fire-and-forget,失败仅影响 mismatch 展示)
  void revalidateAnchors(docId, validated.normalized)
    .then((changed) => {
      if (changed) broadcast(docId, { t: "commentsInvalidated" });
    })
    .catch(() => {});
  return c.json({ version: nextVersion });
});

/** DELETE /api/docs/:id —— 软删除(manager 及以上) */
docsRoute.delete("/docs/:id", async (c) => {
  const user = c.get("user");
  const ok = await softDeleteDoc(user.id, Number(c.req.param("id")));
  if (!ok) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  return c.json({ ok: true });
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

/** GET /api/docs/:id/export —— 无损导出:md(srcPath 还原)+ 资产 zip(reader 及以上) */
docsRoute.get("/docs/:id/export", async (c) => {
  const user = c.get("user");
  const docId = intParam(c.req.param("id"));
  if (docId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const access = await accessDoc(user.id, docId);
  if (!access) return c.json({ error: { code: "NOT_FOUND", message: "文档不存在或无权限" } }, 404);
  const { doc } = access;

  const assets = await db.select().from(docAssets).where(eq(docAssets.docId, docId));
  if (assets.length === 0) {
    return c.body(doc.contentMd, 200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="doc.md"`,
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
    "Content-Disposition": `attachment; filename="${encodeURIComponent(doc.title)}.zip"`,
  });
});

