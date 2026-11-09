/// <reference path="./smm.d.ts" />
/**
 * XMind ⇄ MindDoc。
 * 导入:XMind Zen/2020+(content.json)自研映射,保留 id 与未映射字段(xm);
 *       XMind 8(content.xml)走 simple-mind-map 的旧格式解析。
 * 导出:「补丁式」重建——以 xm 为底,只覆盖本编辑器能改的字段,
 *       有原文件时复用其 zip(主题/资源/其余画布原样保留)。
 */
import JSZip from "jszip";
import { normalizeNode, plainText, type MindData, type MindDoc, type MindNode } from "./model";

type Topic = Record<string, unknown> & {
  id?: string;
  title?: string;
  children?: Record<string, Topic[] | undefined>;
};
type Sheet = Record<string, unknown> & { rootTopic: Topic; title?: string };

const STRUCT_TO_LAYOUT: Record<string, string> = {
  "org.xmind.ui.map.unbalanced": "mindMap",
  "org.xmind.ui.map": "mindMap",
  "org.xmind.ui.map.clockwise": "mindMap",
  "org.xmind.ui.map.anticlockwise": "mindMap",
  "org.xmind.ui.logic.right": "logicalStructure",
  "org.xmind.ui.logic.left": "logicalStructureLeft",
  "org.xmind.ui.org-chart.down": "organizationStructure",
  "org.xmind.ui.org-chart.up": "organizationStructure",
  "org.xmind.ui.tree.right": "catalogOrganization",
  "org.xmind.ui.tree.left": "catalogOrganization",
  "org.xmind.ui.fishbone.leftHeaded": "fishbone",
  "org.xmind.ui.fishbone.rightHeaded": "rightFishbone",
  "org.xmind.ui.timeline.horizontal": "timeline",
  "org.xmind.ui.timeline.vertical": "verticalTimeline",
};

const LAYOUT_TO_STRUCT: Record<string, string> = {
  mindMap: "org.xmind.ui.map.unbalanced",
  logicalStructure: "org.xmind.ui.logic.right",
  logicalStructureLeft: "org.xmind.ui.logic.left",
  organizationStructure: "org.xmind.ui.org-chart.down",
  catalogOrganization: "org.xmind.ui.tree.right",
  timeline: "org.xmind.ui.timeline.horizontal",
  timeline2: "org.xmind.ui.timeline.horizontal",
  verticalTimeline: "org.xmind.ui.timeline.vertical",
  verticalTimeline2: "org.xmind.ui.timeline.vertical",
  verticalTimeline3: "org.xmind.ui.timeline.vertical",
  fishbone: "org.xmind.ui.fishbone.leftHeaded",
  fishbone2: "org.xmind.ui.fishbone.leftHeaded",
  rightFishbone: "org.xmind.ui.fishbone.rightHeaded",
  rightFishbone2: "org.xmind.ui.fishbone.rightHeaded",
};

const UNBALANCED = "org.xmind.ui.map.unbalanced";
export const XMIND_ICON_PREFIX = "xmind_";

