/**
 * Task 16:段落锁协议(真实 ws 双客户端,TTL 注入 500ms)。
 * ① A lock b1 → lockOk;B lock b1 → lockBusy{holder}
 * ② A unlock → B 可得
 * ③ A 断连 → B 收 lockState 不含 b1
 * ④ 心跳续期:短 TTL 下持续 hb 锁不过期
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { lockConfig } from "../src/lib/locks";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { startServer } from "../src/index";
import { docCollaborators, documents, users } from "../src/schema";

const PORT = 3203;
let server: ReturnType<typeof startServer>;
const P = {
  a: { username: "__lock_a", email: "__lock_a@test", displayName: "锁A" },
  b: { username: "__lock_b", email: "__lock_b@test", displayName: "锁B" },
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
    // token 形参接收完整 Cookie 值(调用方传 cookieA/cookieB,已含 velora_session= 前缀)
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
    ws.on("error", (e) => console.log("WS_ERR=" + (e as Error).message));
    ws.on("unexpected-response", (_r, res) => {
      console.log("WS_UNEXPECTED=" + res.statusCode);
      resolve(client);
    });
    ws.on("open", () => resolve(client));
  });
}

function take<T = { t: string; [k: string]: unknown }>(client: WsClient, type: string, timeoutMs = 2000): Promise<T> {
  const i = client.messages.findIndex((m) => m.t === type);
  if (i >= 0) return Promise.resolve(client.messages.splice(i, 1)[0] as T);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待 ${type} 超时`)), timeoutMs);
    client.waiters.push({
      type,
      resolve: (m: { t: string }) => {
        clearTimeout(timer);
        resolve(m as T);
      },
    });
  });
}

function send(client: WsClient, msg: object): void {
  client.ws.send(JSON.stringify(msg));
}

function sendAndWait(client: WsClient, msg: object, waitType: string): Promise<unknown> {
  send(client, msg);
  return take(client, waitType);
}

beforeAll(async () => {
  lockConfig.ttlMs = 500; // 测试注入短 TTL
  lockConfig.sweepIntervalMs = 100;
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
  const [d] = await db.insert(documents).values({ title: "lock", ownerId: uidA, contentMd: "# x" });
  docId = d.insertId;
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

describe("段落锁协议", () => {
  it("① A lock → lockOk;B lock 同块 → lockBusy 带持有者", async () => {
    const a = await connect(cookieA);
    const b = await connect(cookieB);
    await take(a, "lockState"); // join 初始锁表
    await take(b, "lockState");
    const ok = (await sendAndWait(a, { t: "lock", blockId: "b1" }, "lockOk")) as { blockId: string };
    expect(ok.blockId).toBe("b1");
    const busy = (await sendAndWait(b, { t: "lock", blockId: "b1" }, "lockBusy")) as {
      holder: { userId: number; displayName: string };
    };
    expect(busy.holder.userId).toBe(uidA);
    expect(busy.holder.displayName).toBe("锁A");
    a.ws.close();
    b.ws.close();
  });

  it("② A unlock → B 可得锁", async () => {
    const a = await connect(cookieA);
    const b = await connect(cookieB);
    await take(a, "lockState");
    await take(b, "lockState");
    await sendAndWait(a, { t: "lock", blockId: "b2" }, "lockOk");
    send(a, { t: "unlock", blockId: "b2" });
    // 等 B 看到 lockState 更新(b2 不在)后拿锁
    await new Promise((r) => setTimeout(r, 100));
    const ok = (await sendAndWait(b, { t: "lock", blockId: "b2" }, "lockOk")) as { blockId: string };
    expect(ok.blockId).toBe("b2");
    a.ws.close();
    b.ws.close();
  });

  it("③ A 断连 → 锁释放,B 的 lockState 不含该块", async () => {
    const a = await connect(cookieA);
    const b = await connect(cookieB);
    await take(a, "lockState");
    await take(b, "lockState");
    await sendAndWait(a, { t: "lock", blockId: "b3" }, "lockOk");
    const a2 = a;
    a2.ws.close();
    // 轮询 B 的 lockState 直到不含 b3(TCP 时序)
    const deadline = Date.now() + 3000;
    let released = false;
    while (Date.now() < deadline) {
      const ls = await take<{ locks: { blockId: string }[] }>(b, "lockState", 500).catch(() => null);
      if (ls && !ls.locks.some((l) => l.blockId === "b3")) {
        released = true;
        break;
      }
    }
    expect(released, "超时:锁未随断连释放").toBe(true);
    b.ws.close();
  });

  it("④ 心跳续期:短 TTL 下持续 hb 锁不过期", async () => {
    const a = await connect(cookieA);
    await take(a, "lockState");
    await sendAndWait(a, { t: "lock", blockId: "b4" }, "lockOk");
    // 1.5s(3 倍 TTL)持续心跳;然后解开 B 观察锁仍在(B 拿锁会得到 lockBusy)
    const hb = setInterval(() => send(a, { t: "hb" }), 150);
    await new Promise((r) => setTimeout(r, 1500));
    clearInterval(hb);
    const b = await connect(cookieB);
    await take(b, "lockState");
    const busy = (await sendAndWait(b, { t: "lock", blockId: "b4" }, "lockBusy").catch(() => null)) as {
      holder?: { userId: number };
    } | null;
    expect(busy, "心跳保活下锁不应过期(B 应拿不到)").not.toBeNull();
    expect(busy?.holder?.userId).toBe(uidA);
    a.ws.close();
    b.ws.close();
  });
});
