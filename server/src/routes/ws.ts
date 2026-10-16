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
import { broadcastPresence, colorForUser, joinRoom, leaveRoom } from "../lib/wsHub";

export const wss = new WebSocketServer({ noServer: true });

function parseSessionCookie(req: IncomingMessage): string {
  const cookie = req.headers.cookie ?? "";
  const m = cookie.match(new RegExp(`${"velora_session"}=([^;]+)`));
  return m?.[1] ?? "";
}

export async function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  const url = new URL(req.url ?? "/", "http://local");
  if (url.pathname !== "/api/ws") {
    socket.destroy();
    return;
  }
  const uid = await verifySession(parseSessionCookie(req));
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
    console.log('WS_JOIN doc=' + docId + ' uid=' + uid);
    const conn = joinRoom(docId, {
      userId: uid,
      displayName: user?.displayName ?? `user${uid}`,
      color: colorForUser(uid),
      ws,
    });
    ws.on("close", () => {
      console.log('WS_LEAVE doc=' + docId + ' uid=' + uid);
      leaveRoom(docId, conn.connId);
      broadcastPresence(docId);
    });
    broadcastPresence(docId);
  });
}

import { users } from "../schema";
