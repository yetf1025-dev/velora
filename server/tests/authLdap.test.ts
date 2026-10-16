/**
 * Task 6:LDAP 登录(mock ldapjs,不连真 LDAP)。
 * ① 验证成功 → 200 + Set-Cookie + users 新增
 * ② 用户 bind 失败 → 401
 * ③ 同 username 已存在 → 更新复用,不重复建行
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool } from "../src/lib/db";
import { users } from "../src/schema";

// ── ldapjs mock ──────────────────────────────────────────
type BindCall = { dn: string; password: string };
const state = {
  entries: [] as {
    objectName: string;
    dn: string;
    attributes: { type: string; vals: string | string[] }[];
  }[],
  userBindShouldFail: false,
  bindCalls: [] as BindCall[],
};

vi.mock("ldapjs", () => {
  const makeClient = () => ({
    search: (_base: string, _opts: unknown, cb: (e: Error | null, res: unknown) => void) => {
      const handlers: Record<string, (...args: unknown[]) => void> = {};
      const res = {
        on: (evt: string, fn: (...args: unknown[]) => void) => {
          handlers[evt] = fn;
        },
      };
      cb(null, res);
      for (const entry of state.entries) handlers.searchEntry?.(entry);
      handlers.end?.(0);
    },
    bind: (dn: string, password: string, cb: (e: Error | null) => void) => {
      state.bindCalls.push({ dn, password });
      // 第一次是服务账号 search 前置 bind(本实现中 search 未先 bind,直接放行);
      // 用户 DN bind 的成败由 userBindShouldFail 控制
      cb(state.userBindShouldFail ? new Error("invalid credentials") : null);
    },
    destroy: () => {},
    on: () => {},
  });
  return { default: { createClient: () => makeClient() }, createClient: () => makeClient() };
});

import { app } from "../src/app";

const PROBE = { username: "__ldap_probe", dn: "uid=__ldap_probe,ou=people,dc=test" };

beforeEach(() => {
  state.entries = [
    {
      objectName: PROBE.dn,
      dn: PROBE.dn,
      attributes: [
        { type: "uid", vals: [PROBE.username] },
        { type: "cn", vals: ["探针用户"] },
        { type: "mail", vals: [`${PROBE.username}@corp.example`] },
      ],
    },
  ];
  state.userBindShouldFail = false;
  state.bindCalls = [];
});

afterAll(async () => {
  await db.delete(users).where(eq(users.username, PROBE.username));
  await pool.end();
});

describe("POST /api/auth/ldap", () => {
  it("① 验证成功 → 200 + Set-Cookie + users 新增", async () => {
    await db.delete(users).where(eq(users.username, PROBE.username));
    const res = await app.request("/api/auth/ldap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: PROBE.username, password: "right-pass" }),
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("velora_session=");
    const body = (await res.json()) as { id: number; displayName: string };
    const [row] = await db.select().from(users).where(eq(users.username, PROBE.username));
    expect(row).toBeTruthy();
    expect(row.id).toBe(body.id);
    expect(row.email).toBe(`${PROBE.username}@corp.example`);
    expect(row.ldapDn).toBe(PROBE.dn);
  });

  it("② 用户 bind 失败 → 401", async () => {
    state.userBindShouldFail = true;
    const res = await app.request("/api/auth/ldap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: PROBE.username, password: "wrong" }),
    });
    expect(res.status).toBe(401);
  });

  it("③ 同 username 已存在 → 复用更新不重复建行", async () => {
    await db.delete(users).where(eq(users.username, PROBE.username));
    const [first] = await db
      .insert(users)
      .values({ username: PROBE.username, email: "old@test", displayName: "旧名字" });
    const res = await app.request("/api/auth/ldap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: PROBE.username, password: "right-pass" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: number };
    expect(body.id).toBe(first.insertId);
    const all = await db.select().from(users).where(eq(users.username, PROBE.username));
    expect(all.length).toBe(1);
    expect(all[0].displayName).toBe("探针用户");
  });
});
