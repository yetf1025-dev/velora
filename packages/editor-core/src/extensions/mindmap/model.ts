/**
 * 思维导图文档模型(零依赖:server 归一化链路经 MindmapNode 间接引用)。
 *
 * ```mindmap 围栏内存 MindDoc 的 JSON;节点数据与 simple-mind-map 同构,
 * xm 字段保存 XMind 原始 topic 的其余字段,导出时据此「补丁式」还原。
 */

export interface MindData {
  text: string;
  uid?: string;
  note?: string;
  hyperlink?: string;
  tag?: string[];
  icon?: string[];
  expand?: boolean;
  dir?: "left" | "right";
  customTextWidth?: number;
  fillColor?: string;
  color?: string;
  fontSize?: number;
  fontWeight?: string;
  /** XMind 原始 topic 中未映射的字段(attributedTitle/style/image/summaries…) */
  xm?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface MindNode {
  data: MindData;
  children: MindNode[];
}

export interface MindDoc {
  v: 1;
  layout: string;
  root: MindNode;
  theme?: { template: string; config: Record<string, unknown> };
  /** 来自 XMind:sheet 去掉 rootTopic 后的原样字段 + 其余画布 */
  xmind?: { sheet: Record<string, unknown>; otherSheets?: unknown[] };
}

export const MIND_LAYOUTS: { value: string; label: string }[] = [
  { value: "mindMap", label: "思维导图" },
  { value: "logicalStructure", label: "逻辑图(右)" },
  { value: "logicalStructureLeft", label: "逻辑图(左)" },
  { value: "organizationStructure", label: "组织结构" },
  { value: "catalogOrganization", label: "目录组织" },
  { value: "timeline", label: "时间轴" },
  { value: "fishbone", label: "鱼骨图" },
];

export function defaultMindDoc(title = "中心主题"): MindDoc {
  return {
    v: 1,
    layout: "mindMap",
    root: {
      data: { text: title },
      children: [1, 2, 3].map((i) => ({ data: { text: `分支主题 ${i}` }, children: [] })),
    },
  };
}

/** 按 uid 查节点(评论锚定用) */
export function findMindNode(doc: MindDoc, uid: string): MindNode | null {
  let found: MindNode | null = null;
  const walk = (n: MindNode): void => {
    if (found) return;
    if (n.data.uid === uid) {
      found = n;
      return;
    }
    n.children.forEach(walk);
  };
  walk(doc.root);
  return found;
}

let uidSeq = 0;
/** 为缺 uid 的节点补 uid。smm 运行时补的 uid 不落盘,评论锚定前须显式提交 */
export function ensureUids(doc: MindDoc): { doc: MindDoc; changed: boolean } {
  const clone = structuredClone(doc);
  let changed = false;
  const walk = (n: MindNode): void => {
    if (!n.data.uid) {
      n.data.uid = `mm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${uidSeq++}`;
      changed = true;
    }
    n.children.forEach(walk);
  };
  walk(clone.root);
  return { doc: clone, changed };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 宽容解析:旧格式(裸 root)也接受;无法识别返回 null */
export function parseMindSource(source: string): MindDoc | null {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  if (!isObj(raw)) return null;
  const root = isObj(raw.root) ? raw.root : isObj(raw.data) ? raw : null;
  if (!root || !isObj(root.data)) return null;
  const doc: MindDoc = {
    v: 1,
    layout: typeof raw.layout === "string" ? raw.layout : "mindMap",
    root: normalizeNode(root),
  };
  if (isObj(raw.theme) && typeof raw.theme.template === "string") {
    doc.theme = { template: raw.theme.template, config: isObj(raw.theme.config) ? raw.theme.config : {} };
  }
  if (isObj(raw.xmind) && isObj(raw.xmind.sheet)) {
    doc.xmind = { sheet: raw.xmind.sheet };
    if (Array.isArray(raw.xmind.otherSheets) && raw.xmind.otherSheets.length > 0) {
      doc.xmind.otherSheets = raw.xmind.otherSheets;
    }
  }
  return doc;
}

/** 编辑器运行态字段:不入库 */
const RUNTIME_KEYS = new Set(["isActive", "smmVersion", "_node", "_summary"]);

/** 统一节点形状:剥运行态字段/undefined,children 必为数组 */
export function normalizeNode(n: Record<string, unknown>): MindNode {
  const src = isObj(n.data) ? n.data : {};
  const data: MindData = { text: typeof src.text === "string" ? src.text : String(src.text ?? "") };
  for (const [k, v] of Object.entries(src)) {
    if (k === "text" || RUNTIME_KEYS.has(k) || v === undefined || v === null) continue;
    if (k === "expand" && v === true) continue;
    if (k === "generalization" && Array.isArray(v) && v.length === 0) continue;
    data[k] = v;
  }
  const children = Array.isArray(n.children)
    ? n.children.filter(isObj).map((c) => normalizeNode(c))
    : [];
  return { data, children };
}

/** 序列化:键序稳定(data 字段按插入序),2 空格缩进 */
export function serializeMindDoc(doc: MindDoc): string {
  const out: Record<string, unknown> = { v: 1, layout: doc.layout, root: doc.root };
  if (doc.theme) out.theme = doc.theme;
  if (doc.xmind) out.xmind = doc.xmind;
  return JSON.stringify(out, null, 2);
}

/** 围栏长度取正文最长反引号串 + 1(备注里出现 ``` 也不截断) */
export function mindFence(source: string): string {
  const runs = source.match(/`+/g) ?? [];
  const longest = runs.reduce((m, r) => Math.max(m, r.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}mindmap\n${source}\n${fence}`;
}

/** 独立导图文档的 Markdown:全文仅一个 mindmap 围栏 */
export function standaloneMindMarkdown(doc: MindDoc): string {
  return `${mindFence(serializeMindDoc(doc))}\n`;
}

/** 全文恰为一个 mindmap 围栏 → 返回其 source(独立导图文档),否则 null */
export function standaloneMindSource(md: string): string | null {
  const m = /^\s*(`{3,})mindmap[ \t]*\n([\s\S]*?)\n\1[ \t]*\s*$/.exec(md);
  if (!m) return null;
  const inner = m[2];
  if (new RegExp(`^${m[1]}`, "m").test(inner)) return null;
  return inner;
}

/** 从 simple-mind-map getData(true) 的结果构建 MindDoc(保留 xmind 附带信息) */
export function fromEditorData(
  data: { layout?: string; root: Record<string, unknown>; theme?: { template?: string; config?: Record<string, unknown> } },
  prev: MindDoc | null,
): MindDoc {
  const doc: MindDoc = {
    v: 1,
    layout: data.layout ?? prev?.layout ?? "mindMap",
    root: normalizeNode(data.root),
  };
  const tpl = data.theme?.template;
  const cfg = data.theme?.config ?? {};
  if (tpl && (tpl !== "default" || Object.keys(cfg).length > 0)) doc.theme = { template: tpl, config: cfg };
  if (prev?.xmind) doc.xmind = prev.xmind;
  return doc;
}

export function countNodes(n: MindNode): number {
  return 1 + n.children.reduce((s, c) => s + countNodes(c), 0);
}

/** 纯文本(去 HTML 标签,富文本节点也能落成可读文字) */
export function plainText(s: string): string {
  return s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
}

/** 大纲降级:导出 HTML/打印/AI 阅读用的 Markdown 嵌套列表 */
export function mindDocToOutline(doc: MindDoc): string {
  const lines: string[] = [`**${plainText(doc.root.data.text) || "思维导图"}**`, ""];
  const walk = (n: MindNode, depth: number): void => {
    const text = plainText(n.data.text) || " ";
    const link = n.data.hyperlink ? ` (${n.data.hyperlink})` : "";
    lines.push(`${"  ".repeat(depth)}- ${text}${link}`);
    if (n.data.note) {
      for (const l of plainText(n.data.note).split("\n")) {
        if (l.trim()) lines.push(`${"  ".repeat(depth + 1)}> ${l.trim()}`);
      }
    }
    for (const c of n.children) walk(c, depth + 1);
  };
  for (const c of doc.root.children) walk(c, 0);
  return lines.join("\n");
}

const escHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 大纲降级(HTML 版):导出/打印用,文本全部转义,仅 http(s) 链接可点 */
export function mindDocToHtml(doc: MindDoc): string {
  const item = (n: MindNode): string => {
    const text = escHtml(plainText(n.data.text) || " ");
    const link = n.data.hyperlink && /^https?:\/\//i.test(n.data.hyperlink)
      ? ` <a href="${escHtml(n.data.hyperlink)}">↗</a>`
      : "";
    const note = n.data.note ? `<div class="mindmap-note">${escHtml(plainText(n.data.note))}</div>` : "";
    const kids = n.children.length ? `<ul>${n.children.map(item).join("")}</ul>` : "";
    return `<li>${text}${link}${note}${kids}</li>`;
  };
  const title = escHtml(plainText(doc.root.data.text) || "思维导图");
  return `<section class="mindmap-outline"><strong>${title}</strong><ul>${doc.root.children.map(item).join("")}</ul></section>`;
}
