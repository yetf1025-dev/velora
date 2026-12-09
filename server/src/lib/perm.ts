/**
 * 权限判定(服务端唯一真相;客户端提示仅为 UX)。
 * 两套归属、同一套四级角色:
 * - 个人文档:documents.folderId + doc_collaborators(owner > manager > editor > reader)
 * - 知识库文档:documents.kbId != null,权限由 kb_members 决定,doc_collaborators 不生效
 */
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { docCollaborators, documents, kbMembers, knowledgeBases } from "../schema";

export type Role = "owner" | "manager" | "editor" | "reader";

const RANK: Record<Role, number> = { owner: 4, manager: 3, editor: 2, reader: 1 };

export function atLeast(role: string | null, min: Role): boolean {
  return role != null && RANK[role as Role] >= RANK[min];
}

/** 文档级协作者角色(个人文档) */
export async function roleOf(userId: number, docId: number): Promise<Role | null> {
  const [row] = await db
    .select({ role: docCollaborators.role })
    .from(docCollaborators)
    .where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, userId)));
  return (row?.role as Role | undefined) ?? null;
}

/** 知识库成员角色 */
export async function roleOfKb(userId: number, kbId: number): Promise<Role | null> {
  if (!Number.isInteger(kbId) || kbId <= 0) return null;
  const [row] = await db
    .select({ role: kbMembers.role })
    .from(kbMembers)
    .where(and(eq(kbMembers.kbId, kbId), eq(kbMembers.userId, userId)));
  return (row?.role as Role | undefined) ?? null;
}

/** 按文档归属取角色:知识库文档走库成员,个人文档走单篇协作者 */
export async function roleOfDoc(
  userId: number,
  doc: { id: number; kbId: number | null },
): Promise<Role | null> {
  if (doc.kbId != null) return roleOfKb(userId, doc.kbId);
  return roleOf(userId, doc.id);
}

export type DocAccess = {
  doc: typeof documents.$inferSelect;
  role: Role;
  /** true = 通过个人文档的链接分享获得只读(知识库文档不支持链接分享) */
  viaLinkShare: boolean;
};

/**
 * 文档访问判定(全站唯一入口)。
 * - status 只认 active(软删除/归档一律视为不存在)
 * - 知识库文档:成员角色;库外人不看 linkShare
 * - 个人文档:协作者角色;allowLinkShare 时 linkShare=read 给 reader 兜底
 */
export async function accessDoc(
  userId: number,
  docId: number,
  opts: { allowLinkShare?: boolean } = {},
): Promise<DocAccess | null> {
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc || doc.status !== "active") return null;
  const role = await roleOfDoc(userId, doc);
  if (role) return { doc, role, viaLinkShare: false };
  if (opts.allowLinkShare !== false && doc.kbId == null && doc.linkShare === "read") {
    return { doc, role: "reader", viaLinkShare: true };
  }
  return null;
}

/** 软删除(owner+manager);返回是否执行 */
export async function softDeleteDoc(userId: number, docId: number): Promise<boolean> {
  const access = await accessDoc(userId, docId);
  if (!access || !atLeast(access.role, "manager")) return false;
  await db
    .update(documents)
    .set({ status: "deleted", updatedAt: new Date() })
    .where(eq(documents.id, docId));
  return true;
}

/** 文档的全部协作者 userId(列表变更广播用) */
export async function collaboratorsOfDoc(docId: number): Promise<number[]> {
  const rows = await db
    .select({ userId: docCollaborators.userId })
    .from(docCollaborators)
    .where(eq(docCollaborators.docId, docId));
  return rows.map((r) => r.userId);
}

/** 文档变更需要通知的人:知识库文档 → 全体库成员;个人文档 → 单篇协作者 */
export async function recipientsOfDoc(docId: number): Promise<number[]> {
  const [doc] = await db
    .select({ kbId: documents.kbId })
    .from(documents)
    .where(eq(documents.id, docId));
  if (!doc) return [];
  if (doc.kbId != null) {
    const rows = await db
      .select({ userId: kbMembers.userId })
      .from(kbMembers)
      .where(eq(kbMembers.kbId, doc.kbId));
    return rows.map((r) => r.userId);
  }
  return collaboratorsOfDoc(docId);
}

/** 知识库是否存在且可见(成员或可发现);返回 kb 行 */
export async function visibleKb(userId: number, kbId: number): Promise<{
  kb: typeof knowledgeBases.$inferSelect;
  role: Role | null;
} | null> {
  const [kb] = await db
    .select()
    .from(knowledgeBases)
    .where(eq(knowledgeBases.id, kbId));
  if (!kb) return null;
  const role = await roleOfKb(userId, kbId);
  if (role) return { kb, role };
  if (kb.visibility === "discoverable") return { kb, role: null };
  return null;
}
