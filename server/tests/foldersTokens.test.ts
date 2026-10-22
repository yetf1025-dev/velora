/**
 * 目录 + API Token:
 * ① 目录:建/列/改名/移动(防环)/空删
 * ② 文档入目录:创建带 folderId、移动、列表带 folderId
 * ③ Token:创建→Bearer 调 /api/me(身份=用户)→上传文档(AI 工具核心路径)→撤销后 401
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, documents, folders, users } from "../src/schema";

const P = { username: "__ft_probe", email: "__ft@test", displayName: "目录Token探针" };
let uid = 0;
let cookie = "";

beforeEach(async () => {
  await db.execute(sql`DELETE t FROM api_tokens t JOIN users u ON t.user_id = u.id WHERE u.username = '__ft_probe'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__ft_probe'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = '__ft_probe'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__ft_probe'`);
  await db.execute(sql`DELETE f FROM folders f JOIN users u ON f.owner_id = u.id WHERE u.username = '__ft_probe'`);
  await db.delete(users).where(eq(users.username, P.username));
  const [u] = await db.insert(users).values(P);
  uid = u.insertId;
  cookie = `velora_session=${await createSessionToken(uid)}`;
});

afterAll(async () => {
  await pool.end();
});

describe("目录", () => {
  it("① 建/列/改名/移动防环/空删", async () => {
    const c1 = await app.request("/api/folders", {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "设计文档" }),
    });
    expect(c1.status).toBe(200);
    const f1 = (await c1.json()) as { id: number };
    expect(f1.id).toBeGreaterThan(0);

    const c2 = await app.request("/api/folders", {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "子目录", parentId: f1.id }),
    });
    const f2 = (await c2.json()) as { id: number };

    const list = await app.request("/api/folders", { headers: { Cookie: cookie } });
    const { folders: rows } = (await list.json()) as { folders: { id: number; name: string }[] };
    expect(rows).toHaveLength(2);

    // 改名
    const ren = await app.request(`/api/folders/${f2.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "子目录改" }),
    });
    expect(ren.status).toBe(200);

    // 防环:父移到自己子目录下 → 400
    const loop = await app.request(`/api/folders/${f1.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ parentId: f2.id }),
    });
    expect(loop.status).toBe(400);

    // 空删成功
    const del = await app.request(`/api/folders/${f2.id}`, { method: "DELETE", headers: { Cookie: cookie } });
    expect(del.status).toBe(200);
  });

  it("② 文档入目录 + 移动", async () => {
    const [folderIns] = await db.insert(folders).values({ ownerId: uid, name: "F" });
    const folderId = folderIns.insertId;
    const created = await app.request("/api/docs", {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ contentMd: "# T\n\n正文", folderId }),
    });
    const doc = (await created.json()) as { id: number };
    const [row] = await db.select().from(documents).where(eq(documents.id, doc.id));
    expect(row.folderId).toBe(folderId);

    // 移回根
    const mv = await app.request(`/api/docs/${doc.id}/folder`, {
      method: "PATCH", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ folderId: null }),
    });
    expect(mv.status).toBe(200);
    const [after] = await db.select().from(documents).where(eq(documents.id, doc.id));
    expect(after.folderId === null || after.folderId === undefined).toBe(true);

    // 列表带 folderId
    const lst = await app.request("/api/docs", { headers: { Cookie: cookie } });
    const { docs } = (await lst.json()) as { docs: { id: number; folderId: number | null }[] };
    expect(docs.find((d) => d.id === doc.id)?.folderId ?? null).toBeNull();
  });
});

describe("API Token", () => {
  it("③ 创建→鉴权→上传文档→撤销后 401", async () => {
    const created = await app.request("/api/tokens", {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "AI 工具" }),
    });
    expect(created.status).toBe(200);
    const tok = (await created.json()) as { id: number; token: string };
    expect(tok.token.startsWith("vlt_")).toBe(true);
    const H = { "Content-Type": "application/json", Authorization: `Bearer ${tok.token}` };

    // 身份 = 所属用户
    const me = await app.request("/api/me", { headers: { Authorization: `Bearer ${tok.token}` } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { id: number }).id).toBe(uid);

    // AI 工具核心路径:Token 上传文档
    const up = await app.request("/api/docs", {
      method: "POST", headers: H,
      body: JSON.stringify({ contentMd: "# 由 AI 上传\n\n内容" }),
    });
    expect(up.status).toBe(200);
    const doc = (await up.json()) as { id: number; version: number };
    expect(doc.version).toBe(1);
    const [collab] = await db.select().from(docCollaborators).where(eq(docCollaborators.docId, doc.id));
    expect(collab.role).toBe("owner");

    // 撤销 → 401
    const del = await app.request(`/api/tokens/${tok.id}`, { method: "DELETE", headers: { Cookie: cookie } });
    expect(del.status).toBe(200);
    const me2 = await app.request("/api/me", { headers: { Authorization: `Bearer ${tok.token}` } });
    expect(me2.status).toBe(401);
    // 撤销的 token 不再能上传
    const up2 = await app.request("/api/docs", {
      method: "POST", headers: H,
      body: JSON.stringify({ contentMd: "# x" }),
    });
    expect(up2.status).toBe(401);
  });
});
