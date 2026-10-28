/**
 * Task 4:五张表存在 + 默认值正确 + 健康端点。
 * 前置:docker run -d --name velora-test-mariadb -e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=yes -p 3307:3306 mariadb:11
 * 且已建 velora_test 库并跑 pnpm --filter server db:migrate
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/lib/db";
import { documents, users } from "../src/schema";

afterAll(async () => {
  await pool.end();
});

describe("schema 迁移", () => {
  it("五张核心表存在", async () => {
    const result = await db.execute(
      sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'velora_test'`,
    );
    // drizzle mysql2 的 execute 返回 mysql2 原始形态 [rows, fields]
    const rows = (result as unknown as { name: string }[][])[0];
    const names = rows.map((r) => r.name);
    for (const t of ["users", "documents", "doc_collaborators", "doc_assets", "comments"]) {
      expect(names, `缺表 ${t}`).toContain(t);
    }
  });

  it("documents 新行默认 version=1 / status=active / link_share=none", async () => {
    // 清残留(顺序:先文档后用户;前次失败运行可能留有外键引用)
    await db.execute(
      sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username = '__migrate_probe'`,
    );
    await db.delete(users).where(eq(users.username, "__migrate_probe"));
    const [u] = await db
      .insert(users)
      .values({ username: "__migrate_probe", email: "__migrate_probe@test", displayName: "__migrate_probe" });
    const uid = u.insertId;
    const [d] = await db.insert(documents).values({ title: "probe", ownerId: uid, contentMd: "x" });
    const docId = d.insertId;
    const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
    expect(doc.version).toBe(1);
    expect(doc.status).toBe("active");
    expect(doc.linkShare).toBe("none");
    // 清理
    await db.delete(documents).where(eq(documents.id, docId));
    await db.delete(users).where(eq(users.id, uid));
  });
});

describe("health 端点", () => {
  it("GET /api/health → {ok:true}", async () => {
    // 进程内请求:fetch 真实端口会被本机其他服务(如 next dev)顶掉,曾致误报
    const { app } = await import("../src/app");
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
