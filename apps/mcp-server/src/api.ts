/**
 * Velora 云端 REST 客户端(MCP 侧,复用 /api 全套接口)。
 * 鉴权:Bearer vlt_…(用户在 Web 端「API Token」面板创建)。
 */
const DEFAULT_BASE = "http://192.168.3.25:8090";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export type DocSummary = {
  id: number;
  title: string;
  version: number;
  updatedAt: string;
  role: string;
  folderId: number | null;
  starred: boolean;
};

export type Comment = {
  id: number;
  userId: number;
  displayName: string;
  body: string;
  createdAt: string;
  mismatch: boolean;
  resolved: boolean;
  viaAi?: boolean;
  parentId: number | null;
  anchor: { quote: string; prefix: string; suffix: string };
};

export class VeloraApi {
  constructor(
    private baseUrl: string = process.env.VELORA_BASE_URL ?? DEFAULT_BASE,
    private token: string = process.env.VELORA_TOKEN ?? "",
  ) {
    if (!this.token) throw new Error("缺少 VELORA_TOKEN(在 Web 端 头像 → API Token 创建后配置)");
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      let code = "UNKNOWN";
      let message = `HTTP ${res.status}`;
      try {
        const j = (await res.json()) as { error?: { code?: string; message?: string } };
        code = j.error?.code ?? code;
        message = j.error?.message ?? message;
      } catch { /* 非 JSON */ }
      throw new ApiError(res.status, code, message);
    }
    return (await res.json()) as T;
  }

  me(): Promise<{ id: number; displayName: string }> {
    return this.req("/api/me");
  }

  listDocs(): Promise<{ docs: DocSummary[] }> {
    return this.req("/api/docs");
  }

  listShared(): Promise<{ docs: DocSummary[] }> {
    return this.req("/api/docs/shared");
  }

  getDoc(id: number): Promise<{ id: number; title: string; contentMd: string; version: number; role: string; canEdit: boolean }> {
    return this.req(`/api/docs/${id}`);
  }

  /** 上传文档(multipart;含引用的本地资产一步上云)。title 为空时服务端取正文首个标题。返回云端 id */
  async uploadDoc(
    title: string | null,
    contentMd: string,
    assets: { srcPath: string; bytes: Uint8Array; mime: string }[] = [],
    folderId: number | null = null,
  ): Promise<{ id: number; version: number }> {
    const form = new FormData();
    if (title != null && title.trim() !== "") form.set("title", title);
    form.set("contentMd", contentMd);
    if (folderId != null) form.set("folderId", String(folderId));
    for (const a of assets) {
      form.set(a.srcPath, new File([a.bytes], a.srcPath.split("/").pop() ?? "asset", { type: a.mime }));
    }
    const res = await fetch(`${this.baseUrl}/api/docs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}` },
      body: form,
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw new ApiError(res.status, j.error?.code ?? "UNKNOWN", j.error?.message ?? `HTTP ${res.status}`);
    }
    return (await res.json()) as { id: number; version: number };
  }

  /** 乐观锁提交(与编辑器同一语义:冲突时服务端给 merged/conflicts) */
  updateContent(
    id: number,
    baseVersion: number,
    contentMd: string,
  ): Promise<{ version: number; merged?: boolean; contentMd?: string; conflicts?: unknown[] }> {
    return this.req(`/api/docs/${id}/content`, {
      method: "PUT",
      body: JSON.stringify({ baseVersion, contentMd }),
    });
  }

  listComments(id: number): Promise<{ comments: Comment[] }> {
    return this.req(`/api/docs/${id}/comments`);
  }

  /** 创建评论(服务端按认证通道打 AI 标识;顶层须锚定且 anchorHit,回复只须 parentId) */
  addComment(
    id: number,
    body: string,
    anchor: { quote: string; prefix?: string; suffix?: string } | null,
    parentId: number | null = null,
  ): Promise<{ comment: Comment }> {
    return this.req(`/api/docs/${id}/comments`, {
      method: "POST",
      body: JSON.stringify({ body, anchor, parentId }),
    });
  }

  /** 标记解决/重新打开(作者本人或文档 editor 及以上) */
  resolveComment(id: number, commentId: number, resolved: boolean): Promise<{ id: number; resolved: boolean }> {
    return this.req(`/api/docs/${id}/comments/${commentId}`, {
      method: "PATCH",
      body: JSON.stringify({ resolved }),
    });
  }

  /** 删除评论(连同全部回复;作者本人或文档 editor 及以上) */
  deleteComment(id: number, commentId: number): Promise<{ ok: boolean }> {
    return this.req(`/api/docs/${id}/comments/${commentId}`, { method: "DELETE" });
  }

  /** 重命名(editor 及以上;≤200 字) */
  renameDoc(id: number, title: string): Promise<{ title: string }> {
    return this.req(`/api/docs/${id}/title`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
  }

  /** 转移文档到目录(manager 及以上;folderId=null 移到根) */
  moveDoc(id: number, folderId: number | null): Promise<{ folderId: number | null }> {
    return this.req(`/api/docs/${id}/folder`, {
      method: "PATCH",
      body: JSON.stringify({ folderId }),
    });
  }

  /** 目录树(仅自己的) */
  listFolders(): Promise<{ folders: { id: number; name: string; parentId: number | null }[] }> {
    return this.req("/api/folders");
  }

  /** 建目录(可嵌套) */
  createFolder(name: string, parentId: number | null = null): Promise<{ id: number; name: string; parentId: number | null }> {
    return this.req("/api/folders", {
      method: "POST",
      body: JSON.stringify({ name, parentId }),
    });
  }
}
