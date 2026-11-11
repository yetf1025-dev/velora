/**
 * 段落锁(AD-06,内存态):
 * - 锁表:docId → blockId → {userId, displayName, color, connId, expiresAt}
 * - TTL 保活:心跳续期;超时扫描释放;断连立即释放该连接全部锁
 * - 服务重启锁清空(符合内部工具无高可用要求)
 */
import type { WebSocket } from "ws";
import { broadcast, type ConnMeta } from "./wsHub";

export const lockConfig = { ttlMs: 30_000, sweepIntervalMs: 10_000 };

type LockEntry = {
  userId: number;
  displayName: string;
  color: string;
  connId: string;
  expiresAt: number;
};

const locks = new Map<number, Map<string, LockEntry>>();

export function lockStatePayload(docId: number): {
  t: "lockState";
  locks: { blockId: string; userId: number; displayName: string; color: string }[];
} {
  const table = locks.get(docId);
  const now = Date.now();
  const list: { blockId: string; userId: number; displayName: string; color: string }[] = [];
  if (table) {
    for (const [blockId, entry] of table) {
      if (entry.expiresAt > now) {
        list.push({ blockId, userId: entry.userId, displayName: entry.displayName, color: entry.color });
      }
    }
  }
  return { t: "lockState", locks: list };
}

function broadcastLockState(docId: number): void {
  broadcast(docId, lockStatePayload(docId));
}

export function tryLock(docId: number, conn: ConnMeta, blockId: string): {
  ok: boolean;
  holder?: { userId: number; displayName: string; color: string };
} {
  let table = locks.get(docId);
  if (!table) {
    table = new Map();
    locks.set(docId, table);
  }
  const existing = table.get(blockId);
  const now = Date.now();
  if (existing && existing.expiresAt > now && existing.connId !== conn.connId) {
    return {
      ok: false,
      holder: { userId: existing.userId, displayName: existing.displayName, color: existing.color },
    };
  }
  // 一把锁配一个人:取新锁时先释放该连接在本文档内的其他锁。
  // 客户端会在转移时显式发 unlock,这里是服务端兜底 —— 网络乱序或客户端
  // 漏发时,旧块不会一直显示「某某编辑中」(心跳会给该连接全部锁续期)。
  for (const [otherId, entry] of table) {
    if (otherId !== blockId && entry.connId === conn.connId) table.delete(otherId);
  }
  table.set(blockId, {
    userId: conn.userId,
    displayName: conn.displayName,
    color: conn.color,
    connId: conn.connId,
    expiresAt: now + lockConfig.ttlMs,
  });
  return { ok: true };
}

export function unlock(docId: number, connId: string, blockId: string): boolean {
  const table = locks.get(docId);
  if (!table) return false;
  const entry = table.get(blockId);
  if (!entry || entry.connId !== connId) return false;
  table.delete(blockId);
  return true;
}

/** 释放某连接在文档内的全部锁 */
export function releaseAllOfConn(docId: number, connId: string): void {
  const table = locks.get(docId);
  if (!table) return;
  for (const [blockId, entry] of table) {
    if (entry.connId === connId) table.delete(blockId);
  }
}

/** 周期清理:过期锁移除并广播(在 startServer 时启动,避免测试无谓定时器则由 config 控制) */
let sweeperStarted = false;
export function startLockSweeper(): void {
  if (sweeperStarted) return;
  sweeperStarted = true;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const docId of [...locks.keys()]) {
      const table = locks.get(docId);
      if (!table) continue;
      let changed = false;
      for (const [blockId, entry] of table) {
        if (entry.expiresAt <= now) {
          table.delete(blockId);
          changed = true;
        }
      }
      if (table.size === 0) locks.delete(docId);
      if (changed) broadcastLockState(docId);
    }
  }, lockConfig.sweepIntervalMs);
  timer.unref();
}

export type WsConn = { meta: ConnMeta; ws: WebSocket };

/** ws 消息分发:lock/unlock/hb(docId, conn 由调用方持有) */
export function handleLockMessage(docId: number, conn: ConnMeta, msg: { t: string; blockId?: string }): void {
  switch (msg.t) {
    case "lock": {
      if (conn.readOnly) return;
      if (!msg.blockId) return;
      const r = tryLock(docId, conn, msg.blockId);
      if (r.ok) {
        conn.ws.send(JSON.stringify({ t: "lockOk", blockId: msg.blockId }));
        broadcastLockState(docId);
        // 锁链路此前完全静默,断链时无从察觉(Web 端漏调用取锁,线上表现为
        // 「只看得到光标、看不到虚线框」)。保留这一行便于线上核对。
        console.log(`[lock] acquire doc=${docId} block=${msg.blockId} by=${conn.displayName}(${conn.userId})`);
      } else {
        conn.ws.send(JSON.stringify({ t: "lockBusy", blockId: msg.blockId, holder: r.holder }));
        console.log(`[lock] busy doc=${docId} block=${msg.blockId} want=${conn.displayName} holder=${r.holder?.displayName}`);
      }
      return;
    }
    case "unlock": {
      if (conn.readOnly) return;
      if (!msg.blockId) return;
      if (unlock(docId, conn.connId, msg.blockId)) broadcastLockState(docId);
      return;
    }
    case "hb": {
      // 心跳:续期该连接的锁(每连接最多一把,见 tryLock);回 pong 确认链路双向通
      conn.ws.send(JSON.stringify({ t: "pong" }));
      const table = locks.get(docId);
      if (!table) return;
      const now = Date.now();
      for (const entry of table.values()) {
        if (entry.connId === conn.connId) entry.expiresAt = now + lockConfig.ttlMs;
      }
      return;
    }
    default:
      return;
  }
}
