/**
 * Task 13:协作者/权限/分享/软删除。Task 14:用户搜索。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, documents, users } from "../src/schema";

const P = {
  owner: { username: "__perm_owner", email: "__perm_owner@test", displayName: "张Owner" },
  manager: { username: "__perm_manager", email: "__perm_manager@test", displayName: "李Manager" },
  editor: { username: "__perm_editor", email: "__perm_editor@test", displayName: "王Editor" },
  reader: { username: "__perm_reader", email: "__perm_reader@test", displayName: "赵Reader" },
  outsider: { username: "__perm_out", email: "__perm_out@test", displayName: "外人" },
};
const ids: Record<string, number> = {};
const cookies: Record<string, string> = {};
let docId = 0;

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__perm_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__perm_%'`);
}

beforeEach(async () => {
  await cleanup();
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
    const [u] = await db.insert(users).values(P[key]);
    ids[key] = u.insertId;
    cookies[key] = `velora_session=${await createSessionToken(u.insertId)}`;
  }
  const [d] = await db
    .insert(documents)
    .values({ title: "权限文档", ownerId: ids.owner, contentMd: "# x" });
  docId = d.insertId;
  await db.insert(docCollaborators).values({ docId, userId: ids.owner, role: "owner" });
});

afterAll(async () => {
  await cleanup();
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
  }
  await pool.end();
});

async function invite(cookie: string, userId: number, role: string): Promise<Response> {
  return app.request(`/api/docs/${docId}/collaborators`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ userId, role }),
  });
}

describe("协作者权限", () => {
  it("① owner 邀请 manager/editor/reader;manager 也可邀请;reader 不行", async () => {
    expect((await invite(cookies.owner, ids.manager, "manager")).status).toBe(200);
    expect((await invite(cookies.manager, ids.editor, "editor")).status).toBe(200);
    const readerInvited = await invite(cookies.reader, ids.outsider, "reader");
    expect(readerInvited.status).toBe(404);
  });

  it("② manager 不可授予/移除 owner;仅 owner 可", async () => {
    await invite(cookies.owner, ids.manager, "manager");
    const grant = await invite(cookies.manager, ids.editor, "owner");
    expect(grant.status).toBe(403);
    const grantByOwner = await invite(cookies.owner, ids.editor, "owner");
    expect(grantByOwner.status).toBe(200);
    const remove = await app.request(`/api/docs/${docId}/collaborators/${ids.owner}`, {
      method: "DELETE",
      headers: { Cookie: cookies.manager },
    });
    expect(remove.status).toBe(403);
  });

  it("③ 分享开关:manager+ 可设;软删除 manager+ 可删;删除后 404", async () => {
    await invite(cookies.owner, ids.manager, "manager");
    const share = await app.request(`/api/docs/${docId}/share`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies.manager },
      body: JSON.stringify({ linkShare: "read" }),
    });
    expect(share.status).toBe(200);
    const outsiderRead = await app.request(`/api/docs/${docId}`, {
      headers: { Cookie: cookies.outsider },
    });
    expect(outsiderRead.status).toBe(200);

    const del = await app.request(`/api/docs/${docId}`, {
      method: "DELETE",
      headers: { Cookie: cookies.manager },
    });
    expect(del.status).toBe(200);
    const after = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.owner } });
    expect(after.status).toBe(404);
    const list = await app.request("/api/docs", { headers: { Cookie: cookies.owner } });
    const body = (await list.json()) as { docs: { id: number }[] };
    expect(body.docs.find((d) => d.id === docId)).toBeUndefined();
  });
});

describe("GET /api/users/search", () => {
  it("① 按显示名模糊匹配;② 未登录 401;③ LIKE 通配符转义", async () => {
    const res = await app.request("/api/users/search?q=张Owner", {
      headers: { Cookie: cookies.owner },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: { displayName: string; feishuBound: boolean }[] };
    expect(body.users.length).toBe(1);
    expect(body.users[0].displayName).toBe("张Owner");
    expect(body.users[0].feishuBound).toBe(false);

    const unauth = await app.request("/api/users/search?q=x");
    expect(unauth.status).toBe(401);

    const wildcard = await app.request("/api/users/search?q=%", {
      headers: { Cookie: cookies.owner },
    });
    expect(((await wildcard.json()) as { users: unknown[] }).users.length).toBe(0);
  });
});
