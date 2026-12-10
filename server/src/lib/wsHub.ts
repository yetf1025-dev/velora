/**
 * WebSocket Hub:房间管理 + presence。
 * - rooms: docId → connId → 连接上下文(用户/颜色)
 * - 颜色按 userId hash 从 8 色板取,用于段落锁高亮的署名配色
 * - 断连自动出房并广播 presence
 */
import type { WebSocket } from "ws";

export type ConnMeta = {
  connId: string;
  userId: number;
  displayName: string;
  color: string;
  ws: WebSocket;
  /** 链接分享访问者:只收广播(评论/文档更新),锁消息一律忽略 */
  readOnly?: boolean;
};

export const USER_COLORS = [
  "#e5484d", "#30a46c", "#0091ff", "#9d5bd2",
  "#f76b15", "#e2c003", "#12a594", "#e93d82",
];

export function colorForUser(userId: number): string {
  let h = 0;
  const s = String(userId);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return USER_COLORS[h % USER_COLORS.length];
}

const rooms = new Map<number, Map<string, ConnMeta>>();
let connSeq = 0;

export function roomPeers(docId: number): ConnMeta[] {
  return [...(rooms.get(docId)?.values() ?? [])];
}

export function joinRoom(docId: number, meta: Omit<ConnMeta, "connId">): ConnMeta {
  connSeq += 1;
  const conn: ConnMeta = { ...meta, connId: `c${connSeq}` };
  let room = rooms.get(docId);
  if (!room) {
    room = new Map();
    rooms.set(docId, room);
  }
  room.set(conn.connId, conn);
  return conn;
}

export function leaveRoom(docId: number, connId: string): ConnMeta | null {
  const room = rooms.get(docId);
  if (!room) return null;
  const conn = room.get(connId) ?? null;
  room.delete(connId);
  if (room.size === 0) rooms.delete(docId);
  return conn;
}

export function broadcast(docId: number, payload: unknown, excludeConnId?: string): void {
  const data = JSON.stringify(payload);
  for (const conn of roomPeers(docId)) {
    if (conn.connId !== excludeConnId && conn.ws.readyState === conn.ws.OPEN) {
      conn.ws.send(data);
    }
  }
}

/* ── 用户级房间:文档列表变更通知 ─────────────────────────────
   文档的增/删/移/改名不是「某篇文档内部」的事件,而是「某个用户的列表变了」。
   按用户订阅:同一用户开多个标签页都能收到,且不会把别人的私有文档变化推给他。 */

const userRooms = new Map<number, Set<ConnMeta>>();

/** 文档列表变更事件的种类。accessRequest / accessApproved / accessRejected:
 *  个人文档的「申请编辑权限」有变化(有人申请 / 申请被同意 / 申请被拒绝) */
export type DocsChangedKind = "created" | "deleted" | "moved" | "renamed" | "accessRequest" | "accessApproved" | "accessRejected";
export type DocsChangedPayload = {
  kind: DocsChangedKind;
  docId: number;
  title?: string;
  /** 操作人(创建者 / 处理申请的人) */
  by?: string;
  /** 申请人(accessApproved / accessRejected):收到的人据此分辨"是我的申请被处理了"还是"我管理的文档有申请被处理了" */
  userId?: number;
};

export function joinUserRoom(userId: number, meta: ConnMeta): void {
  let set = userRooms.get(userId);
  if (!set) {
    set = new Set();
    userRooms.set(userId, set);
  }
  set.add(meta);
}

export function leaveUserRoom(userId: number, meta: ConnMeta): void {
  const set = userRooms.get(userId);
  if (!set) return;
  set.delete(meta);
  if (set.size === 0) userRooms.delete(userId);
}

/** 通知某用户的全部连接:文档列表变了(前端据此刷新侧栏 + 弹提示) */
export function notifyUserDocsChanged(
  userId: number,
  payload: DocsChangedPayload,
): void {
  const set = userRooms.get(userId);
  if (!set) return;
  const data = JSON.stringify({ t: "docsChanged", ...payload });
  for (const conn of set) {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(data);
  }
}

/** 文档所有者 + 全部协作者都要收到列表变化 */
export function notifyDocsChanged(
  userIds: number[],
  payload: DocsChangedPayload,
): void {
  for (const id of new Set(userIds)) notifyUserDocsChanged(id, payload);
}

export function broadcastPresence(docId: number): void {
  broadcast(docId, {
    t: "presence",
    users: roomPeers(docId).map((c) => ({
      userId: c.userId,
      displayName: c.displayName,
      color: c.color,
      readOnly: c.readOnly ?? false,
    })),
  });
}
