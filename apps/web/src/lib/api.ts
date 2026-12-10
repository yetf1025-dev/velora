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
export type KbSummary = {
  id: number; name: string; description: string; icon: string;
  visibility: "private" | "discoverable"; role: string | null;
  docCount: number; memberCount: number; membersPreview: string[]; createdAt: string; updatedAt: string;
  /** 待处理的加入申请数(只有 owner/manager 看得到,其余为 0) */
  pendingRequests: number;
  /** 我(非成员)已申请加入、还在等处理 */
  applied: boolean;
};
export type KbDetail = KbSummary & { ownerId: number; ownerName: string; canManage: boolean };
/** 一条待处理的加入申请 */
export type KbAccessRequest = {
  id: number; userId: number; displayName: string; username: string;
  email: string; avatarUrl: string | null; createdAt: string;
};
export type KbFolder = { id: number; name: string; parentId: number | null };
export type KbDoc = {
  id: number; title: string; version: number; updatedAt: string;
  kbFolderId: number | null; folderId: null; role: string; starred: boolean;
  kind?: "doc" | "mindmap";
};
export type KbMember = {
  userId: number; role: string; displayName: string; username: string;
  email: string; avatarUrl: string | null;
};
export type DocSummary = {
  id: number; title: string; version: number; updatedAt: string; role: string; folderId: number | null;
  starred: boolean; kind?: "doc" | "mindmap";
  /** 待处理的编辑申请数(只有我 owner / manager 的文档才带) */
  pendingRequests?: number;
  /** 我(只读协作者)已申请编辑、还在等处理 */
  applied?: boolean;
};
/** 一条待处理的编辑权限申请 */
export type DocAccessRequest = {
  id: number; userId: number; displayName: string; username: string; createdAt: string;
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
    request<{ id: number; title: string; contentMd: string; version: number; role: string; canEdit: boolean; ownerName: string; linkShare: "none" | "read"; updatedAt: string; starred: boolean; folderId: number | null; viaLinkShare: boolean; kbId: number | null; kbFolderId: number | null; kbName: string | null; kbIcon: string | null; kbPath: { id: number; name: string }[]; pendingRequests: number; applied: boolean }>(`/api/docs/${id}`),
  starDoc: (id: number) =>
    request<{ starred: boolean }>(`/api/docs/${id}/star`, { method: "PUT" }),
  unstarDoc: (id: number) =>
    request<{ starred: boolean }>(`/api/docs/${id}/star`, { method: "DELETE" }),
  createDoc: (
    contentMd: string,
    title?: string,
    folderId?: number | null,
    kbId?: number | null,
    kbFolderId?: number | null,
  ) =>
    request<{ id: number; version: number; title: number | string; kbId: number | null }>(`/api/docs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contentMd, title,
        folderId: folderId ?? null,
        ...(kbId != null ? { kbId, kbFolderId: kbFolderId ?? null } : {}),
      }),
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
  /* ---------------- 知识库 ---------------- */
  listKbs: () => request<{ kbs: KbSummary[] }>("/api/kbs"),
  getKb: (id: number) => request<KbDetail>(`/api/kbs/${id}`),
  createKb: (body: {
    name: string; description?: string; icon?: string;
    visibility?: "private" | "discoverable";
    members?: { userId: number; role: string }[];
  }) =>
    request<{ id: number }>("/api/kbs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateKb: (id: number, patch: { name?: string; description?: string; icon?: string; visibility?: "private" | "discoverable" }) =>
    request<{ ok: boolean }>(`/api/kbs/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  deleteKb: (id: number) =>
    request<{ ok: boolean }>(`/api/kbs/${id}`, { method: "DELETE" }),
  listKbFolders: (id: number) => request<{ folders: KbFolder[] }>(`/api/kbs/${id}/folders`),
  createKbFolder: (id: number, name: string, parentId?: number | null) =>
    request<{ id: number; name: string; parentId: number | null }>(`/api/kbs/${id}/folders`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parentId: parentId ?? null }),
    }),
  renameKbFolder: (id: number, folderId: number, name: string) =>
    request<{ ok: boolean }>(`/api/kbs/${id}/folders/${folderId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  moveKbFolder: (id: number, folderId: number, parentId: number | null) =>
    request<{ ok: boolean }>(`/api/kbs/${id}/folders/${folderId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId }),
    }),
  deleteKbFolder: (id: number, folderId: number) =>
    request<{ ok: boolean }>(`/api/kbs/${id}/folders/${folderId}`, { method: "DELETE" }),
  listKbDocs: (id: number) => request<{ docs: KbDoc[] }>(`/api/kbs/${id}/docs`),
  moveKbDoc: (docId: number, folderId: number | null) =>
    request<{ folderId: number | null }>(`/api/docs/${docId}/kb-folder`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    }),
  moveDocToKb: (docId: number, kbId: number, folderId?: number | null) =>
    request<{ kbId: number; folderId: number | null }>(`/api/docs/${docId}/move-to-kb`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kbId, folderId: folderId ?? null }),
    }),
  moveDocOutOfKb: (docId: number) =>
    request<{ ok: boolean }>(`/api/docs/${docId}/move-out-kb`, { method: "POST" }),
  listKbMembers: (id: number) => request<{ members: KbMember[] }>(`/api/kbs/${id}/members`),
  addKbMember: (id: number, userId: number, role: string) =>
    request<{ userId: number; role: string }>(`/api/kbs/${id}/members`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, role }),
    }),
  updateKbMember: (id: number, userId: number, role: string) =>
    request<{ userId: number; role: string }>(`/api/kbs/${id}/members/${userId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    }),
  removeKbMember: (id: number, userId: number) =>
    request<{ ok: boolean }>(`/api/kbs/${id}/members/${userId}`, { method: "DELETE" }),
  /** 申请加入可发现的知识库:申请落库、站内可见;delivered 只表示是否送出了飞书通知 */
  requestKbAccess: (id: number) =>
    request<{ ok: boolean; applied: boolean; delivered: boolean; already?: boolean; ownerName: string }>(
      `/api/kbs/${id}/access-request`, { method: "POST" },
    ),
  /** 待处理的加入申请(仅 owner/manager) */
  listKbAccessRequests: (id: number) =>
    request<{ requests: KbAccessRequest[] }>(`/api/kbs/${id}/access-requests`),
  approveKbAccessRequest: (id: number, requestId: number, role: string) =>
    request<{ ok: boolean }>(`/api/kbs/${id}/access-requests/${requestId}/approve`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    }),
  rejectKbAccessRequest: (id: number, requestId: number) =>
    request<{ ok: boolean }>(`/api/kbs/${id}/access-requests/${requestId}/reject`, { method: "POST" }),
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
  /** 申请编辑权限:申请落库、所有者在站内处理;delivered 只表示是否送出了飞书通知 */
  requestAccess: (id: number) =>
    request<{ ok: boolean; applied: boolean; delivered: boolean; already?: boolean; ownerName: string }>(`/api/docs/${id}/access-request`, {
      method: "POST",
    }),
  /** 待处理的编辑权限申请(仅文档的 owner / manager) */
  listDocAccessRequests: (id: number) =>
    request<{ requests: DocAccessRequest[] }>(`/api/docs/${id}/access-requests`),
  /** 同意 = 申请人升为可编辑 */
  approveDocAccessRequest: (id: number, requestId: number) =>
    request<{ ok: boolean }>(`/api/docs/${id}/access-requests/${requestId}/approve`, { method: "POST" }),
  rejectDocAccessRequest: (id: number, requestId: number) =>
    request<{ ok: boolean }>(`/api/docs/${id}/access-requests/${requestId}/reject`, { method: "POST" }),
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
