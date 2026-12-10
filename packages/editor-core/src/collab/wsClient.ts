/**
 * 环境无关的云端协同 ws 客户端(AD-02/AD-06 客户端侧):
 * - 连接 /api/ws?docId=N(cookie 由浏览器/WebView 握手自动携带)
 * - 心跳保活(10s)、断线指数退避重连(1s→10s)
 * - 段落锁请求(lock/unlock)与 lockOk/lockBusy/lockState 分发
 * - docUpdated 回调 + 提交管道(submit 依赖注入):失败进 pendingEdits,重连后自动重试
 * 环境无关:仅依赖标准 WebSocket 与注入的提交函数,桌面/Web 共用。
 */
export type LockHolder = { userId: number; displayName: string; color: string };
export type PresenceUser = { userId: number; displayName: string; color: string; readOnly: boolean };
export type DocsChangedEvent = {
  /** accessRequest / accessApproved / accessRejected:个人文档的「申请编辑权限」有变化
   *  (有人申请 / 申请被同意 / 申请被拒绝) */
  kind: "created" | "deleted" | "moved" | "renamed" | "accessRequest" | "accessApproved" | "accessRejected";
  docId: number;
  title?: string;
  by?: string;
  /** 申请人(仅申请被同意 / 拒绝时带) */
  userId?: number;
};
export type LockInfo = { blockId: string; userId: number; displayName: string; color: string };

export type WsClientDeps = {
  url: string;
  /** 乐观锁提交;resolve version=成功;reject 带 payload=冲突等 */
  submit: (baseVersion: number, contentMd: string) => Promise<number>;
  getLocalMd: () => string;
  getLocalVersion: () => number;
  onDocUpdated: (contentMd: string, version: number, by: { userId: number; displayName: string }) => void;
  onLockState?: (locks: LockInfo[]) => void;
  onLockResult?: (blockId: string, ok: boolean, holder?: LockHolder) => void;
  onCommentsInvalidated?: () => void;
  onCommentAdded?: (comment: Record<string, unknown>) => void;
  onCommentResolved?: (id: number, resolved: boolean) => void;
  onCommentDeleted?: (ids: number[]) => void;
  onDocRenamed?: (title: string) => void;
  onStatus?: (status: "connecting" | "open" | "closed") => void;
  /** 他人光标移动(协作感知) */
  onCursorMoved?: (c: { connId: string; userId: number; displayName: string; color: string; pos: number }) => void;
  /** 他人光标离开(断连) */
  onCursorLeft?: (connId: string) => void;
  /** 在线成员变化(文档房间 presence) */
  onPresence?: (users: PresenceUser[]) => void;
  /** 文档列表变化(创建/删除/移动/重命名;用户级房间广播) */
  onDocsChanged?: (e: DocsChangedEvent) => void;
  /** 重连基 delay(ms),默认 1000 */
  reconnectBaseMs?: number;
};

type PendingEdit = { contentMd: string; baseVersion: number };

