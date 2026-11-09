/**
 * Task 18:评论锚定纯函数 + API。
 * anchor:唯一命中/前后文消歧/miss;API:创建(422 miss)/列表含作者时间/ws 广播。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { anchorHit, anchorResolvable, locateAnchor, mindAnchorResolvable } from "../src/lib/anchor";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { comments, docCollaborators, documents, users } from "../src/schema";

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
  it("⓪′ 序列化转义产物(\_ &lt; &gt; &amp; \[)里的选中也可锚定", () => {
    // 下划线:源码存 THREAD\_NUM,渲染选中 THREAD_NUM
    expect(anchorResolvable("配置 THREAD\\_NUM=5 即可", { quote: "THREAD_NUM=5", prefix: "", suffix: "" })).toBe(true);
    // & 与尖括号:源码存实体,渲染选中原字符
    expect(anchorResolvable("参数 a &amp; b 计算与 c &lt; d &gt; e", { quote: "a & b", prefix: "", suffix: "" })).toBe(true);
    expect(anchorResolvable("参数 a &amp; b 计算与 c &lt; d &gt; e", { quote: "c < d > e", prefix: "", suffix: "" })).toBe(true);
    // 方括号:源码存 \[ \]
    expect(anchorResolvable("评审人:\\[待填写\\] 签发", { quote: "[待填写]", prefix: "", suffix: "" })).toBe(true);
    // 粘贴事故修复前的双转义残留(&gt; 字面进 md)
    expect(anchorResolvable("&gt; 结案日期:2026-10-28", { quote: "> 结案日期:2026-10-28", prefix: "", suffix: "" })).toBe(true);
    // 真不存在的文字仍然 miss(不因解转义而误报)
    expect(anchorResolvable("配置 THREAD\\_NUM=5 即可", { quote: "THREAD_NUM=9", prefix: "", suffix: "" })).toBe(false);
  });
  it("⓪″ 行内代码紧贴前后文/转义波浪线混排(生产 doc 27 实测形态)", () => {
    // 源码行(表格行,原样取自生产):1\~255 转义、host[:port] 在行内代码里
    const row = "| 服务地址 `endpoint` | `--data-pool-endpoint` | 必填。1\\~255 字符；`host[:port]` 或 `http(s)://host[:port]`；不含桶名、对象路径、query、fragment | 可改，同创建格式校验 |";
    // 渲染后选中(反引号不存在、\~ 显示为 ~)
    expect(
      anchorResolvable(row, { quote: "必填。1~255 字符；host[:port] 或 http(s)://host[:port]；不含桶名、对象路径、query、fragment", prefix: "", suffix: "" }),
    ).toBe(true);
    // 只选中行内代码本身
    expect(anchorResolvable(row, { quote: "http(s)://host[:port]", prefix: "", suffix: "" })).toBe(true);
    // 跨代码边界的部分选中(前缀文字+代码开头)
    expect(anchorResolvable(row, { quote: "字符；host[:port]", prefix: "", suffix: "" })).toBe(true);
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
  it("④ 第三轮空格不敏感:中西文混排的排版空格差异(生产 doc 33 实测形态)", () => {
    // 源码(AI 生成文本,中西文间有空格 + 下划线转义):
    const src = "- S 的视图 = 该单元在缓存中 snap\\_id ≤ S 的最新区段；若无此类区段，按后端原生快照定位读取";
    // 渲染选中正常形态(空格保留)→ 第二轮命中
    expect(anchorResolvable(src, { quote: "S 的视图 = 该单元在缓存中 snap_id ≤ S 的最新区段；若无此类区段", prefix: "", suffix: "" })).toBe(true);
    // 选区空格丢失(复制/回填场景:「S的视图 =该单元…≤S的最新区段」)→ 第三轮兜底命中
    expect(anchorResolvable(src, { quote: "S的视图 =该单元在缓存中 snap_id ≤S的最新区段；若无此类区段", prefix: "", suffix: "" })).toBe(true);
    // 空格全丢的极端形态也命中
    expect(anchorResolvable(src, { quote: "S的视图=该单元在缓存中snap_id≤S的最新区段", prefix: "", suffix: "" })).toBe(true);
    // 真不存在的文字仍 miss(不因去空格而误报)
    expect(anchorResolvable(src, { quote: "S的视图=该单元在缓存中snap_id>S的最旧区段", prefix: "", suffix: "" })).toBe(false);
  });
});

const P = {
  author: { username: "__cm_author", email: "__cm_author@test", displayName: "评者" },
};
let uid = 0;
let cookie = "";
let docId = 0;
let strangerUid = 0;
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
  // 无关用户(非协作者):resolve 应 404(文档不可见)
  const [stranger] = await db.insert(users).values({ username: "__cm_outsider", email: "__cm_outsider@test", displayName: "无关人" });
  strangerUid = stranger.insertId;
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

describe("匿名链接阅读(拿到链接可阅读,不登录可看)", () => {
  it("① 无 cookie:linkShare=read 可读文档与评论;未分享文档 404;发评论 401", async () => {
    // 造一篇链接分享文档
    const [d] = await db.insert(documents).values({ title: "anon", ownerId: uid, contentMd: "# 匿名可读\n\n被评句子。\n" });
    await db.insert(docCollaborators).values({ docId: d.insertId, userId: uid, role: "owner" });
    await db.insert(comments).values({ docId: d.insertId, userId: uid, body: "已有评论", anchorJson: { quote: "被评句子", prefix: "", suffix: "" } });
    await db.update(documents).set({ linkShare: "read" }).where(eq(documents.id, d.insertId));

    // 匿名读文档:200,只读
    const docRes = await app.request(`/api/docs/${d.insertId}`);
    expect(docRes.status).toBe(200);
    const docBody = (await docRes.json()) as { role: string; canEdit: boolean; contentMd: string };
    expect(docBody.role).toBe("reader");
    expect(docBody.canEdit).toBe(false);
    expect(docBody.contentMd).toContain("匿名可读");

    // 匿名看评论:200
    const cmRes = await app.request(`/api/docs/${d.insertId}/comments`);
    expect(cmRes.status).toBe(200);
    expect(((await cmRes.json()) as { comments: unknown[] }).comments).toHaveLength(1);

    // 匿名发评论:401(评论要登录)
    const postRes = await app.request(`/api/docs/${d.insertId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "匿名想说", anchor: { quote: "被评句子", prefix: "", suffix: "" } }),
    });
    expect(postRes.status).toBe(401);

    // 匿名读未分享文档(beforeEach 的默认文档 linkShare=none):404
    const denyRes = await app.request(`/api/docs/${docId}`);
    expect(denyRes.status).toBe(404);

    await db.delete(comments).where(eq(comments.docId, d.insertId));
    await db.delete(docCollaborators).where(eq(docCollaborators.docId, d.insertId));
    await db.delete(documents).where(eq(documents.id, d.insertId));
  });
});

describe("导图节点锚点", () => {
  const MIND_MD = "```mindmap\n" + JSON.stringify({ v: 1, layout: "mindMap", root: { data: { text: "中心", uid: "mm-root-1" }, children: [{ data: { text: "子节点A", uid: "mm-a" }, children: [] }] } }) + "\n```";
  it("⓪ mindAnchorResolvable/anchorHit 分派", () => {
    expect(mindAnchorResolvable(MIND_MD, "mm-a")).toBe(true);
    expect(mindAnchorResolvable(MIND_MD, "mm-x")).toBe(false);
    expect(mindAnchorResolvable("普通文档", "mm-a")).toBe(false);
    expect(anchorHit(MIND_MD, { kind: "mind-node", uid: "mm-root-1", quote: "中心" })).toBe(true);
    expect(anchorHit(MIND_MD, { kind: "mind-node", uid: "mm-x", quote: "x" })).toBe(false);
    expect(anchorHit(MIND_MD, { quote: "普通", prefix: "", suffix: "" })).toBe(false);
  });
  it("① mind-node 锚点创建评论 → 200;② uid 不存在 → 422", async () => {
    const [d] = await db.insert(documents).values({ title: "mind cm", ownerId: uid, contentMd: MIND_MD });
    const mid = d.insertId as number;
    await db.insert(docCollaborators).values({ docId: mid, userId: uid, role: "owner" });
    const ok = await app.request(`/api/docs/${mid}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "这个节点要拆", anchor: { kind: "mind-node", uid: "mm-a", quote: "子节点A" } }),
    });
    expect(ok.status).toBe(200);
    const miss = await app.request(`/api/docs/${mid}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "锚点没了", anchor: { kind: "mind-node", uid: "mm-gone", quote: "x" } }),
    });
    expect(miss.status).toBe(422);
    // 列表里 anchor 原样返回
    const list = (await (await app.request(`/api/docs/${mid}/comments`, { headers: { Cookie: cookie } })).json()) as {
      comments: { body: string; anchor: { kind?: string; uid?: string } }[];
    };
    const row = list.comments.find((cm) => cm.body === "这个节点要拆");
    expect(row?.anchor.kind).toBe("mind-node");
    expect(row?.anchor.uid).toBe("mm-a");
    await db.delete(comments).where(eq(comments.docId, mid));
    await db.delete(docCollaborators).where(eq(docCollaborators.docId, mid));
    await db.delete(documents).where(eq(documents.id, mid));
  });
  it("③ 节点删除后 revalidateAnchors 置 mismatch", async () => {
    const { revalidateAnchors } = await import("../src/lib/anchor");
    const [d] = await db.insert(documents).values({ title: "mind cm2", ownerId: uid, contentMd: MIND_MD });
    const mid = d.insertId as number;
    await db.insert(docCollaborators).values({ docId: mid, userId: uid, role: "owner" });
    await app.request(`/api/docs/${mid}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "评子节点A", anchor: { kind: "mind-node", uid: "mm-a", quote: "子节点A" } }),
    });
    // 文档更新:该节点被删
    const SHRUNK = "```mindmap\n" + JSON.stringify({ v: 1, layout: "mindMap", root: { data: { text: "中心", uid: "mm-root-1" }, children: [] } }) + "\n```";
    await db.update(documents).set({ contentMd: SHRUNK }).where(eq(documents.id, mid));
    expect(await revalidateAnchors(mid, SHRUNK)).toBe(true);
    const list = (await (await app.request(`/api/docs/${mid}/comments`, { headers: { Cookie: cookie } })).json()) as {
      comments: { body: string; mismatch: boolean }[];
    };
    expect(list.comments.find((cm) => cm.body === "评子节点A")?.mismatch).toBe(true);
    await db.delete(comments).where(eq(comments.docId, mid));
    await db.delete(docCollaborators).where(eq(docCollaborators.docId, mid));
    await db.delete(documents).where(eq(documents.id, mid));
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

  it("④ 标记解决 → 200 + 列表携带 resolved;重新打开恢复;读者不能解决他人评论", async () => {
    // 本例自建评论(beforeEach 清库)
    await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "待解决", anchor: { quote: "结尾", prefix: "", suffix: "" } }),
    });
    const list0 = (await (await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } })).json()) as {
      comments: { id: number }[];
    };
    const cid = list0.comments[0].id;
    const patch = await app.request(`/api/docs/${docId}/comments/${cid}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ resolved: true }),
    });
    expect(patch.status).toBe(200);
    expect(((await patch.json()) as { resolved: boolean }).resolved).toBe(true);
    const list1 = (await (await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } })).json()) as {
      comments: { id: number; resolved: boolean }[];
    };
    expect(list1.comments.find((c) => c.id === cid)?.resolved).toBe(true);

    // 重新打开
    const reopen = await app.request(`/api/docs/${docId}/comments/${cid}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ resolved: false }),
    });
    expect(reopen.status).toBe(200);

    // 无关用户(非协作者非作者):404 文档不可见
    const stranger = `velora_session=${await createSessionToken(strangerUid)}`;
    const deny = await app.request(`/api/docs/${docId}/comments/${cid}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: stranger },
      body: JSON.stringify({ resolved: true }),
    });
    expect(deny.status).toBe(404);

    // 非法 body → 400
    const bad = await app.request(`/api/docs/${docId}/comments/${cid}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ resolved: "yes" }),
    });
    expect(bad.status).toBe(400);
  });

  it("⑤ 删除评论:级联回复;无关用户 404;重复删 404", async () => {
    // 顶层 + 两条回复(一条嵌套)
    await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "根", anchor: { quote: "结尾", prefix: "", suffix: "" } }),
    });
    const l0 = (await (await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } })).json()) as { comments: { id: number }[] };
    const root = l0.comments[0].id;
    await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "回复1", parentId: root }),
    });
    const l1 = (await (await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } })).json()) as { comments: { id: number }[] };
    const r1 = l1.comments[0].id;
    await app.request(`/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ body: "回复2(嵌套)", parentId: r1 }),
    });

    // 无关用户删 → 404(文档不可见,不泄露存在性)
    const stranger = `velora_session=${await createSessionToken(strangerUid)}`;
    const deny = await app.request(`/api/docs/${docId}/comments/${root}`, { method: "DELETE", headers: { Cookie: stranger } });
    expect(deny.status).toBe(404);

    // 作者删根 → 3 条全没
    const del = await app.request(`/api/docs/${docId}/comments/${root}`, { method: "DELETE", headers: { Cookie: cookie } });
    expect(del.status).toBe(200);
    expect(((await del.json()) as { deleted: number }).deleted).toBe(3);
    const after = (await (await app.request(`/api/docs/${docId}/comments`, { headers: { Cookie: cookie } })).json()) as { comments: { id: number }[] };
    expect(after.comments).toHaveLength(0);

    // 再删同一条 → 404
    const again = await app.request(`/api/docs/${docId}/comments/${root}`, { method: "DELETE", headers: { Cookie: cookie } });
    expect(again.status).toBe(404);
  });
});
