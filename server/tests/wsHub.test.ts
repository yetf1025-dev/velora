/**
 * Task 15:ws 房间与 presence。
 * ① 无 cookie upgrade → 401 拒绝;② join → 房间内广播 presence;③ 对端 close → presence 更新。
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { startServer } from "../src/index";
import type { Server } from "node:http";

import { docCollaborators, documents, users } from "../src/schema";

const PORT = 3199;
let server: Server;
const P = {
  owner: { username: "__ws_owner", email: "__ws_owner@test", displayName: "WS用户" },
  peer: { username: "__ws_peer", email: "__ws_peer@test", displayName: "同伴" },
  guest: { username: "__ws_guest", email: "__ws_guest@test", displayName: "链接访客" },
};
let uid = 0;
let peerUid = 0;
let guestUid = 0;
let docId = 0;

beforeAll(async () => {
  server = startServer(PORT) as unknown as Server;
  // 清上轮残留:按外键顺序先子后父(评论/协作/文档关联 __ws_% 用户)
  await db.execute(sql`DELETE cm FROM comments cm JOIN users u ON cm.user_id=u.id WHERE u.username LIKE '__ws_%'`);
  await db.execute(sql`DELETE s FROM doc_stars s JOIN users u ON s.user_id=u.id WHERE u.username LIKE '__ws_%'`);
  await db.execute(sql`DELETE c2 FROM doc_collaborators c2 JOIN users u ON c2.user_id=u.id WHERE u.username LIKE '__ws_%'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id=d.id JOIN users u ON d.owner_id=u.id WHERE u.username LIKE '__ws_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id=u.id WHERE u.username LIKE '__ws_%'`);
  await db.delete(users).where(eq(users.username, P.owner.username));
  const [u] = await db.insert(users).values(P.owner);
  uid = u.insertId;
    await db.delete(users).where(eq(users.username, P.peer.username));
  const [u2] = await db.insert(users).values(P.peer);
  peerUid = u2.insertId;
  const [u3] = await db.insert(users).values(P.guest);
  guestUid = u3.insertId;
  const [d] = await db.insert(documents).values({ title: "ws", ownerId: uid, contentMd: "# x" });
  docId = d.insertId;
  await db.insert(docCollaborators).values({ docId, userId: uid, role: "owner" });
  await db.insert(docCollaborators).values({ docId, userId: peerUid, role: "editor" });
});

afterAll(async () => {
  await db.execute(sql`DELETE FROM comments WHERE doc_id = ${docId}`);
  await db.delete(docCollaborators).where(eq(docCollaborators.docId, docId));
  await db.delete(documents).where(eq(documents.id, docId));
  await db.delete(users).where(eq(users.id, uid));
  await db.delete(users).where(eq(users.id, peerUid));
  await db.delete(users).where(eq(users.id, guestUid));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

type WsClient = {
  ws: WebSocket;
  closeCode: number | null;
  opened: boolean;
  messages: { t: string; [k: string]: unknown }[];
  waiters: { type: string; resolve: (m: { t: string; [k: string]: unknown }) => void }[];
};

/** 低层直连:全程缓冲消息(presence 可能在 open 前广播) */
function connectRaw(token: string | null): Promise<WsClient> {
  return new Promise((resolve) => {
    const client: WsClient = {
      ws: null as unknown as WebSocket,
      closeCode: null,
      opened: false,
      messages: [],
      waiters: [],
    };
    const ws = new WebSocket(`ws://localhost:${PORT}/api/ws?docId=${docId}`, {
      headers: token ? { Cookie: `velora_session=${token}` } : {},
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
    ws.on("close", (code) => {
      client.closeCode = code;
      if (!client.opened) resolve(client);
    });
    ws.on("error", () => {
      /* close 会跟 */
    });
    ws.on("open", () => {
      client.opened = true;
      resolve(client);
    });
  });
}

/** 等待某类型消息(先查缓冲) */
function waitFor<T = { t: string; [k: string]: unknown }>(client: WsClient, type: string, timeoutMs = 3000): Promise<T> {
  const buffered = client.messages.find((m) => m.t === type);
  if (buffered) {
    client.messages = client.messages.filter((m) => m !== buffered);
    return Promise.resolve(buffered as T);
  }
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

describe("ws 房间", () => {
  it("① 无 cookie upgrade → 拒绝(非 open)", async () => {
    const r = await connectRaw(null);
    expect(r.opened).toBe(false);
  });

  it("② join → 自己也收到 presence(含自己)", async () => {
    const client = await connectRaw(await createSessionToken(uid));
    const presence = await waitFor<{ users: { userId: number }[] }>(client, "presence");
    expect(presence.users.map((u) => u.userId)).toContain(uid);
    client.ws.close();
  });

  it("③ 对端 close → 另一端收到 presence 移除", async () => {
    const a = await connectRaw(await createSessionToken(uid));
    await waitFor(a, "presence");
    const b = await connectRaw(await createSessionToken(peerUid));
    await waitFor(b, "presence");
    b.ws.close();
    // 在途消息时序不定,轮询直到 presence 不含对端(TCP 时序稳健)
    const deadline = Date.now() + 3000;
    let gone = false;
    while (Date.now() < deadline) {
      const m = a.messages.find((x) => x.t === "presence");
      if (m) {
        a.messages = a.messages.filter((x) => x !== m);
        const userIds = (m as unknown as { users: { userId: number }[] }).users.map((u) => u.userId);
        if (!userIds.includes(peerUid)) {
          gone = true;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(gone, "超时:未收到对端移除的 presence").toBe(true);
    a.ws.close();
  });

  it("④ 链接分享(read)访问者可入房并实时收评论广播;锁消息被忽略", async () => {
    // 打开链接分享
    await db.update(documents).set({ linkShare: "read" }).where(eq(documents.id, docId));
    const guest = await connectRaw(await createSessionToken(guestUid));
    expect(guest.opened).toBe(true);
    await waitFor(guest, "presence");

    // 协作者发评论 → 广播 commentAdded,访客实时收到
    const author = await connectRaw(await createSessionToken(uid));
    await waitFor(author, "presence");
    const res = await fetch(`http://localhost:${PORT}/api/docs/${docId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `velora_session=${await createSessionToken(uid)}` },
      body: JSON.stringify({ body: "访客应实时收到", anchor: { quote: "x", prefix: "", suffix: "" } }),
    });
    expect(res.status).toBe(200);
    const added = await waitFor<{ comment: { body: string } }>(guest, "commentAdded");
    expect(added.comment.body).toBe("访客应实时收到");

    // 只读连接发 lock → 不产生 lockOk,锁状态不广播变化
    guest.ws.send(JSON.stringify({ t: "lock", blockId: "b1" }));
    let lockDenied = true;
    try {
      await waitFor(guest, "lockOk", 500);
      lockDenied = false;
    } catch { /* 超时即未获锁 ✓ */ }
    expect(lockDenied).toBe(true);

    guest.ws.close();
    author.ws.close();
    // 关闭分享 → 新连接被拒
    await db.update(documents).set({ linkShare: "none" }).where(eq(documents.id, docId));
    const rejected = await connectRaw(await createSessionToken(guestUid));
    expect(rejected.opened).toBe(false);
  });
});
