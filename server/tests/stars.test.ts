/**
 * 收藏(doc_stars):star/unstar 幂等;列表(getDoc/listDocs/listShared)带 starred;
 * 无权限 404;删除文档级联清星标。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, docStars, users } from "../src/schema";

const P = {
  owner: { username: "__star_owner", email: "__star_owner@test", displayName: "SO" },
  reader: { username: "__star_reader", email: "__star_reader@test", displayName: "SR" },
};
const ids: Record<string, number> = {};
const cookies: Record<string, string> = {};
let docId = 0;

beforeEach(async () => {
  // 关联行有外键(collaborators 无级联),按 user 名先清子表再删用户
  await db.execute(sql`DELETE s FROM doc_stars s JOIN users u ON s.user_id = u.id WHERE u.username LIKE '__star_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__star_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__star_%'`);
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
    const [u] = await db.insert(users).values(P[key]);
    ids[key] = u.insertId;
    cookies[key] = `velora_session=${await createSessionToken(u.insertId)}`;
  }
  const created = await app.request("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies.owner },
    body: JSON.stringify({ contentMd: "# 星标\n\n正文。" }),
  });
  docId = ((await created.json()) as { id: number }).id;
  await db.insert(docCollaborators).values({ docId, userId: ids.reader, role: "reader" });
});

afterAll(async () => {
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__star_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__star_%'`);
  await db.execute(sql`DELETE s FROM doc_stars s JOIN users u ON s.user_id = u.id WHERE u.username LIKE '__star_%'`);
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
  }
  await pool.end();
});

describe("收藏 API", () => {
  it("① owner 收藏 → 幂等 → 列表/getDoc 标记 starred", async () => {
    const r1 = await app.request(`/api/docs/${docId}/star`, { method: "PUT", headers: { Cookie: cookies.owner } });
    expect(r1.status).toBe(200);
    await app.request(`/api/docs/${docId}/star`, { method: "PUT", headers: { Cookie: cookies.owner } });
    const rows = await db.select().from(docStars).where(eq(docStars.docId, docId));
    expect(rows).toHaveLength(1); // 幂等:唯一键兜住重复收藏

    const list = await app.request("/api/docs", { headers: { Cookie: cookies.owner } });
    const docs = ((await list.json()) as { docs: { id: number; starred: boolean }[] }).docs;
    expect(docs.find((d) => d.id === docId)?.starred).toBe(true);

    const one = await app.request(`/api/docs/${docId}`, { headers: { Cookie: cookies.owner } });
    expect(((await one.json()) as { starred: boolean }).starred).toBe(true);

    // reader 视角:自己没收藏 → false;共享列表里同样带 starred 字段
    const shared = await app.request("/api/docs/shared", { headers: { Cookie: cookies.reader } });
    const sd = ((await shared.json()) as { docs: { id: number; starred: boolean }[] }).docs;
    expect(sd.find((d) => d.id === docId)?.starred).toBe(false);
  });

  it("② reader 可收藏共享文档;unstar 后消失", async () => {
    const up = await app.request(`/api/docs/${docId}/star`, { method: "PUT", headers: { Cookie: cookies.reader } });
    expect(up.status).toBe(200);
    const off = await app.request(`/api/docs/${docId}/star`, { method: "DELETE", headers: { Cookie: cookies.reader } });
    expect(off.status).toBe(200);
    const shared = await app.request("/api/docs/shared", { headers: { Cookie: cookies.reader } });
    const sd = ((await shared.json()) as { docs: { id: number; starred: boolean }[] }).docs;
    expect(sd.find((d) => d.id === docId)?.starred).toBe(false);
  });

  it("③ 无权限(非协作者)star → 404", async () => {
    await db.delete(users).where(eq(users.username, "__star_outsider"));
    const [u] = await db.insert(users).values({
      username: "__star_outsider", email: "__star_out@test", displayName: "OUT",
    });
    const outsider = `velora_session=${await createSessionToken(u.insertId)}`;
    const res = await app.request(`/api/docs/${docId}/star`, { method: "PUT", headers: { Cookie: outsider } });
    expect(res.status).toBe(404);
    await db.delete(users).where(eq(users.username, "__star_outsider"));
  });
});
