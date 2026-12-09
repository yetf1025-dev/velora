/**
 * 文档列表顺序必须稳定:同一秒创建/更新的文档(updated_at 相同)要有确定的先后。
 *
 * 事故(2026-12-06):`ORDER BY updated_at DESC` 没有二级排序键,时间戳相同的文档
 * 由 MySQL 自行决定顺序,每次查询都可能不同;而侧栏「我的文档」在每次切换文档时
 * 都会重拉列表(`DocListPanel` 的 `[route]` 依赖)→ 用户点一个文件,列表就洗一次牌。
 *
 * 契约:`updated_at` 相同时按 id 倒序(后创建的在前)。连续两次请求顺序必须一致。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { docCollaborators, documents, users } from "../src/schema";

const U = { username: "__order_owner", email: "__order_owner@test", displayName: "O" };
/** 同一秒:模拟批量导入 / MCP 连续上传(线上 168/169/170、171/180/183/184 就是这种) */
const SAME_SECOND = new Date("2026-12-05 17:48:15");
const COUNT = 8;

let cookie = "";
const created: number[] = [];

async function cleanup(): Promise<void> {
  // 按用户名 join 清理(覆盖上一轮失败残留);先协作者后文档
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__order_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__order_%'`);
  await db.delete(users).where(eq(users.username, U.username));
}

beforeAll(async () => {
  await cleanup();
  const [u] = await db.insert(users).values(U);
  cookie = `velora_session=${await createSessionToken(u.insertId)}`;
  for (let i = 0; i < COUNT; i++) {
    const [d] = await db
      .insert(documents)
      .values({ title: `同一秒 ${i}`, ownerId: u.insertId, contentMd: "# x\n", updatedAt: SAME_SECOND });
    created.push(d.insertId);
    await db.insert(docCollaborators).values({ docId: d.insertId, userId: u.insertId, role: "owner" });
  }
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

/** GET /api/docs → 只取本次创建的这些文档的 id 顺序 */
async function listMine(): Promise<number[]> {
  const res = await app.request("/api/docs", { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { docs: { id: number }[] };
  const mine = new Set(created);
  return body.docs.map((d) => d.id).filter((id) => mine.has(id));
}

describe("GET /api/docs 顺序稳定", () => {
  it("updated_at 相同 → 按 id 倒序", async () => {
    const ids = await listMine();
    expect(ids, "同秒文档应按 id 倒序(后创建的在前)").toEqual([...created].sort((a, b) => b - a));
  });

  it("连续两次请求顺序一致", async () => {
    const a = await listMine();
    const b = await listMine();
    expect(a).toEqual(b);
  });
});
