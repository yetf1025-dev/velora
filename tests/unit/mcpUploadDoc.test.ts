/**
 * MCP 上传/读取工具:远程 HTTP 接入(localFs=false)与本机 stdio 接入(localFs=true)两种语义。
 * ① 远程:content_md 直传可建文档 ② 远程:只给 local_path 要明确引导改用 content_md
 * ③ 本机:local_path 读文件上传并建立关联 ④ 相对路径图片在直传模式下要提示未上传
 * ⑤ get_doc:title/local_path 定位读回全文;远程接入 local_path 关闭并引导
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type ToolCall = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

function fakeServer(): { tools: Map<string, ToolCall> } & { tool: (...a: unknown[]) => void } {
  const tools = new Map<string, ToolCall>();
  return {
    tools,
    tool: (...a: unknown[]) => {
      tools.set(a[0] as string, a[3] as ToolCall);
    },
  };
}

function fakeApi() {
  const uploads: { title: string | null; md: string; assets: unknown[]; folderId: number | null }[] = [];
  return {
    uploads,
    uploadDoc: async (title: string | null, md: string, assets: unknown[], folderId: number | null) => {
      uploads.push({ title, md, assets, folderId });
      return { id: 42, version: 1 };
    },
  };
}

/** HOME 指向临时目录后再加载模块:关联表(~/.velora)不污染真实环境 */
async function loadTools(home: string) {
  vi.stubEnv("HOME", home);
  vi.resetModules();
  return (await import("../../apps/mcp-server/src/tools")) as typeof import("../../apps/mcp-server/src/tools");
}

describe("velora_upload_doc", () => {
  let home = "";
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "velora-mcp-"));
  });

  it("远程接入:content_md 直传即可新建文档", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    registerTools(server as never, api as never, { localFs: false });

    const upload = server.tools.get("velora_upload_doc")!;
    const r = await upload({ content_md: "# 标题\n\n正文\n", title: "远程直传" });

    expect(r.isError).toBeUndefined();
    expect(api.uploads).toEqual([{ title: "远程直传", md: "# 标题\n\n正文\n", assets: [], folderId: null }]);
    expect(r.content[0].text).toContain("id=42");
  });

  it("远程接入:只给 local_path 时提示改用 content_md,且不发请求", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    registerTools(server as never, api as never, { localFs: false });

    const r = await server.tools.get("velora_upload_doc")!({ local_path: "/data/设计.md" });

    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("content_md");
    expect(api.uploads).toHaveLength(0);
  });

  it("本机接入:local_path 读文件上传并写入关联表", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    registerTools(server as never, api as never, { localFs: true });

    const file = join(home, "方案设计.md");
    writeFileSync(file, "# 方案\n\n内容\n", "utf8");
    const r = await server.tools.get("velora_upload_doc")!({ local_path: file });

    expect(r.isError).toBeUndefined();
    expect(api.uploads[0].title).toBe("方案设计");
    expect(r.content[0].text).toContain("关联已建立");

    const linkage = await server.tools.get("velora_get_linkage")!({});
    expect(linkage.content[0].text).toContain("doc 42");
  });

  it("直传模式:正文引用的相对图片提示未上传", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    registerTools(server as never, api as never, { localFs: false });

    const r = await server.tools.get("velora_upload_doc")!({
      content_md: "# 图\n\n![架构](./img/arch.png)\n\n![远程](https://x/y.png)\n",
    });

    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain("./img/arch.png");
    expect(r.content[0].text).not.toContain("https://x/y.png");
  });

  it("远程接入:关联表与本地定位能力明确关闭", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    registerTools(server as never, fakeApi() as never, { localFs: false });

    const linkage = await server.tools.get("velora_get_linkage")!({});
    expect(linkage.content[0].text).toContain("远程");

    const comments = await server.tools.get("velora_get_comments")!({ local_path: "/data/设计.md" });
    expect(comments.isError).toBe(true);
    expect(comments.content[0].text).toContain("title");
  });
});

describe("velora_get_doc", () => {
  let home = "";
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "velora-mcp-"));
  });

  function fakeApi() {
    const doc = { id: 42, title: "方案设计", contentMd: "# 方案\n\n正文内容\n", version: 3, role: "owner", canEdit: true };
    return {
      doc,
      getDoc: async () => doc,
      listDocs: async () => ({ docs: [{ id: 42, title: "方案设计", version: 3, updatedAt: "2026-11-03", role: "owner", folderId: null, starred: false }] }),
      listShared: async () => ({ docs: [] }),
    };
  }

  it("title 定位:读回标题、版本、权限与全文", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    registerTools(server as never, api as never, { localFs: false });

    const r = await server.tools.get("velora_get_doc")!({ title: "方案设计" });

    expect(r.isError).toBeUndefined();
    const text = r.content[0].text;
    expect(text).toContain("「方案设计」");
    expect(text).toContain("v3");
    expect(text).toContain("owner");
    expect(text).toContain("正文内容");
  });

  it("本机接入:local_path 走已建立的关联表定位", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    registerTools(server as never, api as never, { localFs: true });
    const file = join(home, "方案设计.md");
    const { setLink } = (await import("../../apps/mcp-server/src/linkage")) as typeof import("../../apps/mcp-server/src/linkage");
    setLink(file, { docId: 42, title: "方案设计", version: 3, linkedAt: new Date().toISOString() });

    const r = await server.tools.get("velora_get_doc")!({ local_path: file });

    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain("文档 42");
  });

  it("只读协作者:正文头部标注(只读)", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    api.doc.role = "reader";
    api.doc.canEdit = false;
    registerTools(server as never, api as never, { localFs: false });

    const r = await server.tools.get("velora_get_doc")!({ doc_id: 42 });

    expect(r.content[0].text).toContain("(只读)");
  });

  it("远程接入:local_path 定位关闭并引导 title/doc_id", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    registerTools(server as never, fakeApi() as never, { localFs: false });

    const r = await server.tools.get("velora_get_doc")!({ local_path: "/data/设计.md" });

    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("title");
  });

  it("文档不存在:报错而非抛异常", async () => {
    const { registerTools } = await loadTools(home);
    const server = fakeServer();
    const api = fakeApi();
    api.getDoc = async () => {
      throw new Error("not found");
    };
    registerTools(server as never, api as never, { localFs: false });

    const r = await server.tools.get("velora_get_doc")!({ doc_id: 99 });

    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("99");
  });
});
