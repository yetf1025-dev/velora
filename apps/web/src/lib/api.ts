/**
 * Web 端 API 客户端(同源 /api,cookie 自动携带)。
 */
export class CloudAuthError extends Error {}
export type ApiError = Error & { code: string; status: number; payload: unknown };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "include", ...init });
  if (res.status === 401) throw new CloudAuthError("未登录");
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code = "UNKNOWN";
    let payload: unknown = null;
    try {
      payload = await res.json();
      const err = (payload as { error?: { code?: string; message?: string } }).error;
      if (err) { code = err.code ?? code; message = err.message ?? message; }
    } catch { /* 非 JSON */ }
    const e = new Error(message) as ApiError;
    e.code = code; e.status = res.status; e.payload = payload;
    throw e;
  }
  return (await res.json()) as T;
}

export const api = {
  request,
  me: () => request<{ id: number; displayName: string; feishuBound: boolean }>("/api/me"),
  loginLdap: (username: string, password: string) =>
    request<{ id: number }>("/api/auth/ldap", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  listDocs: () => request<{ docs: { id: number; title: string; updatedAt: string; role: string }[] }>("/api/docs"),
  listShared: () => request<{ docs: { id: number; title: string; updatedAt: string; role: string }[] }>("/api/docs/shared"),
  getDoc: (id: number) =>
    request<{ id: number; title: string; contentMd: string; version: number; role: string; canEdit: boolean; ownerName: string; linkShare: "none" | "read"; updatedAt: string }>(`/api/docs/${id}`),
  updateContent: (id: number, baseVersion: number, contentMd: string) =>
    request<{
      version: number;
      /** true = 服务端做了三方合并(contentMd 为合并结果) */
      merged?: boolean;
      contentMd?: string;
      conflicts?: { base: string | null; ours: string | null; theirs: string | null }[];
    }>(`/api/docs/${id}/content`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseVersion, contentMd }),
    }),
  exportUrl: (id: number) => `/api/docs/${id}/export`,
  requestAccess: (id: number) =>
    request<{ ok: boolean; throttled?: boolean; delivered: boolean; ownerName: string }>(`/api/docs/${id}/access-request`, {
      method: "POST",
    }),
  searchUsers: (q: string) =>
    request<{ users: { id: number; displayName: string; feishuBound: boolean }[] }>(`/api/users/search?q=${encodeURIComponent(q)}`),
  invite: (id: number, userId: number, role: string) =>
    request<{ userId: number; role: string }>(`/api/docs/${id}/collaborators`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, role }),
    }),
  listCollaborators: (id: number) =>
    request<{ collaborators: { userId: number; role: string; displayName: string }[] }>(`/api/docs/${id}/collaborators`),
  setShare: (id: number, linkShare: "none" | "read") =>
    request<{ linkShare: string }>(`/api/docs/${id}/share`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ linkShare }),
    }),
  listComments: (id: number) =>
    request<{ comments: { id: number; displayName: string; body: string; createdAt: string; mismatch: boolean; anchor: { quote: string } }[] }>(`/api/docs/${id}/comments`),
  listRevisions: (id: number) =>
    request<{ revisions: { version: number; displayName: string; createdAt: string }[] }>(`/api/docs/${id}/revisions`),
  getRevision: (id: number, version: number) =>
    request<{ version: number; contentMd: string; displayName: string; createdAt: string }>(`/api/docs/${id}/revisions/${version}`),
  rollback: (id: number, version: number) =>
    request<{ version: number; contentMd: string; rolledBackTo: number }>(`/api/docs/${id}/rollback`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version }),
    }),
  addComment: (id: number, body: string, anchor: { quote: string; prefix: string; suffix: string }) =>
    request<{ comment: { id: number } }>(`/api/docs/${id}/comments`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, anchor }),
    }),
};
