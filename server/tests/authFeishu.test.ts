/**
 * Task 7:飞书 OAuth 登录 + 身份合并(mock 全局 fetch)。
 * ① email 命中现有用户 → 更新 feishuOpenId → 302 / + Set-Cookie
 * ② email 不命中且未登录 → 302 /bind?ticket=
 * ③ 已登录带 code → 绑定当前账号
 * ④ 凭 ticket 绑定 → feishuOpenId 写入
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool } from "../src/lib/db";
import { savePendingIdentity } from "../src/lib/feishu";
import { createSessionToken } from "../src/lib/session";
import { users } from "../src/schema";
import { app } from "../src/app";

const IDENTITY = {
  openId: "ou_probe123",
  name: "探针",
  email: "__feishu_probe@corp.example",
  avatarUrl: "https://example.com/a.png",
};

// mock 全局 fetch:token 接口 + user info 接口
vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.includes("/authen/v2/oauth/token")) {
    return new Response(JSON.stringify({ access_token: "ut-123" }), { status: 200 });
  }
  if (u.includes("/authen/v1/user/info")) {
    const auth = (init?.headers as Record<string, string>)?.Authorization ?? "";
    if (auth !== "Bearer ut-123") return new Response("{}", { status: 401 });
    return new Response(
      JSON.stringify({ data: { open_id: IDENTITY.openId, name: IDENTITY.name, email: IDENTITY.email, avatar_url: IDENTITY.avatarUrl } }),
      { status: 200 },
    );
  }
  return new Response("{}", { status: 404 });
}));

const PROBE_USER = {
  username: "__feishu_probe",
  email: IDENTITY.email,
  displayName: "已有用户",
};

async function cleanupProbe(): Promise<void> {
  await db.delete(users).where(eq(users.username, PROBE_USER.username));
}

afterAll(async () => {
  await cleanupProbe();
  await pool.end();
});

beforeEach(async () => {
  await cleanupProbe();
});

async function authedCookie(uid: number): Promise<string> {
  return createSessionToken(uid).then((t) => `velora_session=${t}`);
}

describe("飞书 OAuth", () => {
  it("① email 命中现有用户 → 更新 feishuOpenId → 302 / + Set-Cookie", async () => {
    const [u] = await db.insert(users).values(PROBE_USER);
    const res = await app.request("/api/auth/feishu/callback?code=abc");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.get("set-cookie")).toContain("velora_session=");
    const [after] = await db.select().from(users).where(eq(users.id, u.insertId));
    expect(after.feishuOpenId).toBe(IDENTITY.openId);
  });

  it("② email 不命中且未登录 → 302 /bind?ticket=", async () => {
    const res = await app.request("/api/auth/feishu/callback?code=abc");
    expect(res.status).toBe(302);
    const loc = res.headers.get("location") ?? "";
    expect(loc.startsWith("/bind?ticket=")).toBe(true);
    expect(loc.length).toBeGreaterThan("/bind?ticket=".length);
  });

  it("③ 已登录带 code → 绑定当前账号", async () => {
    const [u] = await db.insert(users).values({ ...PROBE_USER, email: "other@test" });
    const cookie = await authedCookie(u.insertId);
    const res = await app.request("/api/auth/feishu/callback?code=abc", {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    const [after] = await db.select().from(users).where(eq(users.id, u.insertId));
    expect(after.feishuOpenId).toBe(IDENTITY.openId);
    expect(after.avatarUrl).toBe(IDENTITY.avatarUrl);
  });

  it("④ 凭 ticket 绑定 → feishuOpenId 写入;过期/伪造 ticket 400", async () => {
    const [u] = await db.insert(users).values({ ...PROBE_USER, email: "bindme@test" });
    const cookie = await authedCookie(u.insertId);
    const ticket = savePendingIdentity(IDENTITY);
    const res = await app.request("/api/auth/feishu/bind", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ ticket }),
    });
    expect(res.status).toBe(200);
    const [after] = await db.select().from(users).where(eq(users.id, u.insertId));
    expect(after.feishuOpenId).toBe(IDENTITY.openId);

    const res2 = await app.request("/api/auth/feishu/bind", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ ticket: "forged" }),
    });
    expect(res2.status).toBe(400);
  });
});
