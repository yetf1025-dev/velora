/**
 * 知识库路由:知识库 / 成员授权 / 库内目录 / 库内文档列表 / 申请访问。
 * 权限唯一来源是 kb_members(owner > manager > editor > reader);
 * 库内文档不看 doc_collaborators,也不支持单篇分享。
 * 申请访问落库,owner/manager 在站内处理(飞书通知只是附加渠道)。
 */
import { Hono } from "hono";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "../lib/db";
import { authMiddleware, AppEnv } from "../middleware/auth";
import { atLeast, roleOfKb, visibleKb, type Role } from "../lib/perm";
import { notifyUser } from "../lib/notify";
import { documents, kbAccessRequests, kbFolders, kbMembers, knowledgeBases, users } from "../schema";

export const kbsRoute = new Hono<AppEnv>();

kbsRoute.use("/kbs", authMiddleware);
kbsRoute.use("/kbs/*", authMiddleware);

function intParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

const manageRoles: Role[] = ["manager", "editor", "reader"];

async function kbRole(userId: number, kbId: number, min: Role): Promise<boolean> {
  return atLeast(await roleOfKb(userId, kbId), min);
}

/** 文档/成员计数 + 待处理申请数 + 最近更新时间(列表页一次性取,避免 N+1) */
type KbStats = { docCount: number; memberCount: number; pending: number; lastUpdated: Date | null; members: string[] };

async function statsOf(kbIds: number[]): Promise<Map<number, KbStats>> {
  const out = new Map<number, KbStats>();
  if (kbIds.length === 0) return out;
  for (const id of kbIds) out.set(id, { docCount: 0, memberCount: 0, pending: 0, lastUpdated: null, members: [] });
  const docRows = await db
    .select({
      kbId: documents.kbId,
      c: sql<number>`count(*)`,
      last: sql<Date | null>`max(${documents.updatedAt})`,
    })
    .from(documents)
    .where(and(inArray(documents.kbId, kbIds), eq(documents.status, "active")))
    .groupBy(documents.kbId);
  for (const r of docRows) {
    if (r.kbId == null) continue;
    const cur = out.get(r.kbId);
    if (cur) {
      cur.docCount = Number(r.c);
      cur.lastUpdated = r.last ? new Date(r.last) : null;
    }
  }
  const memRows = await db
    .select({ kbId: kbMembers.kbId, displayName: users.displayName })
    .from(kbMembers)
    .innerJoin(users, eq(users.id, kbMembers.userId))
    .where(inArray(kbMembers.kbId, kbIds))
    .orderBy(kbMembers.createdAt);
  for (const r of memRows) {
    const cur = out.get(r.kbId);
    if (!cur) continue;
    cur.memberCount += 1;
    if (cur.members.length < 4) cur.members.push(r.displayName);
  }
  const reqRows = await db
    .select({ kbId: kbAccessRequests.kbId, c: sql<number>`count(*)` })
    .from(kbAccessRequests)
    .where(and(inArray(kbAccessRequests.kbId, kbIds), eq(kbAccessRequests.status, "pending"), requesterNotMember))
    .groupBy(kbAccessRequests.kbId);
  for (const r of reqRows) {
    const cur = out.get(r.kbId);
    if (cur) cur.pending = Number(r.c);
  }
  return out;
}

/** 待处理的申请 = 状态 pending,且申请人还不是成员(已被直接邀请进库的不算) */
const requesterNotMember = sql`NOT EXISTS(SELECT 1 FROM kb_members m WHERE m.kb_id = ${kbAccessRequests.kbId} AND m.user_id = ${kbAccessRequests.userId})`;

/** 我提交过、还在等处理的申请落在哪些库 */
async function pendingKbIdsOf(userId: number, kbIds: number[]): Promise<Set<number>> {
  if (kbIds.length === 0) return new Set();
  const rows = await db
    .select({ kbId: kbAccessRequests.kbId })
    .from(kbAccessRequests)
    .where(
      and(
        eq(kbAccessRequests.userId, userId),
        eq(kbAccessRequests.status, "pending"),
        inArray(kbAccessRequests.kbId, kbIds),
      ),
    );
  return new Set(rows.map((r) => r.kbId));
}

