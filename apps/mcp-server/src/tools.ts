/**
 * Velora MCP 工具注册(stdio 与 server /api/mcp 共用同一实现)。
 * 定位文档三种方式:doc_id / local_path(已关联)/ title(标题,精确→包含,重名返回候选)。
 * 文件系统语义:stdio 与 AI 客户端同机,local_path 可读;HTTP 接入时工具跑在服务端,
 * 读不到客户端文件,此时只走 content_md(正文直传),见 ToolEnv.localFs。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { VeloraApi, DocSummary } from "./api.js";
import { getLink, loadLinks, setLink } from "./linkage.js";

/** 与服务端 anchor.ts 同构的锚点定位(client 侧预校验,提前给出修正指引,不打 422 才发现) */
function locateAnchorLocal(contentMd: string, quote: string, prefix = "", suffix = ""): boolean {
  const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
  const hay = norm(contentMd);
  const q = norm(quote);
  if (!q) return false;
  if ((norm(prefix) || norm(suffix)) && hay.includes(`${norm(prefix)} ${q} ${norm(suffix)}`.trim())) return true;
  return hay.includes(q);
}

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

/** 正文里引用的相对路径资产(远端模式无法读取,需要据此提示用户) */
function localRefs(md: string): string[] {
  const out: string[] = [];
  for (const m of md.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
    const src = m[1].split(" ")[0];
    if (/^(https?:|data:|\/|#)/.test(src) || out.includes(src)) continue;
    out.push(src);
  }
  return out;
}

/** doc_id / local_path / title 三选一 → 云端文档 id(失败返回给 AI 的指引文本) */
async function resolveDocId(
  api: VeloraApi,
  env: ToolEnv,
  args: { doc_id?: number; local_path?: string; title?: string },
): Promise<{ ok: true; id: number } | { ok: false; message: string }> {
  if (args.doc_id != null) return { ok: true, id: args.doc_id };
  if (args.local_path) {
    if (!env.localFs) {
      return { ok: false, message: "远程接入下没有本地关联表,请改用 title(文档标题)或 doc_id 定位。" };
    }
    const link = getLink(args.local_path);
    if (!link) return { ok: false, message: `「${args.local_path}」尚未建立云端关联,先调用 velora_upload_doc` };
    return { ok: true, id: link.docId };
  }
  if (args.title) {
    const r = await resolveByTitle(api, args.title);
    if (!r.ok) return r;
    return { ok: true, id: r.doc.id };
  }
  return { ok: false, message: "需要 doc_id、local_path 或 title 之一" };
}

/** 工具运行环境:localFs=工具进程能否读写 AI 客户端所在机器的文件 */
export type ToolEnv = { localFs: boolean };

const REMOTE_HINT =
  "当前是远程 HTTP 接入,工具跑在 Velora 服务端,读不到你本机的文件。请你自己读出文件内容,再用 content_md 传全文(可同时给 title)。";

export function registerTools(server: McpServer, api: VeloraApi, env: ToolEnv = { localFs: true }): void {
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

  // ---------- 读取文档 ----------
  server.tool(
    "velora_get_doc",
    "读取云端文档:返回标题、版本、权限与 Markdown 全文。定位文档三选一:doc_id / local_path(已关联)/ title(标题,支持模糊;重名会返回候选列表)。改写文档前先调它取最新全文与版本",
    {
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含匹配;仅在自己有权限的文档中解析)"),
    },
    async (args) => {
      const r = await resolveDocId(api, env, args);
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      const d = await api.getDoc(r.id).catch(() => null);
      if (!d) return { content: [{ type: "text", text: `文档 ${r.id} 不存在或无权限` }], isError: true };
      return {
        content: [{
          type: "text",
          text: `文档 ${d.id} 「${d.title}」 v${d.version} ${d.role}${d.canEdit ? "" : "(只读)"}\n\n${d.contentMd}`,
        }],
      };
    },
  );

  // ---------- 文档上云(正文直传 / 本地文件) ----------
  server.tool(
    "velora_upload_doc",
    env.localFs
      ? "把 Markdown 上传到云端新建文档。两种给法:content_md 直接传全文,或 local_path 读取本机 .md 文件(正文引用的相对路径图片一并上云,并建立 本地路径↔云端id 关联)。返回云端文档 id"
      : "把 Markdown 上传到云端新建文档:用 content_md 传全文(你先读出文件内容,工具在服务端跑,读不到你本机路径)。返回云端文档 id",
    {
      content_md: z.string().optional().describe("Markdown 全文(与 local_path 二选一;远程 HTTP 接入时用这个)"),
      local_path: z
        .string()
        .optional()
        .describe(
          env.localFs
            ? "本地 .md 文件绝对路径(与 content_md 二选一;同机 stdio 接入可用)"
            : "远程接入不可用(服务端读不到你本机文件);请改用 content_md",
        ),
      title: z.string().optional().describe("云端标题;缺省时取文件名或正文首个标题"),
      folder_id: z.number().int().nullable().optional().describe("目标目录 id;默认根目录"),
    },
    async ({ content_md, local_path, title, folder_id }) => {
      let md: string;
      let abs: string | null = null;
      let assets: { srcPath: string; bytes: Uint8Array; mime: string }[] = [];

      if (typeof content_md === "string" && content_md.trim() !== "") {
        md = content_md;
        if (local_path && env.localFs) abs = resolve(local_path);
      } else if (local_path) {
        if (!env.localFs) {
          return { content: [{ type: "text", text: REMOTE_HINT }], isError: true };
        }
        abs = resolve(local_path);
        try {
          md = readFileSync(abs, "utf8");
        } catch (e) {
          return {
            content: [{
              type: "text",
              text: `读取失败:${(e as Error).message}\n若该文件不在本服务所在机器上,请读出内容后用 content_md 传全文。`,
            }],
            isError: true,
          };
        }
        assets = collectAssets(md, abs);
      } else {
        return { content: [{ type: "text", text: "需要 content_md(正文全文)或 local_path(本机文件路径)之一" }], isError: true };
      }

      const name = title ?? (abs ? basename(abs).replace(/\.(md|markdown|txt)$/i, "") : null);
      const r = await api.uploadDoc(name, md, assets, folder_id ?? null);
      if (abs) {
        setLink(abs, { docId: r.id, title: name ?? abs, version: r.version, linkedAt: new Date().toISOString() });
      }
      const missing = assets.length === 0 ? localRefs(md) : [];
      return {
        content: [{
          type: "text",
          text:
            `已上云:云端文档 id=${r.id} v${r.version}${name ? `,标题「${name}」` : ""}` +
            `${assets.length > 0 ? `,资产 ${assets.length} 个` : ""}` +
            `${abs ? `\n关联已建立:${abs} ↔ doc ${r.id}` : ""}` +
            `${missing.length > 0 ? `\n注意:正文引用了 ${missing.length} 个相对路径图片未上传(${missing.slice(0, 3).join("、")}${missing.length > 3 ? " 等" : ""}),可在网页端补图。` : ""}`,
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
      const r = await resolveDocId(api, env, { doc_id, local_path, title });
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      const id = r.id;
      const { comments } = await api.listComments(id);
      if (comments.length === 0) return { content: [{ type: "text", text: `文档 ${id} 暂无评论` }] };
      const lines = comments.map((c) => {
        const anchor = c.anchor?.quote ? ` [评:「${c.anchor.quote.slice(0, 50)}」]` : "";
        const bad = c.mismatch ? " ⚠锚点已失效" : "";
        const reply = c.parentId != null ? " [回复]" : "";
        const ai = c.viaAi ? "🤖" : "";
        const done = c.resolved ? " [已解决]" : "";
        return `- #${c.id} ${ai}${c.displayName}${reply}:${c.body}${anchor}${bad}${done} (${c.createdAt})`;
      });
      return { content: [{ type: "text", text: `文档 ${id} 的评论(${comments.length} 条):\n${lines.join("\n")}` }] };
    },
  );

  // ---------- 创建评论(AI 经 MCP 发表,云端带 🤖 标识) ----------
  server.tool(
    "velora_add_comment",
    "在文档上发表评论(经 MCP 发表的会带 AI 标识 🤖)。两种形态:①锚定评论——quote 必须是正文里逐字存在的片段(先调 velora_get_doc 取全文,从正文中原样复制,不要自己改写/翻译/加省略号),prefix/suffix 可选用于消歧;②回复——给 parent_id(引用某条已有评论,无需锚点)。改写文档前把理由留在锚定评论里,是「AI 提意见 → 人决策」的协作环",
    {
      body: z.string().describe("评论内容"),
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含;仅自己有权限的文档)"),
      quote: z.string().optional().describe("锚定的原文片段:必须与 velora_get_doc 返回的正文字面一致(空格/标点也不改)"),
      prefix: z.string().optional().describe("锚点前文(可选,帮助消歧;同样须来自正文)"),
      suffix: z.string().optional().describe("锚点后文(可选,帮助消歧;同样须来自正文)"),
      parent_id: z.number().int().optional().describe("回复的目标评论 id(给了它就不需要 quote/prefix/suffix)"),
    },
    async ({ body, doc_id, local_path, title, quote, prefix, suffix, parent_id }) => {
      const r = await resolveDocId(api, env, { doc_id, local_path, title });
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      if (parent_id == null && !quote?.trim()) {
        return { content: [{ type: "text", text: "顶层评论需要 quote(正文字面片段);或者给 parent_id 表示回复某条评论" }], isError: true };
      }
      // 客户端预校验(服务端 anchorHit 同构):提前发现 quote 不在正文,省一轮 422
      let anchor: { quote: string; prefix: string; suffix: string } | null = null;
      if (parent_id == null) {
        const d = await api.getDoc(r.id).catch(() => null);
        if (!d) return { content: [{ type: "text", text: `文档 ${r.id} 不存在或无权限` }], isError: true };
        if (!locateAnchorLocal(d.contentMd, quote!, prefix, suffix)) {
          return {
            content: [{
              type: "text",
              text: `quote 在正文中找不到(空格规整后逐字匹配)。请从 velora_get_doc 返回的正文里原样复制片段,不要改写。若正文刚被更新过,先重新 get_doc。`,
            }],
            isError: true,
          };
        }
        anchor = { quote: quote!.trim(), prefix: prefix?.trim() ?? "", suffix: suffix?.trim() ?? "" };
      }
      try {
        const { comment } = await api.addComment(r.id, body, anchor, parent_id ?? null);
        const ai = comment.viaAi ? "🤖" : "";
        const at = comment.anchor?.quote ? ` 锚定「${comment.anchor.quote.slice(0, 30)}」` : "";
        return {
          content: [{
            type: "text",
            text: `已评论:#${comment.id} ${ai}${comment.displayName} 「${comment.body.slice(0, 40)}」${at}${comment.parentId != null ? ` (回复 #${comment.parentId})` : ""}`,
          }],
        };
      } catch (e) {
        const err = e as { status?: number; code?: string; message?: string };
        if (err.code === "ANCHOR_MISS") {
          return {
            content: [{ type: "text", text: `锚定片段在云端正文中不存在(文档可能刚被更新)。重新 velora_get_doc 取全文,原样复制片段后重试。` }],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: `评论失败(${err.status ?? "网络"}):${err.message ?? String(e)}` }],
          isError: true,
        };
      }
    },
  );

  // ---------- 评论解决/删除 ----------
  server.tool(
    "velora_resolve_comment",
    "标记评论已解决/重新打开(作者本人或文档 editor 及以上)。AI 完成按评论的修改后,用它关闭对应评论形成闭环",
    {
      comment_id: z.number().int().describe("评论 id"),
      resolved: z.boolean().describe("true=标记解决,false=重新打开"),
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含;仅自己有权限的文档)"),
    },
    async ({ comment_id, resolved, doc_id, local_path, title }) => {
      const r = await resolveDocId(api, env, { doc_id, local_path, title });
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      try {
        await api.resolveComment(r.id, comment_id, resolved);
        return { content: [{ type: "text", text: `评论 #${comment_id} 已${resolved ? "标记解决" : "重新打开"}` }] };
      } catch (e) {
        return { content: [{ type: "text", text: `操作失败(${(e as { status?: number }).status ?? "网络"}):${(e as Error).message}` }], isError: true };
      }
    },
  );

  server.tool(
    "velora_delete_comment",
    "删除评论(连同其全部回复;仅作者本人或文档 editor 及以上)。谨慎使用",
    {
      comment_id: z.number().int().describe("评论 id"),
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含;仅自己有权限的文档)"),
    },
    async ({ comment_id, doc_id, local_path, title }) => {
      const r = await resolveDocId(api, env, { doc_id, local_path, title });
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      try {
        await api.deleteComment(r.id, comment_id);
        return { content: [{ type: "text", text: `评论 #${comment_id} 已删除(含其回复)` }] };
      } catch (e) {
        return { content: [{ type: "text", text: `删除失败(${(e as { status?: number }).status ?? "网络"}):${(e as Error).message}` }], isError: true };
      }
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
        if (!env.localFs) {
          return { content: [{ type: "text", text: `远程接入读不到你本机文件,请用 title(文档标题)或 doc_id 定位后提交 content_md。` }], isError: true };
        }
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
          ? `\n注意:${r.conflicts.length} 处与云端同时修改,已保云端版;调用 velora_get_doc/velora_get_comments 复核后可整体重提`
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
            text: `提交失败(${err.status ?? "网络"}):${err.message ?? String(e)}\n可调用 velora_get_doc 取最新全文与版本,合并他人改动后重试。`,
          }],
          isError: true,
        };
      }
    },
  );

  // ---------- 重命名 ----------
  server.tool(
    "velora_rename_doc",
    "重命名云端文档标题(editor 及以上;≤200 字)。不改正文内容",
    {
      title: z.string().describe("新标题(非空,≤200 字)"),
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title_old: z.string().optional().describe("按当前标题定位文档(避免与 title 参数混淆,用这个名字)"),
    },
    async ({ title, doc_id, local_path, title_old }) => {
      const r = await resolveDocId(api, env, { doc_id, local_path, title: title_old });
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      try {
        await api.renameDoc(r.id, title);
        const link = local_path ? getLink(resolve(local_path)) : null;
        if (link) setLink(resolve(local_path!), { ...link, title });
        return { content: [{ type: "text", text: `已重命名:doc ${r.id} → 「${title}」` }] };
      } catch (e) {
        return { content: [{ type: "text", text: `重命名失败(${(e as { status?: number }).status ?? "网络"}):${(e as Error).message}` }], isError: true };
      }
    },
  );

  // ---------- 目录 ----------
  server.tool(
    "velora_list_folders",
    "列出我创建的目录树(名称与层级)。转移文档/建目录前先看它",
    {},
    async () => {
      const { folders } = await api.listFolders();
      if (folders.length === 0) return { content: [{ type: "text", text: "暂无目录(用 velora_create_folder 创建)" }] };
      // parentId 关系渲染成缩进树
      const byParent = new Map<number | null, typeof folders>();
      for (const f of folders) {
        const list = byParent.get(f.parentId) ?? [];
        list.push(f);
        byParent.set(f.parentId, list);
      }
      const lines: string[] = [];
      const walk = (pid: number | null, depth: number): void => {
        for (const f of byParent.get(pid) ?? []) {
          lines.push(`${"  ".repeat(depth)}- id=${f.id} 「${f.name}」`);
          walk(f.id, depth + 1);
        }
      };
      walk(null, 0);
      return { content: [{ type: "text", text: `目录(${folders.length} 个):\n${lines.join("\n")}` }] };
    },
  );

  server.tool(
    "velora_create_folder",
    "创建目录(可指定 parent_id 嵌套;缺省建在根)。返回目录 id",
    {
      name: z.string().describe("目录名(非空)"),
      parent_id: z.number().int().nullable().optional().describe("父目录 id;缺省根目录"),
    },
    async ({ name, parent_id }) => {
      try {
        const r = await api.createFolder(name.trim(), parent_id ?? null);
        return { content: [{ type: "text", text: `已创建目录:id=${r.id} 「${r.name}」${r.parentId != null ? `(在 id=${r.parentId} 下)` : "(根目录)"}` }] };
      } catch (e) {
        return { content: [{ type: "text", text: `创建失败(${(e as { status?: number }).status ?? "网络"}):${(e as Error).message}` }], isError: true };
      }
    },
  );

  // ---------- 转移文档到目录 ----------
  server.tool(
    "velora_move_doc",
    "把文档移入目录(或移到根)。manager 及以上;目录必须是自己创建的。整理文档库用:先 velora_list_folders 看目录,没有合适的就 velora_create_folder",
    {
      folder_id: z.number().int().nullable().describe("目标目录 id;null=移到根目录"),
      doc_id: z.number().int().optional().describe("云端文档 id"),
      local_path: z.string().optional().describe("本地文件路径(用其已关联的云端文档)"),
      title: z.string().optional().describe("文档标题(精确优先,退化包含;仅自己有权限的文档)"),
    },
    async ({ folder_id, doc_id, local_path, title }) => {
      const r = await resolveDocId(api, env, { doc_id, local_path, title });
      if (!r.ok) return { content: [{ type: "text", text: r.message }], isError: true };
      if (folder_id != null) {
        // 目录名更常用:支持按名定位?——目录属于个人,数量少,直接列出避免猜
        const { folders } = await api.listFolders();
        if (!folders.some((f) => f.id === folder_id)) {
          const names = folders.map((f) => `id=${f.id} 「${f.name}」`).join("、");
          return {
            content: [{ type: "text", text: `目录 ${folder_id} 不存在(只允许移入自己创建的目录)。现有目录:${names || "(无,先 velora_create_folder)"}` }],
            isError: true,
          };
        }
      }
      try {
        await api.moveDoc(r.id, folder_id);
        const to = folder_id == null ? "根目录" : `目录 ${folder_id}`;
        return { content: [{ type: "text", text: `已转移:doc ${r.id} → ${to}` }] };
      } catch (e) {
        return { content: [{ type: "text", text: `转移失败(${(e as { status?: number }).status ?? "网络"}):${(e as Error).message}` }], isError: true };
      }
    },
  );

  // ---------- 关联表 ----------
  server.tool(
    "velora_get_linkage",
    "查看 本地文件 ↔ 云端文档 的关联表(路径、docId、最近版本)",
    {},
    async () => {
      if (!env.localFs) {
        return { content: [{ type: "text", text: "远程 HTTP 接入没有本地关联表(关联表是本机视角);按标题定位文档即可。" }] };
      }
      const links = loadLinks();
      const lines = Object.entries(links).map(
        ([p, e]) => `- ${p} ↔ doc ${e.docId} 「${e.title}」 v${e.version}(关联于 ${e.linkedAt})`,
      );
      return { content: [{ type: "text", text: lines.length > 0 ? lines.join("\n") : "(暂无关联;用 velora_upload_doc 建立)" }] };
    },
  );
}
