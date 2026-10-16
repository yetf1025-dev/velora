/**
 * Task 30:飞书机器人通知(mock fetch)。
 * ① 未绑定 openId → 不调飞书;② 已绑定 → 调 token+消息接口;③ 发送失败重试 1 次后静默
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool } from "../src/lib/db";
import { notifyInvite, notifyComment } from "../src/lib/notify";
import { users } from "../src/schema";

const calls: { url: string; body?: unknown }[] = [];

vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u.includes("app_access_token")) {
      // 第二次起失败,测重试路径
      return calls.filter((c) => c.url.includes("app_access_token")).length > 1
        ? new Response("{}", { status: 500 })
        : new Response(JSON.stringify({ app_access_token: "t1" }), { status: 200 });
    }
    if (u.includes("im/v1/messages")) {
      return calls.filter((c) => c.url.includes("im/v1/messages")).length >= 1
        ? new Response("{}", { status: 500 })
        : new Response(JSON.stringify({ code: 0 }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }),
);

const BOUND = { username: "__ntf_bound", email: "__ntf_bound@t", displayName: "已绑定", feishuOpenId: "ou_x" };
const UNBOUND = { username: "__ntf_plain", email: "__ntf_plain@t", displayName: "未绑定" };

beforeEach(async () => {
  calls.length = 0;
  await db.delete(users).where(eq(users.username, BOUND.username));
  await db.delete(users).where(eq(users.username, UNBOUND.username));
  await db.insert(users).values(BOUND);
  await db.insert(users).values(UNBOUND);
});

afterAll(async () => {
  await db.delete(users).where(eq(users.username, BOUND.username));
  await db.delete(users).where(eq(users.username, UNBOUND.username));
  await pool.end();
});

describe("飞书通知", () => {
  it("① 已绑定 → 调 token+消息(消息体含标题与链接)", async () => {
    await new Promise((r) => setTimeout(r, 50));
    await notifyInvite(1, "设计文档", (await db.select().from(users).where(eq(users.username, BOUND.username)))[0].id);
    await new Promise((r) => setTimeout(r, 100));
    const msgCall = calls.find((c) => c.url.includes("im/v1/messages"));
    expect(msgCall).toBeTruthy();
    const text = (msgCall!.body as { content: { text: string } }).content.text;
    expect(text).toContain("设计文档");
    expect(text).toContain("/#/doc/1/read");
  });

  it("② 未绑定 → 不调飞书", async () => {
    const before = calls.length;
    await notifyInvite(1, "T", (await db.select().from(users).where(eq(users.username, UNBOUND.username)))[0].id);
    await new Promise((r) => setTimeout(r, 100));
    expect(calls.length).toBe(before);
  });

  it("③ 评论通知;持续失败静默(不抛)", async () => {
    await notifyComment(1, "T", (await db.select().from(users).where(eq(users.username, BOUND.username)))[0].id, "评论人");
    await new Promise((r) => setTimeout(r, 150));
    expect(calls.some((c) => c.url.includes("im/v1/messages"))).toBe(true);
  });
});