const kindExpr = sql<"doc" | "mindmap">`CASE WHEN LEFT(${documents.contentMd}, 3) = '\`\`\`'
  AND TRIM(LEADING '\`' FROM LEFT(${documents.contentMd}, 40)) LIKE 'mindmap%'
  AND LOCATE('\n\n', TRIM(TRAILING '\n' FROM ${documents.contentMd})) = 0
  THEN 'mindmap' ELSE 'doc' END`;

const starredExpr = (userId: number) =>
  sql`EXISTS(SELECT 1 FROM doc_stars ds WHERE ds.doc_id = ${documents.id} AND ds.user_id = ${userId})`.mapWith(Boolean);

/** GET /api/kbs —— 我参与的 + 可发现(角色 null) */
kbsRoute.get("/kbs", async (c) => {
  const user = c.get("user");
  const rows = await db
    .select({
      id: knowledgeBases.id,
      name: knowledgeBases.name,
      description: knowledgeBases.description,
      icon: knowledgeBases.icon,
      visibility: knowledgeBases.visibility,
      ownerId: knowledgeBases.ownerId,
      createdAt: knowledgeBases.createdAt,
      updatedAt: knowledgeBases.updatedAt,
      role: kbMembers.role,
    })
    .from(knowledgeBases)
    .leftJoin(
      kbMembers,
      and(eq(kbMembers.kbId, knowledgeBases.id), eq(kbMembers.userId, user.id)),
    )
    .where(or(eq(kbMembers.userId, user.id), eq(knowledgeBases.visibility, "discoverable")))
    .orderBy(desc(knowledgeBases.updatedAt));
  const stats = await statsOf(rows.map((r) => r.id));
  const myPending = await pendingKbIdsOf(
    user.id,
    rows.filter((r) => r.role == null).map((r) => r.id),
  );
  const kbs = rows.map((r) => {
    const st = stats.get(r.id);
    const role = (r.role as Role | null) ?? null;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      icon: r.icon,
      visibility: r.visibility,
      role,
      docCount: st?.docCount ?? 0,
      memberCount: st?.memberCount ?? 0,
      membersPreview: st?.members ?? [],
      /** 待处理的加入申请数(只有 owner/manager 看得到) */
      pendingRequests: atLeast(role, "manager") ? (st?.pending ?? 0) : 0,
      /** 我(非成员)已申请、还在等处理 */
      applied: role == null && myPending.has(r.id),
      createdAt: r.createdAt,
      updatedAt: st?.lastUpdated ?? r.updatedAt,
    };
  });
  // 我参与的在前,同组按最近活跃
  kbs.sort((a, b) => Number(b.role != null) - Number(a.role != null) || +new Date(b.updatedAt) - +new Date(a.updatedAt));
  return c.json({ kbs });
});

/** POST /api/kbs —— 建库(创建者 owner);可选一步邀请成员 */
kbsRoute.post("/kbs", async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => null)) as
    | { name?: unknown; description?: unknown; icon?: unknown; visibility?: unknown; members?: unknown }
    | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: { code: "BAD_REQUEST", message: "需要知识库名称" } }, 400);
  if (name.length > 64) return c.json({ error: { code: "BAD_REQUEST", message: "名称不超过 64 字" } }, 400);
  const description = typeof body?.description === "string" ? body.description.trim().slice(0, 512) : "";
  const icon = typeof body?.icon === "string" && body.icon.trim() ? body.icon.trim().slice(0, 8) : "📚";
  const visibility = body?.visibility === "discoverable" ? "discoverable" : "private";

  const invites: { userId: number; role: Role }[] = [];
  if (Array.isArray(body?.members)) {
    for (const m of body.members) {
      const userId = (m as { userId?: unknown })?.userId;
      const role = (m as { role?: unknown })?.role;
      if (typeof userId === "number" && manageRoles.includes(role as Role) && userId !== user.id) {
        invites.push({ userId, role: role as Role });
      }
    }
  }

  const kbId = await db.transaction(async (tx) => {
    const [kb] = await tx
      .insert(knowledgeBases)
      .values({ name, description, icon, visibility, ownerId: user.id });
    await tx.insert(kbMembers).values({ kbId: kb.insertId, userId: user.id, role: "owner" });
    for (const inv of invites) {
      const [target] = await tx.select({ id: users.id }).from(users).where(eq(users.id, inv.userId));
      if (!target) continue;
      await tx
        .insert(kbMembers)
        .values({ kbId: kb.insertId, userId: inv.userId, role: inv.role })
        .onDuplicateKeyUpdate({ set: { role: inv.role } });
    }
    return kb.insertId;
  });

  for (const inv of invites) {
    void (async () => {
      const [u] = await db.select().from(users).where(eq(users.id, inv.userId));
      if (u) await notifyUser(u.feishuOpenId, `【Velora】${user.displayName} 邀请你加入知识库「${name}」`, `/#/kb/${kbId}`);
    })().catch(() => {});
  }
  return c.json({ id: kbId });
});

