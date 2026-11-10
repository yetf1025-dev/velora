/**
 * T23/T28 共享:CloudWsClient 状态机(mock WebSocket)+ applyRemote 选区恢复。
 * ① 防抖外置:这里测「submit 失败入 pending,重连后自动重试带最新内容」
 * ② 409 冲突上抛;③ docUpdated/lockState 分发;④ applyRemote 恢复光标到同块
 */
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { veloraBaseExtensions } from "../src";
import { applyRemoteDocument } from "../src/collab/applyRemote";
import { CloudWsClient } from "../src/collab/wsClient";

// ── Mock WebSocket ─────────────────────────────────────────
type MsgHandler = (data: string) => void;
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: MsgHandler | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
  // 测试辅助
  __open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  __msg(msg: object): void {
    // 模拟浏览器消息事件:handler 读 ev.data(原始帧字符串)
    this.onmessage?.({ data: JSON.stringify(msg) } as unknown as MessageEvent);
  }
  __close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

const OrigWebSocket = globalThis.WebSocket;

beforeEach(() => {
  MockWebSocket.instances = [];
  (globalThis as { WebSocket: unknown }).WebSocket = MockWebSocket;
});
afterEach(() => {
  (globalThis as { WebSocket: unknown }).WebSocket = OrigWebSocket;
  vi.restoreAllMocks();
});

function lastSocket(): MockWebSocket {
  return MockWebSocket.instances[MockWebSocket.instances.length - 1];
}

describe("CloudWsClient", () => {
  it("① open → 收 docUpdated/lockState;lock 发送", async () => {
    const onDocUpdated = vi.fn();
    const client = new CloudWsClient({
      url: "ws://x/api/ws?docId=1",
      submit: async () => 2,
      getLocalMd: () => "",
      getLocalVersion: () => 1,
      onDocUpdated,
    });
    client.connect();
    const ws = lastSocket();
    expect(ws).toBeInstanceOf(MockWebSocket);
    ws.__open();
    ws.__msg({ t: "docUpdated", contentMd: "# 新", version: 3, by: { userId: 2, displayName: "B" } });
    ws.__msg({ t: "lockState", locks: [{ blockId: "b1", userId: 2, displayName: "B", color: "#fff" }] });
    client.lock("b9");
    expect(onDocUpdated).toHaveBeenCalledWith("# 新", 3, { userId: 2, displayName: "B" });
    expect(JSON.parse(ws.sent.find((s) => s.includes('"lock"')) ?? "{}")).toMatchObject({ t: "lock", blockId: "b9" });
    client.close();
  });

  it("② submit 失败 → pending;重连后自动重试带最新内容", async () => {
    const submit = vi
      .fn<(base: number, md: string) => Promise<number>>()
      .mockRejectedValueOnce(new Error("网络断"))
      .mockResolvedValueOnce(9);
    const client = new CloudWsClient({
      url: "ws://x",
      submit,
      getLocalMd: () => "# 最新",
      getLocalVersion: () => 7,
    });
    client.connect();
    const ws1 = lastSocket();
    ws1.__open();
    await expect(client.submitCurrent()).rejects.toThrow("网络断");
    expect(client.pendingEdit).toEqual({ contentMd: "# 最新", baseVersion: 7 });
    // 重连
    client.connect();
    const ws2 = lastSocket();
    ws2.__open();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(submit).toHaveBeenLastCalledWith(7, "# 最新");
    expect(client.pendingEdit).toBeNull();
    client.close();
  });

  it("③ 409 冲突上抛且清 pending", async () => {
    const err = Object.assign(new Error("冲突"), { code: "VERSION_CONFLICT" });
    const submit = vi.fn<(b: number, m: string) => Promise<number>>().mockRejectedValue(err);
    const client = new CloudWsClient({
      url: "ws://x",
      submit,
      getLocalMd: () => "m",
      getLocalVersion: () => 1,
    });
    client.connect();
    lastSocket().__open();
    await expect(client.submitCurrent()).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect(client.pendingEdit).toBeNull();
    client.close();
  });

  it("④ applyRemote:远端整篇替换后光标恢复到原块", () => {
    const e = new Editor({
      element: document.createElement("div"),
      extensions: veloraBaseExtensions(),
      content: "# 标题\n\n第一段。\n\n第二段。",
      contentType: "markdown",
    });
    // 光标放「第二段」内
    const doc = e.state.doc;
    let pos = 1;
    doc.forEach((node, offset) => {
      if (node.textContent.includes("第二段")) pos = offset + 2;
    });
    e.commands.setTextSelection(pos);
    const before = e.state.selection.from;

    applyRemoteDocument(e, "# 标题\n\n第一段(远端改)。\n\n第二段(远端也改)。");
    // 选区所在顶层块的文本仍是「第二段」块(块级恢复语义)
    const $from = e.state.selection.$from;
    const topNode = $from.depth > 0 ? $from.node(1) : e.state.doc.child(Math.min($from.index(0), e.state.doc.childCount - 1));
    expect(topNode.textContent).toContain("第二段");
    expect(before).toBeGreaterThan(0);
    e.destroy();
  });
});

describe("CloudWsClient 光标", () => {
  it("收到 cursorMoved / cursorLeft 时分发给依赖", async () => {
    const onCursorMoved = vi.fn();
    const onCursorLeft = vi.fn();
    const client = new CloudWsClient({
      url: "ws://x/api/ws?docId=1",
      submit: async () => 1,
      getLocalMd: () => "",
      getLocalVersion: () => 0,
      onDocUpdated: () => {},
      onCursorMoved,
      onCursorLeft,
    });
    client.connect();
    const ws = lastSocket();
    ws.__open();
    ws.__msg({ t: "cursorMoved", connId: "c9", userId: 3, displayName: "李四", color: "#0091ff", pos: 42 });
    expect(onCursorMoved).toHaveBeenCalledWith({
      connId: "c9", userId: 3, displayName: "李四", color: "#0091ff", pos: 42,
    });
    ws.__msg({ t: "cursorLeft", connId: "c9" });
    expect(onCursorLeft).toHaveBeenCalledWith("c9");
    client.close();
  });

  it("节流:100ms 内多次 cursor 只发首条,窗口结束后补发最后位置", async () => {
    vi.useFakeTimers();
    const client = new CloudWsClient({
      url: "ws://x/api/ws?docId=1",
      submit: async () => 1,
      getLocalMd: () => "",
      getLocalVersion: () => 0,
      onDocUpdated: () => {},
    });
    client.connect();
    const ws = lastSocket();
    ws.__open();

    client.cursor(1);
    client.cursor(2);
    client.cursor(3);
    const cursors = (): unknown[] =>
      ws.sent.map((s) => JSON.parse(s)).filter((m: { t: string }) => m.t === "cursor");
    // 首条立即发出,后续落在节流窗口内
    expect(cursors()).toHaveLength(1);
    expect((cursors()[0] as { pos: number }).pos).toBe(1);

    vi.advanceTimersByTime(150);
    // 窗口结束后补发最后位置 3(而不是停在 1)
    const after = cursors();
    expect(after.length).toBe(2);
    expect((after[1] as { pos: number }).pos).toBe(3);

    client.close();
    vi.useRealTimers();
  });
});
