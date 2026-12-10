/**
 * 个人文档「申请编辑权限」集成测试(站内处理;飞书只是附加渠道):
 * ① 申请落库:申请人一侧持久显示已申请,owner / manager 看到待处理数;重复点击幂等;无访问权不能申请
 * ② 同意 = 升为可编辑:立刻能提交;重复同意 409
 * ③ 拒绝后可重新申请;链接读者(非协作者)也能申请,同意后成为可编辑协作者
 * ④ 权限:editor / 申请人 / 无关的人看不到、不能处理;不能处理别的文档的申请;manager 可以处理
 * ⑤ 直接升级 / 移出协作者会结清申请;已是可编辑的人不能"申请";脏数据兜底
 * ⑥ 并发:双击只留一行;两名管理员同时同意只有一个成功
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docAccessRequests, docCollaborators, users } from "../src/schema";
import { recordDocAccessRequest } from "../src/routes/docs";

type U = { id: number; cookie: string };
let owner: U, reader: U, manager: U, editor: U, outsider: U;

async function mkUser(username: string): Promise<U> {
  const [u] = await db.insert(users).values({ username, email: `${username}@test`, displayName: username });
  return { id: u.insertId, cookie: `velora_session=${await createSessionToken(u.insertId)}` };
}

async function cleanup(): Promise<void> {
  await db.execute(sql`DELETE c FROM comments c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__dar_%'`);
  await db.execute(sql`DELETE a FROM doc_assets a JOIN documents d ON a.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__dar_%'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__dar_%'`);
  await db.execute(sql`DELETE s FROM doc_stars s JOIN documents d ON s.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__dar_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__dar_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__dar_%'`);
  await db.delete(users).where(sql`username LIKE '__dar_%'`);
}

beforeEach(async () => {
  await cleanup();
  owner = await mkUser("__dar_owner");
  reader = await mkUser("__dar_reader");
  manager = await mkUser("__dar_manager");
  editor = await mkUser("__dar_editor");
  outsider = await mkUser("__dar_outsider");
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

async function createDoc(body: Record<string, unknown> = {}): Promise<number> {
  const res = await call("POST", "/api/docs", owner, { contentMd: "# 测试文档\n\n正文", ...body });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: number }).id;
}

async function detail(u: U, docId: number): Promise<{ role: string; canEdit: boolean; applied: boolean; pendingRequests: number; viaLinkShare: boolean }> {
  const res = await call("GET", `/api/docs/${docId}`, u);
  expect(res.status).toBe(200);
  return (await res.json()) as never;
}

async function pendingIds(u: U, docId: number): Promise<number[]> {
  const res = await call("GET", `/api/docs/${docId}/access-requests`, u);
  expect(res.status).toBe(200);
  return ((await res.json()) as { requests: { id: number }[] }).requests.map((r) => r.id);
}

const apply = (u: U, docId: number) => call("POST", `/api/docs/${docId}/access-request`, u);
const approve = (u: U, docId: number, requestId: number) => call("POST", `/api/docs/${docId}/access-requests/${requestId}/approve`, u);
const reject = (u: U, docId: number, requestId: number) => call("POST", `/api/docs/${docId}/access-requests/${requestId}/reject`, u);

describe("申请编辑权限:站内可见、可处理", () => {
  it("① 申请落库:申请人一侧持久显示已申请,owner 看到待处理数;重复点击幂等;无访问权不能申请", async () => {
    const docId = await createDoc();
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "reader" });
    expect(await detail(reader, docId)).toMatchObject({ role: "reader", canEdit: false, applied: false, pendingRequests: 0 });
    expect(await detail(owner, docId)).toMatchObject({ applied: false, pendingRequests: 0 });

    const req = await apply(reader, docId);
    expect(req.status).toBe(200);
    // 测试环境 owner 未绑定飞书:如实返回"没送出飞书通知",但申请本身已生效
    expect(await req.json()).toMatchObject({ ok: true, applied: true, delivered: false, ownerName: "__dar_owner" });

    // 申请人:详情与「与我共享」都记得"已申请",且看不到待处理数;owner:详情与「我的文档」都是 1
    expect(await detail(reader, docId)).toMatchObject({ role: "reader", applied: true, pendingRequests: 0, canEdit: false });
    expect(await detail(owner, docId)).toMatchObject({ applied: false, pendingRequests: 1 });
    const mineBody = (await (await call("GET", "/api/docs", owner)).json()) as { docs: { id: number; pendingRequests: number }[] };
    expect(mineBody.docs.find((d) => d.id === docId)?.pendingRequests).toBe(1);
    const sharedBody = (await (await call("GET", "/api/docs/shared", reader)).json()) as { docs: { id: number; applied: boolean }[] };
    expect(sharedBody.docs.find((d) => d.id === docId)?.applied).toBe(true);

    // 重复点击:仍然 200,但库里只有一行、待处理数不涨
    expect((await apply(reader, docId)).status).toBe(200);
    const rows = await db.select().from(docAccessRequests).where(eq(docAccessRequests.docId, docId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: reader.id, status: "pending" });
    expect((await detail(owner, docId)).pendingRequests).toBe(1);

    // 看不到这篇文档的人:当文档不存在,不留记录
    expect((await apply(outsider, docId)).status).toBe(404);
    expect((await call("GET", `/api/docs/${docId}`, outsider)).status).toBe(404);
  });

  it("② 同意 = 升为可编辑:申请人立刻能提交;待处理清空;重复同意 409", async () => {
    const docId = await createDoc();
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "reader" });
    await apply(reader, docId);

    const listBody = (await (await call("GET", `/api/docs/${docId}/access-requests`, owner)).json()) as {
      requests: { id: number; userId: number; displayName: string }[];
    };
    expect(listBody.requests).toHaveLength(1);
    expect(listBody.requests[0]).toMatchObject({ userId: reader.id, displayName: "__dar_reader" });
    const [requestId] = listBody.requests.map((r) => r.id);

    expect((await approve(owner, docId, requestId)).status).toBe(200);
    const [collab] = await db.select().from(docCollaborators).where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, reader.id)));
    expect(collab?.role).toBe("editor");
    const [settled] = await db.select().from(docAccessRequests).where(eq(docAccessRequests.id, requestId));
    expect(settled).toMatchObject({ status: "approved", handledBy: owner.id });

    expect(await pendingIds(owner, docId)).toEqual([]);
    expect((await detail(owner, docId)).pendingRequests).toBe(0);
    expect(await detail(reader, docId)).toMatchObject({ role: "editor", canEdit: true, applied: false });
    const put = await call("PUT", `/api/docs/${docId}/content`, reader, { baseVersion: 1, contentMd: "# 读者改的" });
    expect(put.status).toBe(200);

    // 已可编辑再"申请" → already;再同意一次 → 409,不会 500
    expect(await (await apply(reader, docId)).json()).toMatchObject({ already: true, applied: false });
    expect((await approve(owner, docId, requestId)).status).toBe(409);
  });

  it("③ 拒绝后仍是只读、可重新申请;链接读者(非协作者)也能申请,同意后成为可编辑协作者", async () => {
    const docId = await createDoc();
    expect((await call("PATCH", `/api/docs/${docId}/share`, owner, { linkShare: "read" })).status).toBe(200);
    expect(await detail(outsider, docId)).toMatchObject({ role: "reader", viaLinkShare: true, canEdit: false, applied: false });

    expect((await apply(outsider, docId)).status).toBe(200);
    let [requestId] = await pendingIds(owner, docId);
    expect((await reject(owner, docId, requestId)).status).toBe(200);
    const [rejected] = await db.select().from(docAccessRequests).where(eq(docAccessRequests.id, requestId));
    expect(rejected).toMatchObject({ status: "rejected", handledBy: owner.id });
    expect(await pendingIds(owner, docId)).toEqual([]);
    // 被拒后没有任何变化:仍只是链接读者
    expect(await detail(outsider, docId)).toMatchObject({ role: "reader", viaLinkShare: true, applied: false });
    const [none] = await db.select().from(docCollaborators).where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, outsider.id)));
    expect(none).toBeUndefined();

    expect((await apply(outsider, docId)).status).toBe(200);
    const rows = await db.select().from(docAccessRequests).where(eq(docAccessRequests.docId, docId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: requestId, status: "pending", handledBy: null, handledAt: null });

    [requestId] = await pendingIds(owner, docId);
    expect((await approve(owner, docId, requestId)).status).toBe(200);
    const [collab] = await db.select().from(docCollaborators).where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, outsider.id)));
    expect(collab?.role).toBe("editor");
    expect(await detail(outsider, docId)).toMatchObject({ role: "editor", canEdit: true, viaLinkShare: false });
  });

  it("④ 待处理列表只有 owner / manager 可见可改;不能处理别的文档的申请", async () => {
    const docId = await createDoc();
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: editor.id, role: "editor" });
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: manager.id, role: "manager" });
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "reader" });
    await apply(reader, docId);

    // editor 是协作者但不能管协作者;申请人自己和无关的人:都当文档不存在
    expect((await call("GET", `/api/docs/${docId}/access-requests`, editor)).status).toBe(404);
    expect((await call("GET", `/api/docs/${docId}/access-requests`, reader)).status).toBe(404);
    expect((await call("GET", `/api/docs/${docId}/access-requests`, outsider)).status).toBe(404);
    expect((await detail(editor, docId)).pendingRequests).toBe(0);
    expect((await detail(manager, docId)).pendingRequests).toBe(1);
    expect((await call("GET", `/api/docs/${docId}/access-requests`, manager)).status).toBe(200);

    const [requestId] = await pendingIds(owner, docId);
    expect((await reject(editor, docId, requestId)).status).toBe(404);
    expect((await reject(reader, docId, requestId)).status).toBe(404);
    expect((await approve(outsider, docId, requestId)).status).toBe(404);
    // 请求没被上面三次越权改动
    expect(await pendingIds(owner, docId)).toEqual([requestId]);

    // 别的文档的申请 id 拿到这篇来处理 → 404
    const otherDoc = await createDoc();
    await call("POST", `/api/docs/${otherDoc}/collaborators`, owner, { userId: reader.id, role: "reader" });
    await apply(reader, otherDoc);
    const [foreignId] = await pendingIds(owner, otherDoc);
    expect((await approve(owner, docId, foreignId)).status).toBe(404);
    expect((await detail(owner, otherDoc)).pendingRequests).toBe(1);

    // manager 可以处理(把人升为可编辑是他职权内的事)
    expect((await approve(manager, docId, requestId)).status).toBe(200);
    const [collab] = await db.select().from(docCollaborators).where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, reader.id)));
    expect(collab?.role).toBe("editor");
  });

  it("⑤ 直接升级 / 移出协作者会结清申请;已是可编辑的人不能申请;脏数据不算待处理", async () => {
    const docId = await createDoc();
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "reader" });
    await apply(reader, docId);

    // 直接在协作者面板把人升成可编辑:申请自动算通过
    expect((await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "editor" })).status).toBe(200);
    expect(await pendingIds(owner, docId)).toEqual([]);
    const [settled] = await db.select().from(docAccessRequests).where(eq(docAccessRequests.docId, docId));
    expect(settled).toMatchObject({ status: "approved", handledBy: owner.id });
    expect(await (await apply(reader, docId)).json()).toMatchObject({ already: true, applied: false });

    // 降回只读 → 可以再申请;把人移出文档 = 申请算拒绝
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "reader" });
    expect((await apply(reader, docId)).status).toBe(200);
    expect((await detail(owner, docId)).pendingRequests).toBe(1);
    expect((await call("DELETE", `/api/docs/${docId}/collaborators/${reader.id}`, owner)).status).toBe(200);
    const [dropped] = await db.select().from(docAccessRequests).where(eq(docAccessRequests.docId, docId));
    expect(dropped).toMatchObject({ status: "rejected", handledBy: owner.id });
    expect((await detail(owner, docId)).pendingRequests).toBe(0);

    // 脏数据兜底:库里残留"pending 但人已是可编辑"(历史数据 / 手工修库),角标和列表都不该把它算进去
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: editor.id, role: "editor" });
    await db.insert(docAccessRequests).values({ docId, userId: editor.id });
    expect(await pendingIds(owner, docId)).toEqual([]);
    expect((await detail(owner, docId)).pendingRequests).toBe(0);
  });

  it("⑥ 并发:双击申请只留一行且都是 200;两名管理员同时同意,只有一个成功", async () => {
    const docId = await createDoc();
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: reader.id, role: "reader" });
    await call("POST", `/api/docs/${docId}/collaborators`, owner, { userId: manager.id, role: "manager" });

    // 6 条同时发:确保有请求在"别人还没插入"时就查过库,随后插入时撞上唯一键
    const burst = await Promise.all(Array.from({ length: 6 }, () => apply(reader, docId)));
    expect(burst.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    // 经 HTTP 发出的并发请求在本框架里实际是串行到的(探针实测),撞不到唯一键;
    // 所以直接并发调落库函数:两条都查不到记录就各自插入,后一条撞唯一键,必须按"不是新申请"处理
    const [r1, r2] = await Promise.all([recordDocAccessRequest(docId, outsider.id), recordDocAccessRequest(docId, outsider.id)]);
    expect([r1, r2].sort()).toEqual([false, true]);
    await db.delete(docAccessRequests).where(and(eq(docAccessRequests.docId, docId), eq(docAccessRequests.userId, outsider.id)));
    const rows = await db.select().from(docAccessRequests).where(eq(docAccessRequests.docId, docId));
    expect(rows).toHaveLength(1);
    expect((await detail(owner, docId)).pendingRequests).toBe(1);

    const [requestId] = await pendingIds(owner, docId);
    const [a, b] = await Promise.all([approve(owner, docId, requestId), approve(manager, docId, requestId)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const collabs = await db.select().from(docCollaborators).where(and(eq(docCollaborators.docId, docId), eq(docCollaborators.userId, reader.id)));
    expect(collabs).toHaveLength(1);
    expect(collabs[0].role).toBe("editor");
    expect(await pendingIds(owner, docId)).toEqual([]);
  });
});