/** GET /api/kbs/:id —— 详情(可发现但未加入也可读简介) */
kbsRoute.get("/kbs/:id", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const v = await visibleKb(user.id, kbId);
  if (!v) return c.json({ error: { code: "NOT_FOUND", message: "知识库不存在或无权限" } }, 404);
  const st = (await statsOf([kbId])).get(kbId);
  const [owner] = await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, v.kb.ownerId));
  return c.json({
    id: v.kb.id,
    name: v.kb.name,
    description: v.kb.description,
    icon: v.kb.icon,
    visibility: v.kb.visibility,
    ownerId: v.kb.ownerId,
    ownerName: owner?.displayName ?? "",
    role: v.role,
    canManage: atLeast(v.role, "manager"),
    docCount: st?.docCount ?? 0,
    memberCount: st?.memberCount ?? 0,
    membersPreview: st?.members ?? [],
    pendingRequests: atLeast(v.role, "manager") ? (st?.pending ?? 0) : 0,
    applied: v.role == null && (await pendingKbIdsOf(user.id, [kbId])).has(kbId),
    createdAt: v.kb.createdAt,
    updatedAt: st?.lastUpdated ?? v.kb.updatedAt,
  });
});

/** PATCH /api/kbs/:id —— 基本信息(manager+) */
kbsRoute.patch("/kbs/:id", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await kbRole(user.id, kbId, "manager"))) {
    return c.json({ error: { code: "FORBIDDEN", message: "需要知识库管理员权限" } }, 403);
  }
  const body = (await c.req.json().catch(() => null)) as
    | { name?: unknown; description?: unknown; icon?: unknown; visibility?: unknown }
    | null;
  const patch: { name?: string; description?: string; icon?: string; visibility?: "private" | "discoverable"; updatedAt: Date } = {
    updatedAt: new Date(),
  };
  if (typeof body?.name === "string") {
    const name = body.name.trim();
    if (!name || name.length > 64) return c.json({ error: { code: "BAD_REQUEST", message: "名称需为 1–64 字" } }, 400);
    patch.name = name;
  }
  if (typeof body?.description === "string") patch.description = body.description.trim().slice(0, 512);
  if (typeof body?.icon === "string" && body.icon.trim()) patch.icon = body.icon.trim().slice(0, 8);
  if (body?.visibility === "private" || body?.visibility === "discoverable") patch.visibility = body.visibility;
  await db.update(knowledgeBases).set(patch).where(eq(knowledgeBases.id, kbId));
  return c.json({ ok: true });
});

/** DELETE /api/kbs/:id —— 仅 owner;库内文档软删除后释放外键,再删库 */
kbsRoute.delete("/kbs/:id", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOfKb(user.id, kbId);
  if (role !== "owner") {
    return c.json({ error: { code: "FORBIDDEN", message: "仅知识库所有者可删除" } }, 403);
  }
  await db.transaction(async (tx) => {
    await tx
      .update(documents)
      .set({ status: "deleted", kbId: null, kbFolderId: null, updatedAt: new Date() })
      .where(eq(documents.kbId, kbId));
    await tx.delete(knowledgeBases).where(eq(knowledgeBases.id, kbId));
  });
  return c.json({ ok: true });
});

