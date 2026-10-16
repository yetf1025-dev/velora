/**
 * Task 5:session 鉴权与 /api/me。
 * ① 无 cookie → 401 ② 有效 cookie → 200 用户信息+feishuBound ③ 篡改 cookie → 401
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { users } from "../src/schema";

const PROBE = { username: "__session_probe", email: "__session_probe@test", displayName: "探针" };

async function ensureProbeUser(): Promise<number> {
  await db.delete(users).where(eq(users.username, PROBE.username));
  const [u] = await db.insert(users).values(PROBE);
  return u.insertId;
}

afterAll(async () => {
  await db.delete(users).where(eq(users.username, PROBE.username));
  await pool.end();
});

describe("session 鉴权", () => {
  it("① 无 cookie 访问 /api/me → 401", async () => {
    const res = await app.request("/api/me");
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("② 有效 session cookie → 200 返回用户与 feishuBound", async () => {
    const uid = await ensureProbeUser();
    const token = await createSessionToken(uid);
    const res = await app.request("/api/me", {
      headers: { Cookie: `velora_session=${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: number; username: string; feishuBound: boolean };
    expect(body.id).toBe(uid);
    expect(body.username).toBe(PROBE.username);
    expect(body.feishuBound).toBe(false);
  });

  it("③ 篡改 cookie → 401", async () => {
    const res = await app.request("/api/me", {
      headers: { Cookie: "velora_session=tampered-token" },
    });
    expect(res.status).toBe(401);
  });
});
