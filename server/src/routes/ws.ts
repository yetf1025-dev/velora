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
import { broadcast, broadcastPresence, colorForUser, joinRoom, leaveRoom } from "../lib/wsHub";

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
  if (!role) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  const [user] = await db.select().from(users).where(eq(users.id, uid));
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = joinRoom(docId, {
      userId: uid,
      displayName: user?.displayName ?? `user${uid}`,
      color: colorForUser(uid),
      ws,
    });
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(String(data)) as { t: string; blockId?: string };
        handleLockMessage(docId, conn, msg);
      } catch {
        // 非 JSON 消息忽略
      }
    });
    ws.on("close", () => {
      releaseAllOfConn(docId, conn.connId);
      leaveRoom(docId, conn.connId);
      broadcastPresence(docId);
      broadcastLockStateSafe(docId);
    });
    broadcastPresence(docId);
    ws.send(JSON.stringify(lockStatePayload(docId)));
  });
}

import { users } from "../schema";

function broadcastLockStateSafe(docId: number): void {
  broadcast(docId, lockStatePayload(docId));
}
