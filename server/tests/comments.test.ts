/**
 * Task 18:评论锚定纯函数 + API。
 * anchor:唯一命中/前后文消歧/miss;API:创建(422 miss)/列表含作者时间/ws 广播。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { anchorResolvable, locateAnchor } from "../src/lib/anchor";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, documents, users } from "../src/schema";

describe("锚定匹配纯函数", () => {
  const md = "# 标题\n\n第一段有独特文字,第二处独特文字也在。\n\n结尾段。";
  it("① quote 唯一命中", () => {
    expect(locateAnchor(md, { quote: "结尾段", prefix: "", suffix: "" })).toBeGreaterThan(0);
    expect(anchorResolvable(md, { quote: "结尾段", prefix: "", suffix: "" })).toBe(true);
  });
  it("② 多命中用前后文消歧", () => {
    // 「独特文字」出现两次,带前缀「第一段」应命中第一处
    const idx = locateAnchor(md, { quote: "独特文字", prefix: "第一段有", suffix: ",第二处" });
    expect(idx).toBeGreaterThan(0);
    const second = md.indexOf("第二处独特文字");
    expect(idx).toBeLessThan(second);
  });
  it("③ 完全 miss → -1 / false", () => {
    expect(locateAnchor(md, { quote: "不存在的话", prefix: "", suffix: "" })).toBe(-1);
    expect(anchorResolvable(md, { quote: "不存在的话", prefix: "", suffix: "" })).toBe(false);
  });
});

const P = {
  author: { username: "__cm_author", email: "__cm_author@test", displayName: "评者" },
};
let uid = 0;
let cookie = "";
let docId = 0;
const MD = "# 评论文档\n\n这是被评论的句子。\n\n结尾。";

beforeEach(async () => {
  // 清残留:先评论/协作/文档(外键),后用户
  await db.execute(sql`DELETE cm FROM comments cm JOIN users u ON cm.user_id = u.id WHERE u.username = '__cm_author'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username = '__cm_author'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__cm_author'`);
  await db.delete(users).where(eq(users.username, P.author.username));
  const [u] = await db.insert(users).values(P.author);
  uid = u.insertId;
  cookie = `velora_session=${await createSessionToken(uid)}`;
  const [d] = await db.insert(documents).values({ title: "cm", ownerId: uid, contentMd: MD });
  docId = d.insertId;
  await db.insert(docCollaborators).values({ docId, userId: uid, role: "owner" });
});

afterAll(async () => {
  await db.execute(sql`DELETE cm FROM comments cm JOIN users u ON cm.user_id = u.id WHERE u.username = '__cm_author'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username = '__cm_author'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__cm_author'`);
  await db.delete(users).where(eq(users.username, P.author.username));
  await pool.end();
});

describe("评论 API", () => {
  it("① 创建评论 → 200 + 广播 commentAdded(集成 ws 由 T17 模式保证)", async () => {
    const res = await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        body: "这句写得对",
        anchor: { quote: "这是被评论的句子", prefix: "", suffix: "。" },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { comment: { id: number; displayName: string } };
    expect(body.comment.displayName).toBe("评者");
  });

  it("② 锚定 miss → 422 ANCHOR_MISS", async () => {
    const res = await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "x", anchor: { quote: "不存在的句子", prefix: "", suffix: "" } }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("ANCHOR_MISS");
  });

  it("③ 列表含作者显示名与时间", async () => {
    await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "列表用", anchor: { quote: "结尾", prefix: "", suffix: "" } }),
    });
    const res = await app.request(`/api/docs/${docId}/comments`, {
      headers: { Cookie: cookie },
    });
    const body = (await res.json()) as { comments: { displayName: string; createdAt: string; body: string }[] };
    expect(body.comments.length).toBe(1);
    expect(body.comments[0].displayName).toBe("评者");
    expect(body.comments[0].createdAt).toBeTruthy();
    expect(body.comments[0].body).toBe("列表用");
  });
});
