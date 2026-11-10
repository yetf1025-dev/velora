/**
 * Task 10:文档读取权限门禁 + Task 11:乐观锁提交。
 * 权限矩阵:owner/editor 可读写;reader 可读不可写;无关用户 404;linkShare=read 兜底只读;deleted 404。
 * 提交:版本一致 +1;过期 409 带云端当前内容;reader 提交 403;非法 md 422。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, docRevisions, documents, users } from "../src/schema";

const P = {
  owner: { username: "__rw_owner", email: "__rw_owner@test", displayName: "O" },
  reader: { username: "__rw_reader", email: "__rw_reader@test", displayName: "R" },
  outsider: { username: "__rw_outsider", email: "__rw_outsider@test", displayName: "X" },
};
const ids: Record<string, number> = {};
const cookies: Record<string, string> = {};
let docId = 0;

async function setupUsers(): Promise<void> {
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
    const [u] = await db.insert(users).values(P[key]);
    ids[key] = u.insertId;
    cookies[key] = `velora_session=${await createSessionToken(u.insertId)}`;
  }
}

async function cleanupDocs(): Promise<void> {
  // 按用户名 join 清理(覆盖上一轮失败残留);先协作者后文档
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__rw_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__rw_%'`);
}

beforeEach(async () => {
  await cleanupDocs();
  await setupUsers();
  const [d] = await db
    .insert(documents)
    .values({ title: "RW 文档", ownerId: ids.owner, contentMd: "# v1\n\n初版。" });
  docId = d.insertId;
  // v1 快照(与生产 POST /docs 一致:合并基线)
  await db.insert(docRevisions).values({ docId, version: 1, contentMd: "# v1\n\n初版。", userId: ids.owner });
  await db.insert(docCollaborators).values({ docId, userId: ids.owner, role: "owner" });
  await db.insert(docCollaborators).values({ docId, userId: ids.reader, role: "reader" });
});

afterAll(async () => {
  await cleanupDocs();
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
  }
  await pool.end();
});

describe("GET /api/docs/:id 读取门禁", () => {
  it("① owner 可读,带 role=owner 与 canEdit", async () => {
    const res = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.owner } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { role: string; canEdit: boolean; contentMd: string };
    expect(body.role).toBe("owner");
    expect(body.canEdit).toBe(true);
    expect(body.contentMd).toContain("初版");
  });

  it("② reader 可读 canEdit=false;无关用户 404", async () => {
    const res = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.reader } });
    const body = (await res.json()) as { role: string; canEdit: boolean };
    expect(body.role).toBe("reader");
    expect(body.canEdit).toBe(false);
    const res2 = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.outsider } });
    expect(res2.status).toBe(404);
  });

  it("③ linkShare=read 时无关用户可读(只读);deleted 404", async () => {
    await db.update(documents).set({ linkShare: "read" }).where(eq(documents.id, docId));
    const res = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.outsider } });
    const body = (await res.json()) as { role: string; canEdit: boolean };
    expect(res.status).toBe(200);
    expect(body.canEdit).toBe(false);

    await db.update(documents).set({ status: "deleted" }).where(eq(documents.id, docId));
    const res2 = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.owner } });
    expect(res2.status).toBe(404);
  });
});

describe("PUT /api/docs/:id/content 乐观锁提交", () => {
  it("① 版本一致 → 200 version+1;过期基线 → 三方合并 200(同块冲突保云端);无快照基线 → 409 BASE_TOO_OLD", async () => {
    const ok = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# v2\n\n更新。" }),
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { version: number }).version).toBe(2);

    // 基线落后但快照在窗口内:不再 409,服务端三方合并;
    // 两边都改了首块且不同 → 保留云端,冲突明细带 ours 全文
    const stale = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# 过期提交" }),
    });
    expect(stale.status).toBe(200);
    const merged = (await stale.json()) as {
      version: number;
      merged: boolean;
      contentMd: string;
      conflicts: { ours: string | null; theirs: string | null }[];
    };
    expect(merged.merged).toBe(true);
    expect(merged.version).toBe(3);
    expect(merged.contentMd).toContain("v2");
    expect(merged.contentMd).not.toContain("过期提交");
    expect(merged.conflicts).toHaveLength(1);
    expect(merged.conflicts[0].ours).toContain("过期提交");

    // 基线连快照都没有(超出保留窗口)→ 409 BASE_TOO_OLD 兜底
    const tooOld = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ baseVersion: 0, contentMd: "# x" }),
    });
    expect(tooOld.status).toBe(409);
    const body = (await tooOld.json()) as { error: { code: string }; current: { version: number } };
    expect(body.error.code).toBe("BASE_TOO_OLD");
    expect(body.current.version).toBe(3);
  });

  it("② reader 提交 → 403", async () => {
    const res = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.reader },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# r" }),
    });
    expect(res.status).toBe(403);
  });

  it("③ 内容与云端一致(没改/改回原样)→ 幂等返回,不涨版本不产生快照", async () => {
    // 原样提交(head=1)
    const r1 = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# v1\n\n初版。" }),
    });
    expect(r1.status).toBe(200);
    const b1 = (await r1.json()) as { version: number };
    expect(b1.version).toBe(1); // 未 +1
    // 快照表无新行
    const revs = await db
      .select({ version: docRevisions.version })
      .from(docRevisions)
      .where(eq(docRevisions.docId, docId));
    expect(revs.map((r) => r.version)).toEqual([1]);

    // 合并路径即使结果恰与云端一致也保持版本推进(冲突明细语义,见用例①)
    await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# v2\n\n改过。" }),
    });
    const [head] = await db
      .select({ version: documents.version, contentMd: documents.contentMd })
      .from(documents)
      .where(eq(documents.id, docId));
    const r3 = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ baseVersion: 1, contentMd: head.contentMd }),
    });
    expect(r3.status).toBe(200);
    const b3 = (await r3.json()) as { version: number; merged: boolean };
    expect(b3.merged).toBe(true);
    expect(b3.version).toBe(head.version + 1);
  });
});
