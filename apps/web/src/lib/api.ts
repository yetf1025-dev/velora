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

export type Folder = { id: number; name: string; parentId: number | null };
export type DocSummary = {
  id: number; title: string; version: number; updatedAt: string; role: string; folderId: number | null;
  starred: boolean; kind?: "doc" | "mindmap";
};
export type ApiToken = {
  id: number; name: string; prefix: string; createdAt: string; lastUsedAt: string | null;
};

export const api = {
  request,
  me: () => request<{ id: number; displayName: string; feishuBound: boolean }>("/api/me"),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  loginLdap: (username: string, password: string) =>
    request<{ id: number }>("/api/auth/ldap", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  listDocs: () => request<{ docs: DocSummary[] }>("/api/docs"),
  listShared: () => request<{ docs: DocSummary[] }>("/api/docs/shared"),
  getDoc: (id: number) =>
    request<{ id: number; title: string; contentMd: string; version: number; role: string; canEdit: boolean; ownerName: string; linkShare: "none" | "read"; updatedAt: string; starred: boolean; folderId: number | null }>(`/api/docs/${id}`),
  starDoc: (id: number) =>
    request<{ starred: boolean }>(`/api/docs/${id}/star`, { method: "PUT" }),
  unstarDoc: (id: number) =>
    request<{ starred: boolean }>(`/api/docs/${id}/star`, { method: "DELETE" }),
  createDoc: (contentMd: string, title?: string, folderId?: number | null) =>
    request<{ id: number; version: number; title: number | string }>(`/api/docs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentMd, title, folderId: folderId ?? null }),
    }),
  /** multipart 建文档(拖拽导入:正文 + 资产一步上云,part 名 = 引用相对路径) */
  createDocMultipart: (form: FormData) =>
    request<{ id: number; version: number; title: number | string }>(`/api/docs`, {
      method: "POST", body: form,
    }),
  moveDoc: (id: number, folderId: number | null) =>
    request<{ folderId: number | null }>(`/api/docs/${id}/folder`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    }),
  listFolders: () => request<{ folders: Folder[] }>("/api/folders"),
  createFolder: (name: string, parentId?: number | null) =>
    request<{ id: number; name: string; parentId: number | null }>("/api/folders", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parentId: parentId ?? null }),
    }),
  renameDoc: (id: number, title: string) =>
    request<{ title: string }>(`/api/docs/${id}/title`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }),
  renameFolder: (id: number, name: string) =>
    request<{ ok: boolean }>(`/api/folders/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  moveFolder: (id: number, parentId: number | null) =>
    request<{ ok: boolean }>(`/api/folders/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId }),
    }),
  deleteFolder: (id: number) =>
    request<{ ok: boolean }>(`/api/folders/${id}`, { method: "DELETE" }),
  listTokens: () => request<{ tokens: ApiToken[] }>("/api/tokens"),
  createToken: (name: string) =>
    request<{ id: number; name: string; token: string }>("/api/tokens", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  deleteToken: (id: number) =>
    request<{ ok: boolean }>(`/api/tokens/${id}`, { method: "DELETE" }),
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
  exportUrl: (id: number, filename?: string) =>
    `/api/docs/${id}/export${filename ? `?filename=${encodeURIComponent(filename)}` : ""}`,
  listAssets: (id: number) =>
    request<{ assets: { assetId: number; filename: string }[] }>(`/api/docs/${id}/assets`),
  requestAccess: (id: number) =>
    request<{ ok: boolean; throttled?: boolean; delivered: boolean; ownerName: string }>(`/api/docs/${id}/access-request`, {
      method: "POST",
    }),
  listRevisions: (id: number) =>
    request<{ revisions: { version: number; displayName: string; createdAt: string }[] }>(`/api/docs/${id}/revisions`),
  getRevision: (id: number, version: number) =>
    request<{ version: number; contentMd: string; displayName: string; createdAt: string }>(`/api/docs/${id}/revisions/${version}`),
  rollback: (id: number, version: number) =>
    request<{ version: number; contentMd: string; rolledBackTo: number }>(`/api/docs/${id}/rollback`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version }),
    }),
  setShare: (id: number, linkShare: "none" | "read") =>
    request<{ linkShare: string }>(`/api/docs/${id}/share`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ linkShare }),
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
  listComments: (id: number) =>
    request<{
      comments: {
        id: number; userId: number; displayName: string; body: string; createdAt: string;
        mismatch: boolean; resolved?: boolean; parentId: number | null;
        anchor: { quote: string; prefix: string; suffix: string } & { kind?: "mind-node"; uid?: string };
      }[];
    }>(`/api/docs/${id}/comments`),
  addComment: (
    id: number,
    body: string,
    anchor?:
      | { quote: string; prefix: string; suffix: string }
      | { kind: "mind-node"; uid: string; quote: string },
    parentId?: number,
  ) =>
    request<{ comment: { id: number } }>(`/api/docs/${id}/comments`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, anchor, parentId }),
    }),
  resolveComment: (id: number, commentId: number, resolved: boolean) =>
    request<{ id: number; resolved: boolean }>(`/api/docs/${id}/comments/${commentId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolved }),
    }),
  deleteComment: (id: number, commentId: number) =>
    request<{ deleted: number }>(`/api/docs/${id}/comments/${commentId}`, { method: "DELETE" }),
};
