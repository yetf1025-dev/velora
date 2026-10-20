/**
 * 云端服务客户端(桌面端与 Web 共用的 HTTP 封装)。
 * - baseUrl 来自 cloudStore(设置项);credentials: 'include' 保持 session cookie
 * - 统一错误:401 → CloudAuthError;其余非 2xx → CloudApiError(code/message)
 */
export class CloudAuthError extends Error {
  constructor() {
    super("未登录或会话过期");
    this.name = "CloudAuthError";
  }
}

export class CloudApiError extends Error {
  code: string;
  status: number;
  payload: unknown;
  constructor(status: number, code: string, message: string, payload: unknown) {
    super(message);
    this.name = "CloudApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export type CloudMe = {
  id: number;
  username: string;
  email: string;
  displayName: string;
  feishuBound: boolean;
};

export type CloudDocSummary = {
  id: number;
  title: string;
  version: number;
  updatedAt: string;
  role: string;
};

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

export function createCloudService(baseUrl: string, fetchImpl: typeof fetch = fetch, getToken?: () => string | null) {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const token = getToken?.();
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let res: Response;
    try {
      res = await fetchImpl(joinUrl(baseUrl, path), {
        credentials: "include",
        ...init,
        headers,
      });
    } catch (e) {
      throw new Error(`网络错误:${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 401) throw new CloudAuthError();
    if (!res.ok) {
      let code = "UNKNOWN";
      let message = `HTTP ${res.status}`;
      let payload: unknown = null;
      try {
        payload = await res.json();
        const err = (payload as { error?: { code?: string; message?: string } }).error;
        if (err) {
          code = err.code ?? code;
          message = err.message ?? message;
        }
      } catch {
        // 非 JSON 响应体
      }
      throw new CloudApiError(res.status, code, message, payload);
    }
    return (await res.json()) as T;
  }

  return {
    request,
    me: () => request<CloudMe>("/api/me"),
    loginLdap: (username: string, password: string) =>
      request<{ id: number; displayName: string; token: string }>("/api/auth/ldap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      }),
    listDocs: () => request<{ docs: CloudDocSummary[] }>("/api/docs"),
    listShared: () => request<{ docs: CloudDocSummary[] }>("/api/docs/shared"),
    getDoc: (id: number) =>
      request<{
        id: number;
        title: string;
        contentMd: string;
        version: number;
        role: string;
        canEdit: boolean;
        ownerName: string;
        linkShare: "none" | "read";
      }>(`/api/docs/${id}`),
    createDoc: (contentMd: string, title?: string) =>
      request<{ id: number; version: number; title: string }>("/api/docs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(title ? { contentMd, title } : { contentMd }),
      }),
    /** multipart 一步上云(assets 随传;勿设 content-type,由 fetch 生成 boundary) */
    uploadDoc: (form: FormData) =>
      request<{ id: number; version: number; title: string }>("/api/docs", {
        method: "POST",
        body: form,
      }),
    /** 飞书绑定(登录态) */
    bindFeishu: (ticket: string) =>
      request<{ ok: boolean }>("/api/auth/feishu/bind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket }),
      }),
    updateContent: (id: number, baseVersion: number, contentMd: string) =>
      request<{
        version: number;
        /** true = 服务端做了三方合并(contentMd 为合并结果) */
        merged?: boolean;
        contentMd?: string;
        conflicts?: { base: string | null; ours: string | null; theirs: string | null }[];
      }>(`/api/docs/${id}/content`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseVersion, contentMd }),
      }),
    searchUsers: (q: string) =>
      request<{ users: { id: number; username: string; displayName: string; feishuBound: boolean }[] }>(
        `/api/users/search?q=${encodeURIComponent(q)}`,
      ),
  };
}

export type CloudService = ReturnType<typeof createCloudService>;
