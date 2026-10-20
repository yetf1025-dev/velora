/**
 * Task 17:提交 → 整篇广播。
 * 双客户端在房间,A HTTP 提交 → B 收 docUpdated(version+1,内容一致);reader 无写权限。
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { app } from "../src/app";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { startServer } from "../src/index";
import { docCollaborators, docRevisions, documents, users } from "../src/schema";

const PORT = 3207;
let server: ReturnType<typeof startServer>;
const P = {
  a: { username: "__bcast_a", email: "__bcast_a@test", displayName: "播A" },
  b: { username: "__bcast_b", email: "__bcast_b@test", displayName: "播B" },
};
let uidA = 0;
let uidB = 0;
let cookieA = "";
let cookieB = "";
let docId = 0;

type WsClient = {
  ws: WebSocket;
  messages: { t: string; [k: string]: unknown }[];
  waiters: { type: string; resolve: (m: { t: string; [k: string]: unknown }) => void }[];
};

function connect(token: string): Promise<WsClient> {
  return new Promise((resolve) => {
    const client: WsClient = { ws: null as unknown as WebSocket, messages: [], waiters: [] };
    const ws = new WebSocket(`ws://localhost:${PORT}/api/ws?docId=${docId}`, {
      headers: { Cookie: token },
    });
    client.ws = ws;
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data)) as { t: string; [k: string]: unknown };
      const waiter = client.waiters.find((w) => w.type === msg.t);
      if (waiter) {
        client.waiters = client.waiters.filter((w) => w !== waiter);
        waiter.resolve(msg);
      } else {
        client.messages.push(msg);
      }
    });
    ws.on("open", () => resolve(client));
    ws.on("error", () => {});
  });
}

function take<T = { t: string; [k: string]: unknown }>(client: WsClient, type: string, timeoutMs = 3000): Promise<T> {
  const i = client.messages.findIndex((m) => m.t === type);
  if (i >= 0) return Promise.resolve(client.messages.splice(i, 1)[0] as T);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待 ${type} 超时`)), timeoutMs);
    client.waiters.push({
      type,
      resolve: (m) => {
        clearTimeout(timer);
        resolve(m as T);
      },
    });
  });
}

beforeAll(async () => {
  server = startServer(PORT);
  for (const key of Object.keys(P) as (keyof typeof P)[]) {
    await db.delete(users).where(eq(users.username, P[key].username));
  }
  const [ua] = await db.insert(users).values(P.a);
  uidA = ua.insertId;
  cookieA = `velora_session=${await createSessionToken(uidA)}`;
  const [ub] = await db.insert(users).values(P.b);
  uidB = ub.insertId;
  cookieB = `velora_session=${await createSessionToken(uidB)}`;
  const [d] = await db.insert(documents).values({ title: "bcast", ownerId: uidA, contentMd: "# v1" });
  docId = d.insertId;
  // v1 快照(与生产 POST /docs 一致:合并基线)
  await db.insert(docRevisions).values({ docId, version: 1, contentMd: "# v1", userId: uidA });
  await db.insert(docCollaborators).values({ docId, userId: uidA, role: "owner" });
  await db.insert(docCollaborators).values({ docId, userId: uidB, role: "editor" });
});

afterAll(async () => {
  await db.delete(docCollaborators).where(eq(docCollaborators.docId, docId));
  await db.delete(documents).where(eq(documents.id, docId));
  await db.delete(users).where(eq(users.id, uidA));
  await db.delete(users).where(eq(users.id, uidB));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("提交整篇广播", () => {
  it("① A 提交 → B 收 docUpdated(version+1,内容一致)", async () => {
    const a = await connect(cookieA);
    const b = await connect(cookieB);
    await take(a, "lockState");
    await take(b, "lockState");

    const res = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# v2\n\nA 的修改。" }),
    });
    expect(res.status).toBe(200);

    const msg = await take<{ version: number; contentMd: string; by: { userId: number } }>(b, "docUpdated");
    expect(msg.version).toBe(2);
    expect(msg.contentMd).toContain("A 的修改");
    expect(msg.by.userId).toBe(uidA);
    a.ws.close();
    b.ws.close();
  });

  it("② 过期基线提交 → 三方合并 200 并广播合并结果(同块冲突保云端)", async () => {
    const a = await connect(cookieA);
    await take(a, "lockState");
    const res = await app.request(`/api/docs/${docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ baseVersion: 1, contentMd: "# 过期" }),
    });
    expect(res.status).toBe(200);
    const merged = (await res.json()) as { version: number; merged: boolean; contentMd: string };
    expect(merged.merged).toBe(true);
    expect(merged.version).toBe(3);
    // 广播的是合并后的内容(同块冲突保云端 = v2 内容)
    const msg = await take<{ version: number; contentMd: string }>(a, "docUpdated");
    expect(msg.version).toBe(3);
    expect(msg.contentMd).toContain("A 的修改");
    expect(msg.contentMd).not.toContain("过期");
    a.ws.close();
  });
});
