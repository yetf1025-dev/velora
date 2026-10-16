/**
 * Task 20:cloudService/cloudStore 单测(mock fetch)。
 * ① request 拼 baseUrl + JSON;② 401 → CloudAuthError;③ 非 2xx → CloudApiError 带 code;
 * ④ store probe 状态机:unconfigured → authed;⑤ 401 → unauthed。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CloudApiError,
  CloudAuthError,
  createCloudService,
} from "../../src/platform/cloudService";
import { useCloudStore } from "../../src/state/cloudStore";

describe("cloudService.request", () => {
  it("① 拼 baseUrl 且带 credentials,返回 JSON", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe("http://srv.test/api/me");
      expect(init?.credentials).toBe("include");
      return new Response(JSON.stringify({ id: 1 }), { status: 200 });
    });
    const svc = createCloudService("http://srv.test/", fetchMock as unknown as typeof fetch);
    const me = await svc.me();
    expect(me.id).toBe(1);
  });

  it("② 401 → CloudAuthError", async () => {
    const svc = createCloudService("http://srv.test", async () => new Response("{}", { status: 401 }));
    await expect(svc.me()).rejects.toBeInstanceOf(CloudAuthError);
  });

  it("③ 409 → CloudApiError 带 code/payload", async () => {
    const svc = createCloudService(
      "http://srv.test",
      async () =>
        new Response(
          JSON.stringify({ error: { code: "VERSION_CONFLICT", message: "冲突" }, current: { version: 5 } }),
          { status: 409 },
        ),
    );
    try {
      await svc.updateContent(1, 1, "x");
      expect.unreachable("应抛出");
    } catch (e) {
      expect(e).toBeInstanceOf(CloudApiError);
      const err = e as CloudApiError;
      expect(err.code).toBe("VERSION_CONFLICT");
      expect(err.status).toBe(409);
      expect((err.payload as { current: { version: number } }).current.version).toBe(5);
    }
  });
});

describe("cloudStore 状态机", () => {
  beforeEach(() => {
    useCloudStore.setState({ serverUrl: "", status: "unconfigured", me: null, error: null });
  });

  it("④ 未配置 → unconfigured;配置后 authed 并拉列表", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith("/api/me")) return new Response(JSON.stringify({ id: 7, feishuBound: false }), { status: 200 });
      if (u.endsWith("/api/docs")) return new Response(JSON.stringify({ docs: [{ id: 1 }] }), { status: 200 });
      if (u.endsWith("/api/docs/shared")) return new Response(JSON.stringify({ docs: [] }), { status: 200 });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(useCloudStore.getState().status).toBe("unconfigured");
    useCloudStore.setState({ serverUrl: "http://s.test" });
    await useCloudStore.getState().probe();
    const st = useCloudStore.getState();
    expect(st.status).toBe("authed");
    expect(st.me?.id).toBe(7);
    expect(st.myDocs.length).toBe(1);
  });

  it("⑤ 401 → unauthed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    useCloudStore.setState({ serverUrl: "http://s.test" });
    await useCloudStore.getState().probe();
    expect(useCloudStore.getState().status).toBe("unauthed");
  });
});
