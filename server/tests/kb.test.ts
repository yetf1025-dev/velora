/**
 * 知识库 P0 集成测试:
 * ① 建库 / 列表(含可发现) / 申请访问
 * ② 库内目录 + 库内文档:成员角色决定读写
 * ③ 移入 / 移出知识库:归属转移与协作者失效
 * ④ 非成员不可见、个人列表不混入库内文档
 * ⑤ 删库:库内文档软删除、库行消失
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { documents, kbFolders, kbMembers, knowledgeBases, users } from "../src/schema";

type U = { id: number; cookie: string };
let owner: U, reader: U, editor: U, other: U;

async function mkUser(username: string): Promise<U> {
  const [u] = await db.insert(users).values({ username, email: `${username}@test`, displayName: username });
  return { id: u.insertId, cookie: `velora_session=${await createSessionToken(u.insertId)}` };
}

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE c FROM comments c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE a FROM doc_assets a JOIN documents d ON a.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE s FROM doc_stars s JOIN documents d ON s.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN knowledge_bases k ON d.kb_id = k.id JOIN users u ON k.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE k FROM knowledge_bases k JOIN users u ON k.owner_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.execute(sql`DELETE m FROM kb_members m JOIN users u ON m.user_id = u.id WHERE u.username LIKE '__kb_%'`);
  await db.delete(users).where(sql`username LIKE '__kb_%'`);
}

beforeEach(async () => {
  await cleanup();
  owner = await mkUser("__kb_owner");
  reader = await mkUser("__kb_reader");
  editor = await mkUser("__kb_editor");
  other = await mkUser("__kb_other");
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function call(method: string, path: string, u: U, body?: unknown): Promise<Response> {
  return await app.request(path, {
    method,
    headers: { "Content-Type": "application/json", Cookie: u.cookie },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function createKb(u: U, body: Record<string, unknown> = {}): Promise<number> {
  const res = await call("POST", "/api/kbs", u, { name: "测试知识库", ...body });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: number }).id;
}

describe("知识库列表与可见性", () => {
  it("① 成员可见自己的库,非成员只看到可发现的库,申请访问 200", async () => {
    const kbId = await createKb(owner, { visibility: "discoverable", description: "架构资料" });
    const mine = await call("GET", "/api/kbs", owner);
    const mineBody = (await mine.json()) as { kbs: { id: number; role: string | null }[] };
    expect(mineBody.kbs.find((k) => k.id === kbId)?.role).toBe("owner");

    const others = await call("GET", "/api/kbs", other);
    const otherBody = (await others.json()) as { kbs: { id: number; role: string | null }[] };
    expect(otherBody.kbs.find((k) => k.id === kbId)?.role).toBeNull();

    const req = await call("POST", `/api/kbs/${kbId}/access-request`, other);
    expect(req.status).toBe(200);

    // 私有库对非成员不可见
    const priv = await createKb(owner, { name: "私有库" });
    const list2 = await call("GET", "/api/kbs", other);
    const b2 = (await list2.json()) as { kbs: { id: number }[] };
    expect(b2.kbs.some((k) => k.id === priv)).toBe(false);
  });
});

describe("库内目录与文档权限", () => {
  it("② reader 可读不可写,editor 可建可改,manager 才能管成员", async () => {
    const kbId = await createKb(owner);
    const f = await call("POST", `/api/kbs/${kbId}/folders`, owner, { name: "架构决策" });
    expect(f.status).toBe(200);
    const folderId = ((await f.json()) as { id: number }).id;

    const doc = await call("POST", "/api/docs", owner, { contentMd: "# 库内文档\n\n正文", kbId, kbFolderId: folderId });
    expect(doc.status).toBe(200);
    const docId = ((await doc.json()) as { id: number }).id;
    const [row] = await db.select().from(documents).where(eq(documents.id, docId));
    expect(row.kbId).toBe(kbId);
    expect(row.kbFolderId).toBe(folderId);

    // 未加入:列表/读文档都不可见
    const no = await call("GET", `/api/kbs/${kbId}/docs`, other);
    expect(no.status).toBe(404);
    expect((await call("GET", `/api/docs/${docId}`, other)).status).toBe(404);

    // 加入 reader:可读、可评论占位(此处仅读写),不可提交
    const addR = await call("POST", `/api/kbs/${kbId}/members`, owner, { userId: reader.id, role: "reader" });
    expect(addR.status).toBe(200);
    const read = await call("GET", `/api/docs/${docId}`, reader);
    expect(read.status).toBe(200);
    const readBody = (await read.json()) as { role: string; canEdit: boolean };
    expect(readBody.role).toBe("reader");
    expect(readBody.canEdit).toBe(false);
    const putR = await call("PUT", `/api/docs/${docId}/content`, reader, { baseVersion: 1, contentMd: "# 改" });
    expect(putR.status).toBe(403);

    // editor:能建文档 / 改名 / 移动库内目录
    await call("POST", `/api/kbs/${kbId}/members`, owner, { userId: editor.id, role: "editor" });
    const madeByEditor = await call("POST", "/api/docs", editor, { contentMd: "# editor 文档", kbId });
    expect(madeByEditor.status).toBe(200);
    const doc2 = ((await madeByEditor.json()) as { id: number }).id;
    expect((await call("PATCH", `/api/docs/${doc2}/title`, editor, { title: "改名了" })).status).toBe(200);
    expect((await call("PATCH", `/api/docs/${doc2}/kb-folder`, editor, { folderId })).status).toBe(200);

    // editor 不能邀请成员,不能删目录
    expect((await call("POST", `/api/kbs/${kbId}/members`, editor, { userId: other.id, role: "reader" })).status).toBe(403);
    expect((await call("DELETE", `/api/kbs/${kbId}/folders/${folderId}`, editor)).status).toBe(403);

    // 非空目录不可删
    expect((await call("DELETE", `/api/kbs/${kbId}/folders/${folderId}`, owner)).status).toBe(400);
  });
});

describe("移入 / 移出知识库", () => {
  it("③ 个人文档移入后协作者失效、个人列表消失;移出后归移出人所有", async () => {
    const kbId = await createKb(owner);
    const personal = await call("POST", "/api/docs", owner, { contentMd: "# 个人文档" });
    const docId = ((await personal.json()) as { id: number }).id;
    // 先给 other 单篇编辑权
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: other.id, role: "editor" });
    expect((await call("GET", `/api/docs/${docId}`, other)).status).toBe(200);

    const mv = await call("POST", `/api/docs/${docId}/move-to-kb`, owner, { kbId });
    expect(mv.status).toBe(200);
    const [row] = await db.select().from(documents).where(eq(documents.id, docId));
    expect(row.kbId).toBe(kbId);
    expect(row.folderId).toBeNull();
    // 原单篇协作者(非库成员)失去访问
    expect((await call("GET", `/api/docs/${docId}`, other)).status).toBe(404);
    // 个人列表不再出现
    const mine = await call("GET", "/api/docs", owner);
    const mineBody = (await mine.json()) as { docs: { id: number }[] };
    expect(mineBody.docs.some((d) => d.id === docId)).toBe(false);

    // owner 在库里可读;移出后回到个人空间且 owner 是自己
    expect((await call("GET", `/api/docs/${docId}`, owner)).status).toBe(200);
    const out = await call("POST", `/api/docs/${docId}/move-out-kb`, owner);
    expect(out.status).toBe(200);
    const [row2] = await db.select().from(documents).where(eq(documents.id, docId));
    expect(row2.kbId).toBeNull();
    const mine2 = await call("GET", "/api/docs", owner);
    const b2 = (await mine2.json()) as { docs: { id: number }[] };
    expect(b2.docs.some((d) => d.id === docId)).toBe(true);
  });

  it("④ 不能移动别人的个人文档,也不能移入自己没有编辑权的库", async () => {
    const kbId = await createKb(owner);
    const personal = await call("POST", "/api/docs", other, { contentMd: "# 别人的" });
    const docId = ((await personal.json()) as { id: number }).id;
    expect((await call("POST", `/api/docs/${docId}/move-to-kb`, owner, { kbId })).status).toBe(403);
    expect((await call("POST", `/api/docs/${docId}/move-to-kb`, other, { kbId })).status).toBe(403);
  });
});

describe("删库", () => {
  it("⑤ 仅 owner 可删;删后库行与库内文档都不可见", async () => {
    const kbId = await createKb(owner);
    const doc = await call("POST", "/api/docs", owner, { contentMd: "# 会被删" , kbId });
    const docId = ((await doc.json()) as { id: number }).id;
    await call("POST", `/api/kbs/${kbId}/members`, owner, { userId: reader.id, role: "manager" });
    expect((await call("DELETE", `/api/kbs/${kbId}`, reader)).status).toBe(403);
    expect((await call("DELETE", `/api/kbs/${kbId}`, owner)).status).toBe(200);
    const [kb] = await db.select().from(knowledgeBases).where(eq(knowledgeBases.id, kbId));
    expect(kb).toBeUndefined();
    expect((await call("GET", `/api/docs/${docId}`, owner)).status).toBe(404);
    const [d] = await db.select().from(documents).where(eq(documents.id, docId));
    expect(d.status).toBe("deleted");
  });
});

describe("库内目录结构", () => {
  it("⑥ 建子目录 / 防成环 / 改名", async () => {
    const kbId = await createKb(owner);
    const a = await call("POST", `/api/kbs/${kbId}/folders`, owner, { name: "A" });
    const aId = ((await a.json()) as { id: number }).id;
    const b = await call("POST", `/api/kbs/${kbId}/folders`, owner, { name: "B", parentId: aId });
    const bId = ((await b.json()) as { id: number }).id;
    expect((await call("PATCH", `/api/kbs/${kbId}/folders/${aId}`, owner, { parentId: bId })).status).toBe(400);
    expect((await call("PATCH", `/api/kbs/${kbId}/folders/${bId}`, owner, { name: "B2" })).status).toBe(200);
    const [row] = await db.select().from(kbFolders).where(eq(kbFolders.id, bId));
    expect(row.name).toBe("B2");
    expect(row.parentId).toBe(aId);
    const [mem] = await db.select().from(kbMembers).where(eq(kbMembers.kbId, kbId));
    expect(mem.role).toBe("owner");
  });
});
