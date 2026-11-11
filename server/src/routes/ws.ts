/**
 * WebSocket 升级路由:/api/ws?docId=N,cookie 鉴权 + 权限校验(reader 及以上)。
 * noServer 模式:由启动入口把 upgrade 事件路由到这里。
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { eq } from "drizzle-orm";
import { db } from "../lib/db";
import { verifySession } from "../lib/session";
import { roleOf } from "../lib/perm";
import { handleLockMessage, lockStatePayload, releaseAllOfConn } from "../lib/locks";
import { handleCursorLeave, handleCursorMessage } from "../lib/cursorRelay";
import { broadcast, broadcastPresence, colorForUser, joinRoom, joinUserRoom, leaveRoom, leaveUserRoom } from "../lib/wsHub";

export const wss = new WebSocketServer({ noServer: true });

function parseSessionCookie(req: IncomingMessage): string {
  const cookie = req.headers.cookie ?? "";
  for (const part of cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "velora_session") return rest.join("=");
  }
  return "";
}

export async function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  const url = new URL(req.url ?? "/", "http://local");
  if (url.pathname !== "/api/ws") {
    socket.destroy();
    return;
  }
  // 桌面端走 ?token= query(浏览器 WebSocket 无法设 header);Web 同源走 cookie
  const urlToken = url.searchParams.get("token") ?? "";
  const rawToken = urlToken || parseSessionCookie(req);
  const uid = await verifySession(rawToken);
  const docId = Number(url.searchParams.get("docId"));
  if (uid == null || !Number.isInteger(docId)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  const role = await roleOf(uid, docId);
  // 链接分享(read)访问者也可入房:实时收评论/文档更新,但连接标记只读(锁消息被忽略)
  let readOnly = false;
  if (!role) {
    const [doc] = await db
      .select({ linkShare: documents.linkShare })
      .from(documents)
      .where(eq(documents.id, docId));
    if (doc?.linkShare !== "read") {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    readOnly = true;
  }
  const [user] = await db.select().from(users).where(eq(users.id, uid));
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = joinRoom(docId, {
      userId: uid,
      displayName: user?.displayName ?? `user${uid}`,
      color: colorForUser(uid),
      ws,
      readOnly,
    });
    // 用户级房间:文档列表变更通知(与文档房间独立,断开时一并退出)
    joinUserRoom(uid, conn);
    console.log(`[ws] join doc=${docId} user=${user?.displayName ?? uid}(${uid}) ro=${readOnly} conn=${conn.connId}`);
    const joinedAt = Date.now();
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(String(data)) as { t: string; blockId?: string; pos?: number };
        // 光标是高频消息,与锁分派分开:锁处理里没有 cursor 分支,统一进来会白白走一遍 switch
        if (msg.t === "cursor") handleCursorMessage(docId, conn, msg);
        else handleLockMessage(docId, conn, msg);
      } catch {
        // 非 JSON 消息忽略
      }
    });
    ws.on("error", (err) => {
      console.log(`[ws] error doc=${docId} user=${uid} conn=${conn.connId}: ${err.message}`);
    });
    ws.on("close", (code, reason) => {
      console.log(`[ws] close doc=${docId} user=${uid} conn=${conn.connId} code=${code} reason=${reason?.toString?.() ?? ""} aliveMs=${Date.now() - joinedAt}`);
      releaseAllOfConn(docId, conn.connId);
      handleCursorLeave(docId, conn.connId);
      leaveRoom(docId, conn.connId);
      leaveUserRoom(uid, conn);
      broadcastPresence(docId);
      broadcastLockStateSafe(docId);
    });
    broadcastPresence(docId);
    ws.send(JSON.stringify(lockStatePayload(docId)));
  });
}

import { documents, users } from "../schema";

function broadcastLockStateSafe(docId: number): void {
  broadcast(docId, lockStatePayload(docId));
}