/* ---------------- 目录 ---------------- */

kbsRoute.get("/kbs/:id/folders", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await roleOfKb(user.id, kbId))) {
    return c.json({ error: { code: "NOT_FOUND", message: "知识库不存在或无权限" } }, 404);
  }
  const rows = await db
    .select({ id: kbFolders.id, name: kbFolders.name, parentId: kbFolders.parentId })
    .from(kbFolders)
    .where(eq(kbFolders.kbId, kbId));
  return c.json({ folders: rows });
});

kbsRoute.post("/kbs/:id/folders", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await kbRole(user.id, kbId, "editor"))) {
    return c.json({ error: { code: "FORBIDDEN", message: "无编辑权限" } }, 403);
  }
  const body = (await c.req.json().catch(() => null)) as { name?: unknown; parentId?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) return c.json({ error: { code: "BAD_REQUEST", message: "需要目录名" } }, 400);
  if (name.length > 191) return c.json({ error: { code: "BAD_REQUEST", message: "目录名过长" } }, 400);
  const parentId =
    typeof body?.parentId === "number" && Number.isInteger(body.parentId) ? body.parentId : null;
  if (parentId !== null) {
    const [parent] = await db
      .select({ id: kbFolders.id })
      .from(kbFolders)
      .where(and(eq(kbFolders.id, parentId), eq(kbFolders.kbId, kbId)));
    if (!parent) return c.json({ error: { code: "BAD_REQUEST", message: "父目录不存在" } }, 400);
  }
  const [row] = await db.insert(kbFolders).values({ kbId, name, parentId, createdBy: user.id });
  return c.json({ id: row.insertId, name, parentId });
});

kbsRoute.patch("/kbs/:id/folders/:folderId", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  const folderId = intParam(c.req.param("folderId"));
  if (kbId === null || folderId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await kbRole(user.id, kbId, "editor"))) {
    return c.json({ error: { code: "FORBIDDEN", message: "无编辑权限" } }, 403);
  }
  const [row] = await db
    .select()
    .from(kbFolders)
    .where(and(eq(kbFolders.id, folderId), eq(kbFolders.kbId, kbId)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "目录不存在" } }, 404);

  const body = (await c.req.json().catch(() => null)) as { name?: unknown; parentId?: unknown } | null;
  const patch: { name?: string; parentId?: number | null } = {};
  if (typeof body?.name === "string" && body.name.trim()) patch.name = body.name.trim().slice(0, 191);
  if (body && "parentId" in body) {
    const pid = body.parentId;
    const target = typeof pid === "number" && Number.isInteger(pid) ? pid : null;
    if (target === folderId) {
      return c.json({ error: { code: "BAD_REQUEST", message: "不能移动到自己内部" } }, 400);
    }
    if (target !== null) {
      const all = await db.select().from(kbFolders).where(eq(kbFolders.kbId, kbId));
      if (!all.some((f) => f.id === target)) {
        return c.json({ error: { code: "BAD_REQUEST", message: "目标目录不存在" } }, 400);
      }
      let cur: number | null = target;
      while (cur !== null) {
        if (cur === folderId) {
          return c.json({ error: { code: "BAD_REQUEST", message: "不能移动到自己的子目录" } }, 400);
        }
        cur = all.find((f) => f.id === cur)?.parentId ?? null;
      }
    }
    patch.parentId = target;
  }
  if (Object.keys(patch).length === 0) {
    return c.json({ error: { code: "BAD_REQUEST", message: "无可更新字段" } }, 400);
  }
  await db.update(kbFolders).set(patch).where(eq(kbFolders.id, folderId));
  return c.json({ ok: true });
});

