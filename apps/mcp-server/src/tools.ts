/**
 * Velora MCP 工具注册(stdio 与 server /api/mcp 共用同一实现)。
 * 定位文档三种方式:doc_id / local_path(已关联)/ title(标题,精确→包含,重名返回候选)。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { VeloraApi, DocSummary } from "./api.js";
import { getLink, loadLinks, setLink } from "./linkage.js";

/** 收集 md 里引用的相对路径资产并读内容(与桌面端 collectLocalAssets 同规则) */
function collectAssets(md: string, baseFile: string): { srcPath: string; bytes: Uint8Array; mime: string }[] {
  const out: { srcPath: string; bytes: Uint8Array; mime: string }[] = [];
  const re = /!?\[[^\]]*\]\(([^)]+)\)/g;
  const seen = new Set<string>();
  for (const m of md.matchAll(re)) {
    const src = m[1].split(" ")[0];
    if (/^(https?:|data:|\/)/.test(src) || seen.has(src)) continue;
    seen.add(src);
    const abs = resolve(dirname(baseFile), src);
    try {
      const bytes = new Uint8Array(readFileSync(abs));
      const ext = src.split(".").pop()?.toLowerCase() ?? "";
      const mime: Record<string, string> = {
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
        gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
      };
      if (mime[ext]) out.push({ srcPath: src, bytes, mime: mime[ext] });
    } catch { /* 资产缺失:跳过 */ }
  }
  return out;
}

/** 标题 → 文档(在我有权限的文档集内;精确→包含;0 命中/多命中返回给 AI 的指引文本) */
type TitleResolve =
  | { ok: true; doc: DocSummary }
  | { ok: false; message: string };
async function resolveByTitle(api: VeloraApi, title: string, extraHint = ""): Promise<TitleResolve> {
  const [mine, shared] = await Promise.all([api.listDocs(), api.listShared()]);
  const all = [...mine.docs, ...shared.docs];
  const exact = all.filter((d) => d.title === title);
  const hits = exact.length > 0 ? exact : all.filter((d) => d.title.includes(title));
  if (hits.length === 0) {
    return { ok: false, message: `没有找到标题含「${title}」的文档(仅搜索你有权限的)。可调用 velora_list_docs 查看全部标题。` };
  }
  if (hits.length > 1) {
    const cand = hits
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((d) => `- id=${d.id} 「${d.title}」 v${d.version}${d.role !== "owner" && d.role !== "manager" ? ` (${d.role})` : ""} 更新:${d.updatedAt}`)
      .join("\n");
    return { ok: false, message: `标题「${title}」匹配到 ${hits.length} 篇,请向用户确认是哪一篇(按更新时间倒序):\n${cand}\n确认后用 doc_id 重试。${extraHint}` };
  }
  return { ok: true, doc: hits[0] };
}

