/**
 * 文档核心路由:上云创建/读取/列表/提交/导出/权限/软删除。
 * 权限四级:owner > manager > editor > reader;软删除(status='deleted')对所有查询不可见。
 */
import { Hono } from "hono";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "../lib/db";
import {
  isLocalRef,
  readAssetFile,
  removeAssetFiles,
  rewriteAssetRefs,
  saveAssetFile,
  type SavedAsset,
} from "../lib/assets";
import { validateAndNormalize } from "../lib/docValidate";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { docAssets, docCollaborators, documents } from "../schema";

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
    docId = await db.transaction(async (tx) => {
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
  const docId = Number(c.req.param("id"));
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
