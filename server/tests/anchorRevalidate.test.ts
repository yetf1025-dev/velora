/**
 * Task 19:锚点失效重匹配。
 * ① 评论文字被删 → mismatch=true 且行仍在 ② 原文恢复 → mismatch=false
 * ③ 提交触发重匹配(ws commentsInvalidated 广播)
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { startServer } from "../src/index";
import { comments, docCollaborators, documents, users } from "../src/schema";

const PORT = 3209;
let server: ReturnType<typeof startServer>;
const P = { owner: { username: "__reval_owner", email: "__reval_owner@test", displayName: "R" } };
let uid = 0;
let cookie = "";
let docId = 0;
const MD_V1 = "# 版本一\n\n这句会被删掉。\n\n结尾。";
const ANCHOR = { quote: "这句会被删掉", prefix: "", suffix: "。" };

beforeAll(async () => {
  server = startServer(PORT);
  await db.delete(users).where(eq(users.username, P.owner.username));
  const [u] = await db.insert(users).values(P.owner);
  uid = u.insertId;
  cookie = `velora_session=${await createSessionToken(uid)}`;
  const [d] = await db.insert(documents).values({ title: "reval", ownerId: uid, contentMd: MD_V1 });
  docId = d.insertId;
  await db.insert(docCollaborators).values({ docId, userId: uid, role: "owner" });
  await db.insert(comments).values({ docId, userId: uid, body: "评论", anchorJson: ANCHOR });
});

afterAll(async () => {
  await db.delete(comments).where(eq(comments.userId, uid));
  await db.delete(docCollaborators).where(eq(docCollaborators.docId, docId));
  await db.delete(documents).where(eq(documents.id, docId));
  await db.delete(users).where(eq(users.id, uid));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

async function latestComment(): Promise<{ mismatch: boolean }> {
  const [c] = await db.select().from(comments).where(eq(comments.userId, uid));
  return c;
}

describe("锚点失效重匹配", () => {
  it("① 删掉锚定文字 → mismatch=true 且行仍在", async () => {
    const res = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# 版本二\n\n句子没了。\n\n结尾。" }),
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 300)); // fire-and-forget 完成
    const c = await latestComment();
    expect(c.mismatch).toBe(true);
  });

  it("② 原文恢复 → mismatch=false", async () => {
    const [d] = await db.select({ version: documents.version }).from(documents).where(eq(documents.id, docId));
    const res = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ baseVersion: d.version, contentMd: MD_V1 }),
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    const c = await latestComment();
    expect(c.mismatch).toBe(false);
  });

  it("③ 重匹配有变更时 ws 广播 commentsInvalidated", async () => {
    // 先造失效:提交删字版本
    const [d] = await db.select({ version: documents.version }).from(documents).where(eq(documents.id, docId));
    await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ baseVersion: d.version, contentMd: "# 版本三\n\n没有那句了。" }),
    });

    const token = cookie;
    const ws = new WebSocket(`ws://localhost:${PORT}/api/ws?docId=${docId}`, { headers: { Cookie: token } });
    const got: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("未收到 commentsInvalidated")), 3000);
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data)) as { t: string };
        got.push(msg.t);
        if (msg.t === "commentsInvalidated") {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.on("open", () => {
        // 再提交一次会再次触发重匹配(文字仍 miss → mismatch 无变化则不广播;先恢复文字保证有变更)
        void (async () => {
          const [d2] = await db.select({ version: documents.version }).from(documents).where(eq(documents.id, docId));
          await app.request(`/api/docs/${docId}/content`, {
            method: "PUT",
            headers: { "Content-Type": "application/json", Cookie: token },
            body: JSON.stringify({ baseVersion: d2.version, contentMd: MD_V1 }),
          });
        })();
      });
    });
    expect(got).toContain("commentsInvalidated");
    ws.close();
  });

  it("④ 回复不参与重匹配(quote 空);历史误标在下次重匹配时复位", async () => {
    // 造一条回复 + 一条被误标 mismatch 的回复(生产 doc33 曾发生:回复无锚必 miss 被误标)
    const [parent] = await db.select({ id: comments.id }).from(comments).where(eq(comments.userId, uid));
    const [reply] = await db
      .insert(comments)
      .values({ docId, userId: uid, body: "回复", anchorJson: { quote: "", prefix: "", suffix: "" }, parentId: parent.id, mismatch: true });
    // 触发重匹配:顶层评论锚点文字仍在(无变更),但误标回复应被复位
    const [d] = await db.select({ version: documents.version }).from(documents).where(eq(documents.id, docId));
    await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ baseVersion: d.version, contentMd: MD_V1 }),
    });
    await new Promise((r) => setTimeout(r, 300));
    const [after] = await db.select().from(comments).where(eq(comments.id, reply.insertId));
    expect(after.mismatch).toBe(false);
    await db.delete(comments).where(eq(comments.id, reply.insertId));
  });
});
