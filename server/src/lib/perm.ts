/**
 * 权限判定(服务端唯一真相;客户端提示仅为 UX)。
 * 四级:owner > manager > editor > reader;软删除文档视为不存在。
 */
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { docCollaborators, documents } from "../schema";

export type Role = "owner" | "manager" | "editor" | "reader";

const RANK: Record<Role, number> = { owner: 4, manager: 3, editor: 2, reader: 1 };

export async function roleOf(userId: number, docId: number): Promise<Role | null> {
  const [row] = await db
    .select({ role: docCollaborators.role })
    .from(docCollaborators)
    .where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, userId)));
  return (row?.role as Role | undefined) ?? null;
}

export function atLeast(role: string | null, min: Role): boolean {
  return role != null && RANK[role as Role] >= RANK[min];
}

/** 软删除(owner+manager);返回是否执行 */
export async function softDeleteDoc(userId: number, docId: number): Promise<boolean> {
  const role = await roleOf(userId, docId);
  if (!atLeast(role, "manager")) return false;
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc || doc.status === "deleted") return false;
  await db.update(documents).set({ status: "deleted", updatedAt: new Date() }).where(eq(documents.id, docId));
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
