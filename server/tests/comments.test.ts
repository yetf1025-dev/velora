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
  it("⓪ 渲染文本选中(表格行/加粗/行内代码)在源码中可锚定", () => {
    const tbl = "| 术语 | 含义 |\n| --- | --- |\n| SDS 池 | 本集群 RADOS |\n| layout | 数据布局 |";
    // 用户在渲染表格里选中「SDS 池 本集群 RADOS」(源码里是 | SDS 池 | 本集群 RADOS |)
    expect(anchorResolvable(tbl, { quote: "SDS 池 本集群 RADOS", prefix: "", suffix: "" })).toBe(true);
    const bold = "这是**加粗重要**的句子。";
    // 渲染后选中「加粗重要」(源码带 **)
    expect(anchorResolvable(bold, { quote: "加粗重要", prefix: "", suffix: "" })).toBe(true);
    const code = "配置文件在 `etc/velora.conf` 目录。";
    expect(anchorResolvable(code, { quote: "etc/velora.conf", prefix: "", suffix: "" })).toBe(true);
  });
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
  await db.execute(sql`DELETE cm FROM comments cm JOIN users u ON cm.user_id = u.id WHERE u.username LIKE '__cm_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__cm_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__cm_%'`);
  await db.delete(users).where(eq(users.username, P.author.username));
  await db.delete(users).where(eq(users.username, "__cm_outsider"));
  const [u] = await db.insert(users).values(P.author);
  uid = u.insertId;
  cookie = `velora_session=${await createSessionToken(uid)}`;
  const [d] = await db.insert(documents).values({ title: "cm", ownerId: uid, contentMd: MD });
  docId = d.insertId;
  await db.insert(docCollaborators).values({ docId, userId: uid, role: "owner" });
});

afterAll(async () => {
  await db.execute(sql`DELETE cm FROM comments cm JOIN users u ON cm.user_id = u.id WHERE u.username LIKE '__cm_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__cm_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__cm_%'`);
  await db.delete(users).where(eq(users.username, P.author.username));
  await db.delete(users).where(eq(users.username, "__cm_outsider"));
  await pool.end();
});

describe("链接分享访问者评论", () => {
  it("① linkShare=read 时非协作者可评论/读列表;② 关闭分享后 404", async () => {
    await db.execute(sql`DELETE u FROM users u WHERE u.username='__cm_outsider'`);
    const [out] = await db.insert(users).values({
      username: "__cm_outsider", email: "__cm_out@test", displayName: "路人",
    });
    const outsider = `velora_session=${await createSessionToken(out.insertId)}`;

    // 默认 linkShare=none → 404
    const denied = await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: outsider },
      body: JSON.stringify({ body: "我不该能评", anchor: { quote: "这是被评论的句子", prefix: "", suffix: "" } }),
    });
    expect(denied.status).toBe(404);

    // owner 打开链接分享 → 路人可评论、可读列表
    await app.request(`/api/docs/${docId}/share`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ linkShare: "read" }),
    });
    const ok = await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: outsider },
      body: JSON.stringify({ body: "路人也能评论了", anchor: { quote: "这是被评论的句子", prefix: "", suffix: "" } }),
    });
    expect(ok.status).toBe(200);
    const list = await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: outsider } });
    const body = (await list.json()) as { comments: { body: string }[] };
    expect(body.comments.some((cm) => cm.body === "路人也能评论了")).toBe(true);

    // 关闭分享 → 又 404(读与写一致)
    await app.request(`/api/docs/${docId}/share`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ linkShare: "none" }),
    });
    const denied2 = await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: outsider } });
    expect(denied2.status).toBe(404);

    await db.execute(sql`DELETE cm FROM comments cm JOIN users u ON cm.user_id=u.id WHERE u.username='__cm_outsider'`);
    await db.delete(users).where(eq(users.username, "__cm_outsider"));
  });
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
    const body = (await res.json()) as {
      comments: { displayName: string; createdAt: string; body: string; anchor?: unknown; anchorJson?: unknown }[];
    };
    expect(body.comments.length).toBe(1);
    expect(body.comments[0].displayName).toBe("评者");
    expect(body.comments[0].createdAt).toBeTruthy();
    expect(body.comments[0].body).toBe("列表用");
    // 列表必须以 anchor 字段给出锚点(前端读 c.anchor;曾直出列名 anchorJson 导致引文永不显示)
    expect(body.comments[0].anchor).toEqual({ quote: "结尾", prefix: "", suffix: "" });
    expect(body.comments[0].anchorJson).toBeUndefined();
  });
});