export class CloudWsClient {
  private ws: WebSocket | null = null;
  private hbTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private closedByUser = false;
  private pending: PendingEdit | null = null;
  private lastCursorAt = 0;
  private cursorTrailing: number | null = null;
  private cursorFlushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private deps: WsClientDeps) {}

  connect(): void {
    this.closedByUser = false;
    this.deps.onStatus?.("connecting");
    const ws = new WebSocket(this.deps.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.deps.onStatus?.("open");
      this.startHeartbeat();
      // 重连成功:重试挂起的本地修改(带最新内容)
      void this.flushPending();
    };
    ws.onmessage = (ev) => {
      let msg: { t: string; [k: string]: unknown };
      try {
        msg = JSON.parse(String(ev.data)) as { t: string; [k: string]: unknown };
      } catch {
        return;
      }
      switch (msg.t) {
        case "docUpdated":
          this.deps.onDocUpdated(
            String(msg.contentMd),
            Number(msg.version),
            msg.by as { userId: number; displayName: string },
          );
          break;
        case "lockState":
          this.deps.onLockState?.(msg.locks as LockInfo[]);
          break;
        case "lockOk":
          this.deps.onLockResult?.(String(msg.blockId), true);
          break;
        case "lockBusy":
          this.deps.onLockResult?.(String(msg.blockId), false, msg.holder as LockHolder);
          break;
        case "commentsInvalidated":
          this.deps.onCommentsInvalidated?.();
          break;
        case "commentAdded":
          this.deps.onCommentAdded?.(msg.comment as Record<string, unknown>);
          break;
        case "commentResolved":
          this.deps.onCommentResolved?.(Number(msg.id), Boolean(msg.resolved));
          break;
        case "commentDeleted":
          this.deps.onCommentDeleted?.((msg.ids as number[]) ?? []);
          break;
        case "docRenamed":
          this.deps.onDocRenamed?.(String(msg.title));
          break;
        case "cursorMoved":
          this.deps.onCursorMoved?.({
            connId: String(msg.connId),
            userId: Number(msg.userId),
            displayName: String(msg.displayName ?? ""),
            color: String(msg.color ?? "#888"),
            pos: Number(msg.pos),
          });
          break;
        case "cursorLeft":
          this.deps.onCursorLeft?.(String(msg.connId));
          break;
        case "presence":
          this.deps.onPresence?.((msg.users as PresenceUser[]) ?? []);
          break;
        case "docsChanged":
          this.deps.onDocsChanged?.({
            kind: String(msg.kind) as DocsChangedEvent["kind"],
            docId: Number(msg.docId),
            title: typeof msg.title === "string" ? msg.title : undefined,
            by: typeof msg.by === "string" ? msg.by : undefined,
            userId: typeof msg.userId === "number" ? msg.userId : undefined,
          });
          break;
        default:
          break;
      }
    };
    ws.onclose = () => {
      this.stopHeartbeat();
      this.deps.onStatus?.("closed");
      if (!this.closedByUser) this.scheduleReconnect();
    };
    ws.onerror = () => {
      /* close 会跟 */
    };
  }

  close(): void {
    this.closedByUser = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.cursorFlushTimer) {
      clearTimeout(this.cursorFlushTimer);
      this.cursorFlushTimer = null;
    }
    this.stopHeartbeat();
    this.ws?.close();
    this.ws = null;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    // 25s±5s 抖动心跳:低于常见中间设备 30s 空闲超时,随机化避免同网段同步心跳风暴
    const schedule = (): void => {
      const delay = 20_000 + Math.floor(Math.random() * 10_000);
      this.hbTimer = setTimeout(() => {
        this.send({ t: "hb" });
        schedule();
      }, delay);
    };
    schedule();
  }

  private stopHeartbeat(): void {
    if (this.hbTimer) clearTimeout(this.hbTimer);
    this.hbTimer = null;
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.retryTimer) return;
    const base = this.deps.reconnectBaseMs ?? 1000;
    const delay = Math.min(base * 2 ** this.attempts, 10_000);
    this.attempts += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private send(msg: object): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  lock(blockId: string): void {
    this.send({ t: "lock", blockId });
  }

  unlock(blockId: string): void {
    this.send({ t: "unlock", blockId });
  }

  /** 上报自己的光标位置(客户端节流 100ms;服务端另有 40ms 兜底) */
  cursor(pos: number): void {
    const now = Date.now();
    if (now - this.lastCursorAt < 100) {
      // 落在窗口内的位置先存着,由定时补齐最后一次,避免"停下后停在旧位置"
      this.cursorTrailing = pos;
      if (!this.cursorFlushTimer) {
        this.cursorFlushTimer = setTimeout(() => {
          this.cursorFlushTimer = null;
          const p = this.cursorTrailing;
          this.cursorTrailing = null;
          if (p != null) this.cursor(p);
        }, 100);
      }
      return;
    }
    this.lastCursorAt = now;
    this.cursorTrailing = null;
    this.send({ t: "cursor", pos: Math.round(pos) });
  }

  get pendingEdit(): PendingEdit | null {
    return this.pending;
  }

  /** 乐观锁提交:失败(网络)入 pending;409(冲突/基线过老)抛给调用方处理;成功清 pending */
  async submitCurrent(): Promise<number> {
    const base = this.deps.getLocalVersion();
    const md = this.deps.getLocalMd();
    try {
      const version = await this.deps.submit(base, md);
      this.pending = null;
      return version;
    } catch (e) {
      const err = e as { code?: string };
      // 冲突由调用方处理(用户选择);基线过老无法自动合并,同样交调用方兜底
      if (err?.code === "VERSION_CONFLICT" || err?.code === "BASE_TOO_OLD") throw e;
      this.pending = { contentMd: md, baseVersion: base }; // 网络/服务器错 → 待重试
      throw e;
    }
  }

  /** 重连后/恢复网络:重试挂起修改(带最新内容,旧 baseVersion 丢弃) */
  private async flushPending(): Promise<void> {
    if (!this.pending) return;
    const { getLocalMd, getLocalVersion, submit } = this.deps;
    try {
      await submit(getLocalVersion(), getLocalMd());
      this.pending = null;
    } catch (e) {
      const err = e as { code?: string };
      if (err?.code === "VERSION_CONFLICT" || err?.code === "BASE_TOO_OLD") {
        // 冲突/基线过老留待用户处理;不再自动重试
        this.pending = null;
        throw e;
      }
      // 仍失败:保持 pending,等下次重连
    }
  }
}