kbsRoute.delete("/kbs/:id/folders/:folderId", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  const folderId = intParam(c.req.param("folderId"));
  if (kbId === null || folderId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await kbRole(user.id, kbId, "manager"))) {
    return c.json({ error: { code: "FORBIDDEN", message: "需要管理员权限" } }, 403);
  }
  const [row] = await db
    .select()
    .from(kbFolders)
    .where(and(eq(kbFolders.id, folderId), eq(kbFolders.kbId, kbId)));
  if (!row) return c.json({ error: { code: "NOT_FOUND", message: "目录不存在" } }, 404);
  const [child] = await db
    .select({ id: kbFolders.id })
    .from(kbFolders)
    .where(and(eq(kbFolders.kbId, kbId), eq(kbFolders.parentId, folderId)));
  if (child) return c.json({ error: { code: "BAD_REQUEST", message: "目录下还有子目录" } }, 400);
  const [doc] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.kbFolderId, folderId), eq(documents.status, "active")));
  if (doc) return c.json({ error: { code: "BAD_REQUEST", message: "目录下还有文档" } }, 400);
  await db.delete(kbFolders).where(eq(kbFolders.id, folderId));
  return c.json({ ok: true });
});

/* ---------------- 库内文档 ---------------- */

kbsRoute.get("/kbs/:id/docs", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOfKb(user.id, kbId);
  if (!role) return c.json({ error: { code: "NOT_FOUND", message: "知识库不存在或无权限" } }, 404);
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      version: documents.version,
      updatedAt: documents.updatedAt,
      kbFolderId: documents.kbFolderId,
      starred: starredExpr(user.id),
      kind: kindExpr,
    })
    .from(documents)
    .where(and(eq(documents.kbId, kbId), eq(documents.status, "active")))
    .orderBy(desc(documents.updatedAt), desc(documents.id));
  return c.json({ docs: rows.map((r) => ({ ...r, role, folderId: null })) });
});

/* ---------------- 成员 ---------------- */

kbsRoute.get("/kbs/:id/members", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  if (!(await roleOfKb(user.id, kbId))) {
    return c.json({ error: { code: "NOT_FOUND", message: "知识库不存在或无权限" } }, 404);
  }
  const rows = await db
    .select({
      userId: kbMembers.userId,
      role: kbMembers.role,
      displayName: users.displayName,
      username: users.username,
      email: users.email,
      avatarUrl: users.avatarUrl,
    })
    .from(kbMembers)
    .innerJoin(users, eq(users.id, kbMembers.userId))
    .where(eq(kbMembers.kbId, kbId))
    .orderBy(kbMembers.createdAt);
  return c.json({ members: rows });
});

/** 角色层级:manager 只能管 editor/reader;owner 才能动 manager;owner 行不可改/移除 */
function canManageTarget(actor: Role, target: Role): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  if (actor === "manager") return target === "editor" || target === "reader";
  return false;
}

kbsRoute.post("/kbs/:id/members", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const actor = await roleOfKb(user.id, kbId);
  if (!atLeast(actor, "manager")) {
    return c.json({ error: { code: "FORBIDDEN", message: "需要管理员权限" } }, 403);
  }
  const body = (await c.req.json().catch(() => null)) as { userId?: unknown; role?: unknown } | null;
  const targetUser = body?.userId;
  const targetRole = body?.role;
  if (typeof targetUser !== "number" || !Number.isInteger(targetUser) || !manageRoles.includes(targetRole as Role)) {
    return c.json({ error: { code: "BAD_REQUEST", message: "需要 userId 与合法角色(manager/editor/reader)" } }, 400);
  }
  if (targetUser === user.id) return c.json({ error: { code: "BAD_REQUEST", message: "不能邀请自己" } }, 400);
  const [target] = await db.select().from(users).where(eq(users.id, targetUser));
  if (!target) return c.json({ error: { code: "NOT_FOUND", message: "用户不存在" } }, 404);
  const [existing] = await db
    .select()
    .from(kbMembers)
    .where(and(eq(kbMembers.kbId, kbId), eq(kbMembers.userId, targetUser)));
  if (existing) {
    if (!canManageTarget(actor as Role, existing.role as Role)) {
      return c.json({ error: { code: "FORBIDDEN", message: "无权变更该成员角色" } }, 403);
    }
    await db
      .update(kbMembers)
      .set({ role: targetRole as Role })
      .where(eq(kbMembers.id, existing.id));
  } else {
    if (targetRole === "manager" && actor !== "owner") {
      return c.json({ error: { code: "FORBIDDEN", message: "仅所有者可授予可管理" } }, 403);
    }
    await db.insert(kbMembers).values({ kbId, userId: targetUser, role: targetRole as Role });
  }
  // 直接邀请进库 = 这个人此前的申请算通过,不再出现在待处理里
  await db
    .update(kbAccessRequests)
    .set({ status: "approved", handledBy: user.id, handledAt: new Date(), updatedAt: new Date() })
    .where(and(eq(kbAccessRequests.kbId, kbId), eq(kbAccessRequests.userId, targetUser), eq(kbAccessRequests.status, "pending")));
  const [kb] = await db.select({ name: knowledgeBases.name }).from(knowledgeBases).where(eq(knowledgeBases.id, kbId));
  void notifyUser(target.feishuOpenId, `【Velora】${user.displayName} 邀请你加入知识库「${kb?.name ?? ""}」`, `/#/kb/${kbId}`).catch(() => {});
  return c.json({ userId: targetUser, role: targetRole });
});

