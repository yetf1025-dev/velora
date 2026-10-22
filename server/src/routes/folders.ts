/**
 * 云端目录路由:树形组织(仅 owner 自己可见;不影响文档权限)。
 * - GET    /api/folders            我的目录列表(全量,前端组树)
 * - POST   /api/folders            新建 {name, parentId?}
 * - PATCH  /api/folders/:id        重命名/移动 {name?, parentId?}(防成环)
 * - DELETE /api/folders/:id        删除(仅空目录)
 * 文档移动:PATCH /api/docs/:id/folder {folderId|null}(docs.ts)
 */
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { db } from "../lib/db";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { documents, folders } from "../schema";

export const foldersRoute = new Hono<AppEnv>();

foldersRoute.use("/folders", authMiddleware);
foldersRoute.use("/folders/*", authMiddleware);

/** 校验目标父目录存在且属于当前用户;返回是否合法 */
async function ownedFolder(userId: number, folderId: number | null): Promise<boolean> {
  if (folderId === null) return true;
  const [row] = await db
    .select({ id: folders.id })
    .from(folders)
    .where(and(eq(folders.id, folderId), eq(folders.ownerId, userId)));
  return row != null;
}

foldersRoute.get("/folders", async (c) => {
  const user = c.get("user");
  const rows = await db.select().from(folders).where(eq(folders.ownerId, user.id));
  return c.json({ folders: rows });
});

foldersRoute.post("/folders", async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => null)) as
    | { name?: unknown; parentId?: unknown }
    | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: { code: "BAD_REQUEST", message: "需要目录名" } }, 400);
  const parentId =
    typeof body?.parentId === "number" && Number.isInteger(body.parentId) ? body.parentId : null;
  if (!(await ownedFolder(user.id, parentId))) {
    return c.json({ error: { code: "BAD_REQUEST", message: "父目录不存在" } }, 400);
  }
  const [row] = await db.insert(folders).values({ ownerId: user.id, name, parentId });
  return c.json({ id: row.insertId, name, parentId });
});

foldersRoute.patch("/folders/:id", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [row] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.id, id), eq(folders.ownerId, user.id)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "目录不存在" } }, 404);

  const body = (await c.req.json().catch(() => null)) as
    | { name?: unknown; parentId?: unknown }
    | null;
  const patch: { name?: string; parentId?: number | null } = {};
  if (typeof body?.name === "string" && body.name.trim() !== "") patch.name = body.name.trim();
  if (body && ("parentId" in body)) {
    const pid = body.parentId;
    const target = typeof pid === "number" && Number.isInteger(pid) ? pid : null;
    // 防成环:目标父目录不能是自己或自己的后代
    if (target === id) {
      return c.json({ error: { code: "BAD_REQUEST", message: "不能移动到自己内部" } }, 400);
    }
    if (target !== null) {
      const all = await db.select().from(folders).where(eq(folders.ownerId, user.id));
      const byParent = new Map<number | null, number[]>();
      for (const f of all) {
        const list = byParent.get(f.parentId) ?? [];
        list.push(f.id);
        byParent.set(f.parentId, list);
      }
      let cur: number | null = target;
      while (cur !== null) {
        if (cur === id) {
          return c.json({ error: { code: "BAD_REQUEST", message: "不能移动到自己的子目录" } }, 400);
        }
        cur = all.find((f) => f.id === cur)?.parentId ?? null;
      }
      if (!(await ownedFolder(user.id, target))) {
        return c.json({ error: { code: "BAD_REQUEST", message: "目标目录不存在" } }, 400);
      }
    }
    patch.parentId = target;
  }
  if (Object.keys(patch).length === 0) {
    return c.json({ error: { code: "BAD_REQUEST", message: "无可更新字段" } }, 400);
  }
  await db.update(folders).set(patch).where(eq(folders.id, id));
  return c.json({ ok: true });
});

foldersRoute.delete("/folders/:id", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const [row] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.id, id), eq(folders.ownerId, user.id)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "目录不存在" } }, 404);

  const [childFolder] = await db.select({ id: folders.id }).from(folders).where(eq(folders.parentId, id));
  if (childFolder) {
    return c.json({ error: { code: "BAD_REQUEST", message: "目录下还有子目录" } }, 400);
  }
  const [childDoc] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.folderId, id), eq(documents.status, "active")));
  if (childDoc) {
    return c.json({ error: { code: "BAD_REQUEST", message: "目录下还有文档,先移出再删除" } }, 400);
  }
  await db.delete(folders).where(eq(folders.id, id));
  return c.json({ ok: true });
});
