/**
 * Task 8:上云创建文档 API。
 * ① 登录创建 → 200 {id,version:1} + documents/collaborators(owner)行 + 标题取首个 heading
 * ② 未登录 401 ③ 缺 contentMd 400 ④ 归一化(尾随空行去除)
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, documents, users } from "../src/schema";

const PROBE = { username: "__docs_probe", email: "__docs_probe@test", displayName: "文档探针" };
let uid = 0;
let cookie = "";

beforeEach(async () => {
  // 清残留:先协作者与文档(外键),后用户
  await db.execute(
    sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username = '__docs_probe'`,
  );
  await db.execute(
    sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__docs_probe'`,
  );
  await db.delete(users).where(eq(users.username, PROBE.username));
  const [u] = await db.insert(users).values(PROBE);
  uid = u.insertId;
  cookie = `velora_session=${await createSessionToken(uid)}`;
});

afterAll(async () => {
  const [u] = await db.select().from(users).where(eq(users.username, PROBE.username));
  if (u) {
    await db.delete(docCollaborators).where(eq(docCollaborators.userId, u.id));
    await db.delete(documents).where(eq(documents.ownerId, u.id));
    await db.delete(users).where(eq(users.id, u.id));
  }
  await pool.end();
});

async function createDoc(contentMd: unknown, title?: string): Promise<Response> {
  return app.request("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(title ? { contentMd, title } : { contentMd }),
  });
}

describe("POST /api/docs", () => {
  it("① 登录创建 → 200 {id,version:1} + 两表行 + 标题取首个 heading", async () => {
    const md = "# 探针标题\n\n正文。";
    const res = await createDoc(md);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: number; version: number; title: string };
    expect(body.version).toBe(1);
    expect(body.title).toBe("探针标题");

    const [doc] = await db.select().from(documents).where(eq(documents.id, body.id));
    expect(doc.ownerId).toBe(uid);
    expect(doc.contentMd).toContain("正文。");
    const [collab] = await db
      .select()
      .from(docCollaborators)
      .where(eq(docCollaborators.docId, body.id));
    expect(collab.role).toBe("owner");
    expect(collab.userId).toBe(uid);
  });

  it("② 未登录 → 401", async () => {
    const res = await app.request("/api/docs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentMd: "# x" }),
    });
    expect(res.status).toBe(401);
  });

  it("③ 缺 contentMd → 400", async () => {
    const res = await createDoc(undefined);
    expect(res.status).toBe(400);
  });

  it("④ 归一化:尾随空行被去除", async () => {
    const res = await createDoc("# T\n\n正文。\n\n\n\n");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: number };
    const [doc] = await db.select().from(documents).where(eq(documents.id, body.id));
    expect(doc.contentMd.endsWith("正文。")).toBe(true);
    // 清理
    await db.delete(docCollaborators).where(eq(docCollaborators.docId, body.id));
    await db.delete(documents).where(eq(documents.id, body.id));
  });
});

describe("GET /api/docs kind", () => {
  it("全文仅一个 mindmap 围栏 → kind=mindmap;混排/普通文档 → doc", async () => {
    const src = JSON.stringify({ v: 1, layout: "mindMap", root: { data: { text: "中心" }, children: [] } }, null, 2);
    const bodies = {
      mind: `\`\`\`\`mindmap\n${src}\n\`\`\`\`\n`,
      mixed: `\`\`\`mindmap\n${src}\n\`\`\`\n\n段落`,
      plain: "# 普通\n\n正文",
    };
    const ids: Record<string, number> = {};
    for (const [k, contentMd] of Object.entries(bodies)) {
      const res = await app.request("/api/docs", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ contentMd, title: k }),
      });
      ids[k] = ((await res.json()) as { id: number }).id;
    }
    const list = await app.request("/api/docs", { headers: { Cookie: cookie } });
    const docs = ((await list.json()) as { docs: { id: number; kind: string }[] }).docs;
    const kindOf = (k: string) => docs.find((d) => d.id === ids[k])?.kind;
    expect(kindOf("mind")).toBe("mindmap");
    expect(kindOf("mixed")).toBe("doc");
    expect(kindOf("plain")).toBe("doc");
  });
});