/** 已映射到 MindData 的 topic 字段;其余进 xm 原样保留 */
const MAPPED = new Set(["id", "title", "children", "branch", "markers", "labels", "customWidth"]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function notePlain(t: Topic): string | undefined {
  const notes = t.notes;
  if (!isObj(notes)) return undefined;
  const plain = isObj(notes.plain) ? notes.plain.content : undefined;
  if (typeof plain === "string") return plain;
  const html = isObj(notes.realHTML) ? notes.realHTML.content : undefined;
  return typeof html === "string" ? plainText(html) : undefined;
}

function rightNumber(root: Topic): number | null {
  const exts = Array.isArray(root.extensions) ? root.extensions : [];
  for (const e of exts) {
    if (!isObj(e) || e.provider !== UNBALANCED || !Array.isArray(e.content)) continue;
    for (const c of e.content) {
      if (isObj(c) && c.name === "right-number") {
        const n = Number(c.content);
        return Number.isFinite(n) ? n : null;
      }
    }
  }
  return null;
}

/** XMind 样式 → 显示用字段(原样式仍在 xm.style,导出不受影响) */
function styleToDisplay(style: unknown, data: MindData): void {
  if (!isObj(style) || !isObj(style.properties)) return;
  const p = style.properties as Record<string, unknown>;
  if (typeof p["svg:fill"] === "string" && p["svg:fill"] !== "none") data.fillColor = p["svg:fill"];
  if (typeof p["fo:color"] === "string") data.color = p["fo:color"];
  if (typeof p["fo:font-weight"] === "string") data.fontWeight = p["fo:font-weight"];
}

function topicToNode(t: Topic, isRoot = false): MindNode {
  const data: MindData = { text: typeof t.title === "string" ? t.title : "" };
  if (t.id) data.uid = t.id;
  if (Array.isArray(t.markers) && t.markers.length > 0) {
    data.icon = t.markers
      .filter((m): m is { markerId: string } => isObj(m) && typeof m.markerId === "string")
      .map((m) => XMIND_ICON_PREFIX + m.markerId);
  }
  const note = notePlain(t);
  if (note) data.note = note;
  if (typeof t.href === "string" && /^https?:\/\//.test(t.href)) data.hyperlink = t.href;
  if (Array.isArray(t.labels) && t.labels.length > 0) data.tag = t.labels.map(String);
  if (typeof t.customWidth === "number") data.customTextWidth = t.customWidth;
  styleToDisplay(t.style, data);

  const xm: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(t)) if (!MAPPED.has(k)) xm[k] = v;
  const attached = t.children?.attached ?? [];
  if (t.children) {
    const extra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(t.children)) if (k !== "attached") extra[k] = v;
    if (Object.keys(extra).length > 0) {
      xm.childrenExtra = extra;
      xm.attachedN = attached.length;
    }
  }
  if (Object.keys(xm).length > 0) data.xm = xm;
  const node: MindNode = { data, children: attached.map((c) => topicToNode(c)) };
  // 折叠态统一在尾部写入(含打开即全折叠:非根且有子节点一律收起,由使用者逐级展开),
  // 两条导入路径(原文件 folded / 打开即折叠)键序一致,serialize 往返稳定
  if (!isRoot && node.children.length > 0) data.expand = false;
  return node;
}

/** content.json(画布数组)→ MindDoc;只编辑第一张画布,其余原样保留 */
export function xmindSheetsToMindDoc(sheets: unknown[]): MindDoc {
  const first = sheets.find((s): s is Sheet => isObj(s) && isObj(s.rootTopic));
  if (!first) throw new Error("XMind 内容为空");
  const { rootTopic, ...sheetRest } = first;
  const root = topicToNode(rootTopic, true);
  const layout = STRUCT_TO_LAYOUT[String(rootTopic.structureClass ?? "")] ?? "logicalStructure";
  const rn = rightNumber(rootTopic);
  if (layout === "mindMap" && rn !== null && rn >= 0) {
    root.children.forEach((c, i) => {
      c.data.dir = i < rn ? "right" : "left";
    });
  }
  const others = sheets.filter((s) => s !== first);
  const doc: MindDoc = { v: 1, layout, root, xmind: { sheet: sheetRest } };
  if (others.length > 0) doc.xmind!.otherSheets = others;
  return doc;
}

export async function importXmind(input: ArrayBuffer | Uint8Array | Blob): Promise<MindDoc> {
  const zip = await JSZip.loadAsync(input);
  const json = zip.file("content.json");
  if (json) return xmindSheetsToMindDoc(JSON.parse(await json.async("string")) as unknown[]);
  const xml = zip.file("content.xml") ?? zip.file("/content.xml");
  if (!xml) throw new Error("不是有效的 XMind 文件");
  // XMind 8 旧格式:按需加载 simple-mind-map 的解析器(含 xml-js)
  const { default: smmXmind } = await import("simple-mind-map/src/parse/xmind.js");
  const tree = await smmXmind.parseXmindFile(input);
  return { v: 1, layout: "logicalStructure", root: normalizeNode(tree) };
}