kbsRoute.patch("/kbs/:id/members/:userId", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  const targetUser = intParam(c.req.param("userId"));
  if (kbId === null || targetUser === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const actor = await roleOfKb(user.id, kbId);
  if (!atLeast(actor, "manager")) {
    return c.json({ error: { code: "FORBIDDEN", message: "需要管理员权限" } }, 403);
  }
  const body = (await c.req.json().catch(() => null)) as { role?: unknown } | null;
  const targetRole = body?.role;
  if (!manageRoles.includes(targetRole as Role)) {
    return c.json({ error: { code: "BAD_REQUEST", message: "角色仅 manager/editor/reader" } }, 400);
  }
  const [existing] = await db
    .select()
    .from(kbMembers)
    .where(and(eq(kbMembers.kbId, kbId), eq(kbMembers.userId, targetUser)));
  if (!existing) return c.json({ error: { code: "NOT_FOUND", message: "成员不存在" } }, 404);
  if (!canManageTarget(actor as Role, existing.role as Role)) {
    return c.json({ error: { code: "FORBIDDEN", message: "无权变更该成员角色" } }, 403);
  }
  if (targetRole === "manager" && actor !== "owner") {
    return c.json({ error: { code: "FORBIDDEN", message: "仅所有者可授予可管理" } }, 403);
  }
  await db.update(kbMembers).set({ role: targetRole as Role }).where(eq(kbMembers.id, existing.id));
  return c.json({ userId: targetUser, role: targetRole });
});

kbsRoute.delete("/kbs/:id/members/:userId", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  const targetUser = intParam(c.req.param("userId"));
  if (kbId === null || targetUser === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const actor = await roleOfKb(user.id, kbId);
  if (!atLeast(actor, "manager")) {
    return c.json({ error: { code: "FORBIDDEN", message: "需要管理员权限" } }, 403);
  }
  const [existing] = await db
    .select()
    .from(kbMembers)
    .where(and(eq(kbMembers.kbId, kbId), eq(kbMembers.userId, targetUser)));
  if (!existing) return c.json({ error: { code: "NOT_FOUND", message: "成员不存在" } }, 404);
  if (!canManageTarget(actor as Role, existing.role as Role)) {
    return c.json({ error: { code: "FORBIDDEN", message: "无权移除该成员" } }, 403);
  }
  await db.delete(kbMembers).where(eq(kbMembers.id, existing.id));
  return c.json({ ok: true });
});

/* ---------------- 申请访问(站内可见、可处理;飞书通知只是附加渠道) ---------------- */

function pendingInKb(kbId: number) {
  return and(eq(kbAccessRequests.kbId, kbId), eq(kbAccessRequests.status, "pending"), requesterNotMember);
}

/** 记一次申请;返回是否为"新申请"(需要通知管理员)。
 *  同一 (库, 人) 只有一行:还在等处理时重复点击什么都不动;被拒后重新申请 → 回到 pending 并刷新时间 */
