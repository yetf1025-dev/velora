/**
 * Task 12:导出(路径还原 + zip)。
 * ① 带资产:zip 含 doc.md(引用还原为原相对路径)+ assets/ 按原目录展开
 * ② 无资产:纯 md;③ reader 可导出
 */
import AdmZip from "adm-zip";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, users } from "../src/schema";

const P = {
  owner: { username: "__export_owner", email: "__export_owner@test", displayName: "EO" },
  reader: { username: "__export_reader", email: "__export_reader@test", displayName: "ER" },
};
const ids: Record<string, number> = {};
const cookies: Record<string, string> = {};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

beforeEach(async () => {
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
    const [u] = await db.insert(users).values(P[key]);
    ids[key] = u.insertId;
    cookies[key] = `velora_session=${await createSessionToken(u.insertId)}`;
  }
});

afterAll(async () => {
  // 清理资产/协作/文档(按用户名 join,先子后父)
  await db.execute(sql`DELETE a FROM doc_assets a JOIN documents d ON a.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__export_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__export_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__export_%'`);
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
  }
  await pool.end();
});

describe("GET /api/docs/:id/export", () => {
  it("① 带资产:zip 含还原后 doc.md + assets/ 原目录结构", async () => {
    const form = new FormData();
    form.set("contentMd", "# 导出\n\n![图](./img/a.png)\n\n完。");
    form.set("./img/a.png", new File([PNG], "a.png", { type: "image/png" }));
    const created = await app.request("/api/docs", {
      method: "POST",
      headers: { Cookie: cookies.owner },
      body: form,
    });
    const { id } = (await created.json()) as { id: number };
    await db.insert(docCollaborators).values({ docId: id, userId: ids.reader, role: "reader" });

    const res = await app.request(`/api/docs/${id}/export`, {
      headers: { Cookie: cookies.owner },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const zip = new AdmZip(Buffer.from(await res.arrayBuffer()));
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toContain("doc.md");
    expect(names).toContain("assets/img/a.png");
    const md = zip.readAsText("doc.md");
    expect(md).toContain("](./img/a.png)");
    expect(md).not.toContain("/api/assets/");
    // 清理(先资产后文档;幂等 join 形式防前次残留挡外键)
    await db.execute(sql`DELETE FROM doc_assets WHERE doc_id = ${id}`);
    await db.execute(sql`DELETE FROM doc_collaborators WHERE doc_id = ${id}`);
    await db.execute(sql`DELETE FROM documents WHERE id = ${id}`);
  });

  it("② 无资产:纯 md 返回", async () => {
    const created = await app.request("/api/docs", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ contentMd: "# 纯文\n" }),
    });
    const { id } = (await created.json()) as { id: number };
    const res = await app.request(`/api/docs/${id}/export`, { headers: { Cookie: cookies.owner } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(await res.text()).toContain("# 纯文");
    await db.execute(sql`DELETE FROM doc_assets WHERE doc_id = ${id}`);
    await db.execute(sql`DELETE FROM doc_collaborators WHERE doc_id = ${id}`);
    await db.execute(sql`DELETE FROM documents WHERE id = ${id}`);
  });

  it("③ reader 可导出", async () => {
    const created = await app.request("/api/docs", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies.owner },
      body: JSON.stringify({ contentMd: "# 分享导出\n" }),
    });
    const { id } = (await created.json()) as { id: number };
    await db.insert(docCollaborators).values({ docId: id, userId: ids.reader, role: "reader" });
    const res = await app.request(`/api/docs/${id}/export`, { headers: { Cookie: cookies.reader } });
    expect(res.status).toBe(200);
    await db.execute(sql`DELETE FROM doc_assets WHERE doc_id = ${id}`);
    await db.execute(sql`DELETE FROM doc_collaborators WHERE doc_id = ${id}`);
    await db.execute(sql`DELETE FROM documents WHERE id = ${id}`);
  });
});