// ── 导出 ─────────────────────────────────────────────

let idSeq = 0;
function newId(): string {
  idSeq += 1;
  return `vl${Date.now().toString(36)}${idSeq.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function attributedText(v: unknown): string | null {
  if (!Array.isArray(v)) return null;
  return v.map((s) => (isObj(s) && typeof s.text === "string" ? s.text : "")).join("");
}

function nodeToTopic(n: MindNode, ids: Set<string>): Topic {
  const d = n.data;
  const xm = (isObj(d.xm) ? { ...d.xm } : {}) as Record<string, unknown>;
  const childrenExtra = xm.childrenExtra as Record<string, unknown> | undefined;
  const attachedN = xm.attachedN as number | undefined;
  delete xm.childrenExtra;
  delete xm.attachedN;

  const id = d.uid && !ids.has(d.uid) ? d.uid : newId();
  ids.add(id);
  const t: Topic = { id, ...xm, title: d.text ?? "" };
  if (attributedText(t.attributedTitle) !== null && attributedText(t.attributedTitle) !== t.title) {
    delete t.attributedTitle;
  }
  if (d.expand === false && n.children.length > 0) t.branch = "folded";

  const markers = (d.icon ?? [])
    .filter((i) => i.startsWith(XMIND_ICON_PREFIX))
    .map((i) => ({ markerId: i.slice(XMIND_ICON_PREFIX.length) }));
  if (markers.length > 0) t.markers = markers;

  const prevNote = notePlain(xm as Topic);
  if (d.note) {
    if (prevNote !== d.note) t.notes = { plain: { content: d.note } };
  } else {
    delete t.notes;
  }

  if (d.hyperlink) t.href = d.hyperlink;
  else if (typeof t.href === "string" && /^https?:\/\//.test(t.href)) delete t.href;

  if (d.tag && d.tag.length > 0) {
    t.labels = d.tag.map((x) => (isObj(x) ? String((x as { text?: unknown }).text ?? "") : String(x)));
  }
  if (typeof d.customTextWidth === "number") t.customWidth = d.customTextWidth;
  else delete t.customWidth;

  const attached = n.children.map((c) => nodeToTopic(c, ids));
  const children: Record<string, unknown> = {};
  if (attached.length > 0) children.attached = attached;
  if (childrenExtra) {
    for (const [k, v] of Object.entries(childrenExtra)) {
      // 概要按子节点区间定位:子节点数变了区间就失真,宁可丢弃
      if (k === "summary" && attachedN !== attached.length) continue;
      children[k] = v;
    }
  }
  if (attachedN !== undefined && attachedN !== attached.length) delete t.summaries;
  if (Object.keys(children).length > 0) t.children = children as Topic["children"];
  else delete t.children;
  return t;
}

function setRightNumber(root: Topic, rn: number): void {
  const exts = (Array.isArray(root.extensions) ? root.extensions : []).filter(
    (e) => !(isObj(e) && e.provider === UNBALANCED),
  );
  exts.push({ provider: UNBALANCED, content: [{ name: "right-number", content: String(rn) }] });
  root.extensions = exts;
}

function collectIds(t: Topic, out: Set<string>): void {
  if (t.id) out.add(t.id);
  for (const list of Object.values(t.children ?? {})) for (const c of list ?? []) collectIds(c, out);
}

/** MindDoc → content.json 画布数组 */
export function mindDocToXmindSheets(doc: MindDoc, title?: string): Sheet[] {
  const ids = new Set<string>();
  const root = { ...doc.root };
  // mindMap 布局:XMind 用「前 right-number 个子节点在右」表达左右分布
  let rn: number | null = null;
  if (doc.layout === "mindMap") {
    const withDir = root.children.map((c, i) => ({
      c,
      right: (c.data.dir ?? (i % 2 === 0 ? "right" : "left")) === "right",
    }));
    root.children = [...withDir.filter((x) => x.right), ...withDir.filter((x) => !x.right)].map((x) => x.c);
    rn = withDir.filter((x) => x.right).length;
  }
  const rootTopic = nodeToTopic(root, ids);
  const prevStruct = String(rootTopic.structureClass ?? "");
  if (STRUCT_TO_LAYOUT[prevStruct] !== doc.layout) {
    rootTopic.structureClass = LAYOUT_TO_STRUCT[doc.layout] ?? "org.xmind.ui.logic.right";
  }
  if (rn !== null && rootTopic.structureClass === UNBALANCED) setRightNumber(rootTopic, rn);
  else if (Array.isArray(rootTopic.extensions)) {
    rootTopic.extensions = rootTopic.extensions.filter((e) => !(isObj(e) && e.provider === UNBALANCED));
  }
  if (!rootTopic.class) rootTopic.class = "topic";

  const sheetBase = doc.xmind?.sheet ?? {
    id: newId(),
    class: "sheet",
    title: title ?? "画布 1",
    topicPositioning: "fixed",
  };
  const sheet: Sheet = { ...sheetBase, rootTopic };
  if (Array.isArray(sheet.relationships)) {
    const alive = new Set<string>();
    collectIds(rootTopic, alive);
    sheet.relationships = sheet.relationships.filter(
      (r) => isObj(r) && alive.has(String(r.end1Id)) && alive.has(String(r.end2Id)),
    );
  }
  const others = (doc.xmind?.otherSheets ?? []) as Sheet[];
  return [sheet, ...others];
}

const CONTENT_XML_STUB = `<?xml version="1.0" encoding="UTF-8" standalone="no"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" version="2.0"><sheet id="velora-stub"><topic id="velora-stub-root"><title>请使用 XMind 2020 或更新版本打开此文件</title></topic><title>Sheet 1</title></sheet></xmap-content>`;

/**
 * 生成 .xmind。base = 原文件字节:复用其 zip,只替换 content.json,
 * 缩略图已过期 → 有新图则替换,否则删除并更新 manifest。
 */
export async function exportXmind(
  doc: MindDoc,
  opts: { base?: ArrayBuffer | Uint8Array | null; thumbnail?: Uint8Array | null; title?: string } = {},
): Promise<Uint8Array> {
  const sheets = mindDocToXmindSheets(doc, opts.title);
  let zip: JSZip | null = null;
  if (opts.base) {
    const b = await JSZip.loadAsync(opts.base).catch(() => null);
    if (b?.file("content.json")) zip = b;
  }
  const thumbPath = "Thumbnails/thumbnail.png";
  let manifest: { "file-entries": Record<string, unknown> } = { "file-entries": {} };
  if (zip) {
    const m = zip.file("manifest.json");
    if (m) {
      const parsed = JSON.parse(await m.async("string")) as unknown;
      if (isObj(parsed) && isObj(parsed["file-entries"])) manifest = parsed as typeof manifest;
    }
  } else {
    zip = new JSZip();
    zip.file(
      "metadata.json",
      JSON.stringify({ dataStructureVersion: "2", creator: { name: "Velora" }, layoutEngineVersion: "3" }),
    );
    zip.file("content.xml", CONTENT_XML_STUB);
  }
  zip.file("content.json", JSON.stringify(sheets));
  const entries = manifest["file-entries"];
  entries["content.json"] = entries["content.json"] ?? {};
  entries["metadata.json"] = entries["metadata.json"] ?? {};
  if (opts.thumbnail) {
    zip.file(thumbPath, opts.thumbnail);
    entries[thumbPath] = {};
  } else {
    zip.remove(thumbPath);
    delete entries[thumbPath];
  }
  zip.file("manifest.json", JSON.stringify(manifest));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