async function recordAccessRequest(kbId: number, userId: number): Promise<boolean> {
  const [existing] = await db
    .select()
    .from(kbAccessRequests)
    .where(and(eq(kbAccessRequests.kbId, kbId), eq(kbAccessRequests.userId, userId)));
  const now = new Date();
  if (existing?.status === "pending") return false;
  if (existing) {
    await db
      .update(kbAccessRequests)
      .set({ status: "pending", createdAt: now, updatedAt: now, handledBy: null, handledAt: null })
      .where(eq(kbAccessRequests.id, existing.id));
    return true;
  }
  try {
    await db.insert(kbAccessRequests).values({ kbId, userId });
  } catch (e) {
    // 双击等并发首申请撞唯一键:另一条请求已经记下,按"不是新申请"处理
    if ((e as { code?: string })?.code === "ER_DUP_ENTRY") return false;
    throw e;
  }
  return true;
}

/** 处理申请的权限:非成员当库不存在,成员但低于 manager 拒绝;通过时带上处理人的角色 */
async function kbManagerOrDeny(userId: number, kbId: number): Promise<{ role: Role } | { denied: Response }> {
  const role = await roleOfKb(userId, kbId);
  if (!role) {
    return { denied: Response.json({ error: { code: "NOT_FOUND", message: "知识库不存在或无权限" } }, { status: 404 }) };
  }
  if (!atLeast(role, "manager")) {
    return { denied: Response.json({ error: { code: "FORBIDDEN", message: "需要管理员权限" } }, { status: 403 }) };
  }
  return { role };
}

/** POST /api/kbs/:id/access-request —— 可发现库的申请访问。
 *  申请落库,owner/manager 在站内处理;delivered 只表示是否送出了飞书通知,不影响申请本身 */
kbsRoute.post("/kbs/:id/access-request", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const role = await roleOfKb(user.id, kbId);
  if (role) return c.json({ ok: true, already: true, applied: false, delivered: false, ownerName: "" });
  const [kb] = await db.select().from(knowledgeBases).where(eq(knowledgeBases.id, kbId));
  if (!kb || kb.visibility !== "discoverable") {
    return c.json({ error: { code: "NOT_FOUND", message: "知识库不存在或无权限" } }, 404);
  }
  const fresh = await recordAccessRequest(kbId, user.id);
  const [owner] = await db
    .select({ displayName: users.displayName, feishuOpenId: users.feishuOpenId })
    .from(users)
    .where(eq(users.id, kb.ownerId));
  // 重复点击不重复打扰管理员;送不送得出都不影响申请本身
  const delivered = fresh && owner?.feishuOpenId != null;
  if (delivered) {
    await notifyUser(
      owner.feishuOpenId,
      `【Velora】${user.displayName} 申请加入知识库「${kb.name}」,请到知识库的成员面板处理`,
      `/#/kb/${kbId}`,
    );
  }
  return c.json({ ok: true, applied: true, delivered, ownerName: owner?.displayName ?? "" });
});

/** GET /api/kbs/:id/access-requests —— 待处理的申请(owner/manager) */
kbsRoute.get("/kbs/:id/access-requests", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  if (kbId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const gate = await kbManagerOrDeny(user.id, kbId);
  if ("denied" in gate) return gate.denied;
  const rows = await db
    .select({
      id: kbAccessRequests.id,
      userId: kbAccessRequests.userId,
      displayName: users.displayName,
      username: users.username,
      email: users.email,
      avatarUrl: users.avatarUrl,
      createdAt: kbAccessRequests.createdAt,
    })
    .from(kbAccessRequests)
    .innerJoin(users, eq(users.id, kbAccessRequests.userId))
    .where(pendingInKb(kbId))
    .orderBy(kbAccessRequests.createdAt);
  return c.json({ requests: rows });
});

/** 把一条申请改成目标状态。只有 pending 才改得到:两名管理员同时点,只有一个人成功。
 *  返回 null = 不是这个库的申请;"gone" = 已被处理;否则返回申请人 */
