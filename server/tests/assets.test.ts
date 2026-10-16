/**
 * Task 9:资产上传与路径改写(AD-04)。
 * ① multipart 一步上云 → 磁盘文件 + docAssets 行(srcPath)+ contentMd 改写 /assets/{assetId}/{filename}
 * ② 外链与绝对路径不改写不收集
 * ③ 资产直链 GET /assets/:assetId/:filename
 * ④ 追加资产 POST /api/docs/:id/assets;reader 403
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docAssets, docCollaborators, documents, users } from "../src/schema";

const PROBE = { username: "__assets_probe", email: "__assets_probe@test", displayName: "资产探针" };
const PROBE2 = { username: "__assets_probe2", email: "__assets_probe2@test", displayName: "只读" };
let uid = 0;
let readerUid = 0;
let cookie = "";
let readerCookie = "";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function cleanup(): Promise<void> {
  // 两阶段:先清所有协作者行(含 reader),再清文档,最后用户
  for (const username of [PROBE.username, PROBE2.username]) {
    await db.execute(sql`DELETE a FROM doc_assets a JOIN documents d ON a.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username = ${username}`);
    await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username = ${username}`);
  }
  await db.execute(sql`DELETE d FROM documents d WHERE d.owner_id IN (SELECT id FROM users WHERE username IN (${PROBE.username}, ${PROBE2.username}))`);
  await db.delete(users).where(eq(users.username, PROBE.username));
  await db.delete(users).where(eq(users.username, PROBE2.username));
}

beforeEach(async () => {
  await cleanup();
  const [u1] = await db.insert(users).values(PROBE);
  uid = u1.insertId;
  cookie = `velora_session=${await createSessionToken(uid)}`;
  const [u2] = await db.insert(users).values(PROBE2);
  readerUid = u2.insertId;
  readerCookie = `velora_session=${await createSessionToken(readerUid)}`;
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function createWithAsset(): Promise<{ res: Response; body: { id: number } }> {
  const form = new FormData();
  form.set("contentMd", "# 资产文档\n\n![图](./img/a.png)\n\n完成。");
  form.set("./img/a.png", new File([PNG], "a.png", { type: "image/png" }));
  const res = await app.request("/api/docs", {
    method: "POST",
    headers: { Cookie: cookie },
    body: form,
  });
  return { res, body: (await res.json()) as { id: number } };
}

describe("资产一步上云", () => {
  it("① 创建 → 改写 + docAssets(srcPath)+ 磁盘存在", async () => {
    const { res, body } = await createWithAsset();
    expect(res.status).toBe(200);
    const [doc] = await db.select().from(documents).where(eq(documents.id, body.id));
    expect(doc.contentMd).toMatch(/!\[图\]\(\/api\/assets\/[a-zA-Z0-9_-]+\/a\.png\)/);
    expect(doc.contentMd).not.toContain("./img/a.png");
    const [asset] = await db.select().from(docAssets).where(eq(docAssets.docId, body.id));
    expect(asset.srcPath).toBe("./img/a.png");
    // 直链可取(进程内请求,不依赖外部服务进程)
    const assetPath = doc.contentMd.match(/!\[图\]\((\/api\/assets\/[^)]+)\)/)?.[1] ?? "";
    const assetRes = await app.request(assetPath);
    expect(assetRes.status).toBe(200);
    const bytes = new Uint8Array(await assetRes.arrayBuffer());
    expect(bytes[0]).toBe(0x89);
    // 清理(先资产后文档)
    await db.execute(sql`DELETE FROM doc_assets WHERE doc_id = ${body.id}`);
    await db.execute(sql`DELETE FROM doc_collaborators WHERE doc_id = ${body.id}`);
    await db.execute(sql`DELETE FROM documents WHERE id = ${body.id}`);
  });

  it("② 外链与绝对路径不改写", async () => {
    const md = "# 混合\n\n![外](https://x.com/a.png)\n\n![绝对](/abs/b.png)\n\n![本地](./img/c.png)\n";
    const form = new FormData();
    form.set("contentMd", md);
    const res = await app.request("/api/docs", {
      method: "POST",
      headers: { Cookie: cookie },
      body: form,
    });
    const body = (await res.json()) as { id: number };
    const [doc] = await db.select().from(documents).where(eq(documents.id, body.id));
    expect(doc.contentMd).toContain("https://x.com/a.png");
    expect(doc.contentMd).toContain("/abs/b.png");
    // 未传文件的本地引用保留原样(桌面端会提示);不误伤外链/绝对路径
    expect(doc.contentMd).toContain("./img/c.png");
    await db.execute(sql`DELETE FROM doc_assets WHERE doc_id = ${body.id}`);
    await db.execute(sql`DELETE FROM doc_collaborators WHERE doc_id = ${body.id}`);
    await db.execute(sql`DELETE FROM documents WHERE id = ${body.id}`);
  });

  it("③ 追加资产:editor 可传,reader 403", async () => {
    const { body } = await createWithAsset();
    // reader 权限
    await db.insert(docCollaborators).values({ docId: body.id, userId: readerUid, role: "reader" });
    const form = new FormData();
    form.set("./img/d.png", new File([PNG], "d.png", { type: "image/png" }));
    const resReader = await app.request(`/api/docs/${body.id}/assets`, {
      method: "POST",
      headers: { Cookie: readerCookie },
      body: form,
    });
    expect(resReader.status).toBe(403);
    const resOwner = await app.request(`/api/docs/${body.id}/assets`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: form,
    });
    expect(resOwner.status).toBe(200);
    const body2 = (await resOwner.json()) as { assets: { url: string }[] };
    expect(body2.assets[0].url).toMatch(/^\/api\/assets\/[a-zA-Z0-9_-]+\/d\.png$/);
    // 清理
    await db.execute(sql`DELETE FROM doc_assets WHERE doc_id = ${body.id}`);
    await db.execute(sql`DELETE FROM doc_collaborators WHERE doc_id = ${body.id}`);
    await db.execute(sql`DELETE FROM documents WHERE id = ${body.id}`);
  });
});
