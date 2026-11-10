/**
 * 协作光标中继(内存态,不落库):
 * - 客户端发 { t: "cursor", pos } → 校验后转成 cursorMoved 广播给同房间其他人
 * - 只转发,不做位置变换(双方版本不一致时位置略有偏差,可接受)
 * - 节流在服务端也做一层:同一连接 40ms 内多次上报只保留最后一次,
 *   防止高频输入把广播打爆(客户端另有节流,这里是兜底)
 */
import { broadcast, type ConnMeta } from "./wsHub";

/** 位置上限兜底:防止异常客户端发超大值 */
const MAX_POS = 10_000_000;
/** 每连接最小上报间隔 */
const MIN_INTERVAL_MS = 40;

const lastSentAt = new Map<string, number>();

export function handleCursorMessage(
  docId: number,
  conn: ConnMeta,
  msg: { t: string; pos?: number },
): void {
  if (msg.t !== "cursor") return;
  // 只读访问者也能显示光标?不:其编辑器不可编辑,光标无意义且徒增广播
  if (conn.readOnly) return;
  const pos = Number(msg.pos);
  if (!Number.isFinite(pos) || pos < 0 || pos > MAX_POS) return;

  const key = `${docId}:${conn.connId}`;
  const now = Date.now();
  const last = lastSentAt.get(key) ?? 0;
  if (now - last < MIN_INTERVAL_MS) return;
  lastSentAt.set(key, now);

  broadcast(
    docId,
    {
      t: "cursorMoved",
      connId: conn.connId,
      userId: conn.userId,
      displayName: conn.displayName,
      color: conn.color,
      pos: Math.round(pos),
    },
    conn.connId,
  );
}

/** 连接离开:清理节流表 + 广播该光标移除 */
export function handleCursorLeave(docId: number, connId: string): void {
  lastSentAt.delete(`${docId}:${connId}`);
  broadcast(docId, { t: "cursorLeft", connId });
}