export function registerTools(server: McpServer, api: VeloraApi): void {
  // ---------- 文档列表 ----------
  server.tool(
    "velora_list_docs",
    "拉取云端文档列表(我创建的 + 共享给我的),含 id/标题/版本/角色/是否收藏",
    {},
    async () => {
      const [mine, shared] = await Promise.all([api.listDocs(), api.listShared()]);
      const fmt = (d: DocSummary) =>
        `- id=${d.id} 「${d.title}」 v${d.version} ${d.role}${d.starred ? " ★" : ""} 更新:${d.updatedAt}`;
      return {
        content: [{
          type: "text",
          text:
            `我的文档(${mine.docs.length}):\n${mine.docs.map(fmt).join("\n") || "(空)"}\n\n` +
            `共享给我(${shared.docs.length}):\n${shared.docs.map(fmt).join("\n") || "(空)"}`,
        }],
      };
    },
  );

  // ---------- 本地文档上云并关联 ----------
  server.tool(
    "velora_upload_doc",
    "读取本地 Markdown 文件上传到云端(正文引用的相对路径图片一并上云),并建立 本地路径↔云端id 的关联(供后续评论/更新用)。返回云端文档 id",
    {
      local_path: z.string().describe("本地 .md 文件绝对路径"),
      title: z.string().optional().describe("云端标题;默认取文件名(去扩展名)"),
      folder_id: z.number().int().nullable().optional().describe("目标目录 id;默认根目录"),
    },
    async ({ local_path, title, folder_id }) => {
      const abs = resolve(local_path);
      let md: string;
      try {
        md = readFileSync(abs, "utf8");
      } catch (e) {
        return { content: [{ type: "text", text: `读取失败:${(e as Error).message}` }], isError: true };
      }
      const name = title ?? basename(abs).replace(/\.(md|markdown|txt)$/i, "");
      const assets = collectAssets(md, abs);
      const r = await api.uploadDoc(name, md, assets, folder_id ?? null);
      setLink(abs, { docId: r.id, title: name, version: r.version, linkedAt: new Date().toISOString() });
      return {
        content: [{
          type: "text",
          text: `已上云:云端文档 id=${r.id} v${r.version},标题「${name}」${assets.length > 0 ? `,资产 ${assets.length} 个` : ""}\n关联已建立:${abs} ↔ doc ${r.id}`,
        }],
      };
    },
  );

  // ---------- 评论列表 ----------
  server.tool(
    "velora_get_comments",
    "获取文档的评论列表(含每条评论锚定的原文引文与失效标记)。定位文档三选一:doc_id / local_path(已关联)/ title(标题,支持模糊;重名会返回候选列表)。用户通常只知道标题,优先用 title",
    {
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含匹配;仅在自己有权限的文档中解析)"),
    },
    async ({ doc_id, local_path, title }) => {
      let id = doc_id;
      if (id == null && local_path) {
        const link = getLink(local_path);
        if (!link) return { content: [{ type: "text", text: `「${local_path}」尚未建立云端关联,先调用 velora_upload_doc` }], isError: true };
        id = link.docId;
      }
      if (id == null && title) {
        const r = await resolveByTitle(api, title);
        if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
        id = r.doc.id;
      }
      if (id == null) return { content: [{ type: "text", text: "需要 doc_id、local_path 或 title 之一" }], isError: true };
      const { comments } = await api.listComments(id);
      if (comments.length === 0) return { content: [{ type: "text", text: `文档 ${id} 暂无评论` }] };
      const lines = comments.map((c) => {
        const anchor = c.anchor?.quote ? ` [评:「${c.anchor.quote.slice(0, 50)}」]` : "";
        const bad = c.mismatch ? " ⚠锚点已失效" : "";
        const reply = c.parentId != null ? " [回复]" : "";
        return `- #${c.id} ${c.displayName}${reply}:${c.body}${anchor}${bad} (${c.createdAt})`;
      });
      return { content: [{ type: "text", text: `文档 ${id} 的评论(${comments.length} 条):\n${lines.join("\n")}` }] };
    },
  );

  // ---------- 更新文档并上云 ----------
  server.tool(
    "velora_update_doc",
    "把新的 Markdown 全文提交到云端(乐观锁;云端有他人更新时服务端做块级三方合并,冲突会返回明细)。content_md 为完整新全文。定位文档:local_path(已关联,同时写回本地文件)或 title/doc_id(纯云端文档,不写本地)",
    {
      local_path: z.string().optional().describe("本地 .md 文件路径(须已建立关联;提供则同时写回本地)"),
      content_md: z.string().describe("完整的新 Markdown 全文(不是增量)"),
      doc_id: z.number().int().optional().describe("云端文档 id(与 local_path 二选一)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含;重名返回候选;仅自己有权限的文档)"),
    },
    async ({ local_path, content_md, doc_id, title }) => {
      let abs: string | null = null;
      let docId: number;
      let baseVersion: number;
      if (local_path) {
        abs = resolve(local_path);
        const link = getLink(abs);
        if (!link) return { content: [{ type: "text", text: `「${abs}」尚未建立云端关联,先调用 velora_upload_doc;或改用 title/doc_id 直接更新云端` }], isError: true };
        docId = link.docId;
        baseVersion = link.version;
      } else if (doc_id != null) {
        docId = doc_id;
        const d = await api.getDoc(doc_id).catch(() => null);
        if (!d) return { content: [{ type: "text", text: `文档 ${doc_id} 不存在或无权限` }], isError: true };
        baseVersion = d.version;
      } else if (title) {
        const r = await resolveByTitle(api, title);
        if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
        docId = r.doc.id;
        baseVersion = r.doc.version;
      } else {
        return { content: [{ type: "text", text: "需要 local_path、doc_id 或 title 之一" }], isError: true };
      }
      try {
        const r = await api.updateContent(docId, baseVersion, content_md);
        if (abs) {
          writeFileSync(abs, content_md, "utf8");
          const link = getLink(abs);
          if (link) setLink(abs, { ...link, version: r.version });
        }
        const conflictNote = r.conflicts && r.conflicts.length > 0
          ? `\n注意:${r.conflicts.length} 处与云端同时修改,已保云端版;调用 velora_list_comments/get_doc 复核后可整体重提`
          : "";
        const mergedNote = r.merged && !(r.conflicts && r.conflicts.length > 0) ? "(云端有更新,已自动三方合并)" : "";
        return {
          content: [{
            type: "text",
            text: `已更新并上云:doc ${docId} → v${r.version} ${mergedNote}${conflictNote}${abs ? `\n本地文件已同步写回:${abs}` : ""}`,
          }],
        };
      } catch (e) {
        const err = e as { status?: number; message?: string };
        return {
          content: [{
            type: "text",
            text: `提交失败(${err.status ?? "网络"}):${err.message ?? String(e)}\n可先 velora_list_docs 查看当前版本;若基线过老,请用户在网页端打开文档取最新内容合并后再试。`,
          }],
          isError: true,
        };
      }
    },
  );

  // ---------- 关联表 ----------
  server.tool(
    "velora_get_linkage",
    "查看 本地文件 ↔ 云端文档 的关联表(路径、docId、最近版本)",
    {},
    async () => {
      const links = loadLinks();
      const lines = Object.entries(links).map(
        ([p, e]) => `- ${p} ↔ doc ${e.docId} 「${e.title}」 v${e.version}(关联于 ${e.linkedAt})`,
      );
      return { content: [{ type: "text", text: lines.length > 0 ? lines.join("\n") : "(暂无关联;用 velora_upload_doc 建立)" }] };
    },
  );
}