async function settleRequest(
  kbId: number,
  requestId: number,
  status: "approved" | "rejected",
  handlerId: number,
  /** 同意时授予的角色(已是成员则不动角色) */
  grantRole?: Role,
): Promise<{ userId: number } | "gone" | null> {
  const now = new Date();
  return db.transaction(async (tx) => {
    // 锁住这一行再判断状态:并发处理时,后到的事务等前者提交后才读到这里
    const [req] = await tx
      .select({ userId: kbAccessRequests.userId, status: kbAccessRequests.status })
      .from(kbAccessRequests)
      .where(and(eq(kbAccessRequests.id, requestId), eq(kbAccessRequests.kbId, kbId)))
      .for("update");
    if (!req) return null;
    if (req.status !== "pending") return "gone";
    await tx
      .update(kbAccessRequests)
      .set({ status, handledBy: handlerId, handledAt: now, updatedAt: now })
      .where(eq(kbAccessRequests.id, requestId));
    if (grantRole) {
      const [member] = await tx
        .select({ id: kbMembers.id })
        .from(kbMembers)
        .where(and(eq(kbMembers.kbId, kbId), eq(kbMembers.userId, req.userId)));
      if (!member) await tx.insert(kbMembers).values({ kbId, userId: req.userId, role: grantRole });
    }
    return { userId: req.userId };
  });
}

/** POST /api/kbs/:id/access-requests/:requestId/approve {role?} —— 同意:加为成员(默认 reader) */
kbsRoute.post("/kbs/:id/access-requests/:requestId/approve", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  const requestId = intParam(c.req.param("requestId"));
  if (kbId === null || requestId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const gate = await kbManagerOrDeny(user.id, kbId);
  if ("denied" in gate) return gate.denied;
  const body = (await c.req.json().catch(() => null)) as { role?: unknown } | null;
  const role = body?.role ?? "reader";
  if (!manageRoles.includes(role as Role)) {
    return c.json({ error: { code: "BAD_REQUEST", message: "角色仅 manager/editor/reader" } }, 400);
  }
  if (role === "manager" && gate.role !== "owner") {
    return c.json({ error: { code: "FORBIDDEN", message: "仅所有者可授予可管理" } }, 403);
  }
  const result = await settleRequest(kbId, requestId, "approved", user.id, role as Role);
  if (result === null) return c.json({ error: { code: "NOT_FOUND", message: "申请不存在" } }, 404);
  if (result === "gone") return c.json({ error: { code: "CONFLICT", message: "这条申请已被处理" } }, 409);
  void (async () => {
    const [applicant] = await db.select({ feishuOpenId: users.feishuOpenId }).from(users).where(eq(users.id, result.userId));
    const [kb] = await db.select({ name: knowledgeBases.name }).from(knowledgeBases).where(eq(knowledgeBases.id, kbId));
    if (applicant) {
      await notifyUser(applicant.feishuOpenId, `【Velora】${user.displayName} 已同意你加入知识库「${kb?.name ?? ""}」`, `/#/kb/${kbId}`);
    }
  })().catch(() => {});
  return c.json({ ok: true, userId: result.userId, role });
});

/** POST /api/kbs/:id/access-requests/:requestId/reject —— 拒绝(不通知申请人;对方可以重新申请) */
kbsRoute.post("/kbs/:id/access-requests/:requestId/reject", async (c) => {
  const user = c.get("user");
  const kbId = intParam(c.req.param("id"));
  const requestId = intParam(c.req.param("requestId"));
  if (kbId === null || requestId === null) return c.json({ error: { code: "NOT_FOUND" } }, 404);
  const gate = await kbManagerOrDeny(user.id, kbId);
  if ("denied" in gate) return gate.denied;
  const result = await settleRequest(kbId, requestId, "rejected", user.id);
  if (result === null) return c.json({ error: { code: "NOT_FOUND", message: "申请不存在" } }, 404);
  if (result === "gone") return c.json({ error: { code: "CONFLICT", message: "这条申请已被处理" } }, 409);
  return c.json({ ok: true, userId: result.userId });
});
