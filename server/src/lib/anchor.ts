/**
 * 评论锚定:{ quote, prefix, suffix } 文本三元组(W3C Web Annotation 的 text-quote 简化版)。
 * 匹配策略:① prefix+quote+suffix 连续命中(前后文消歧) ② 退化 quote 单独首个命中。
 * miss → 调用方标记 mismatch(不删除)。
 */
import {
  findMindNode,
  parseMindSource,
  standaloneMindSource,
} from "@velora/editor-core/extensions/mindmap/model";

export type Anchor = { quote: string; prefix: string; suffix: string };

/** 导图节点锚点:uid 是稳定 id;quote 仅展示(节点纯文本) */
export interface MindNodeAnchor {
  kind: "mind-node";
  uid: string;
  quote: string;
}

export type AnyAnchor = Anchor | MindNodeAnchor;

export function isMindNodeAnchor(a: unknown): a is MindNodeAnchor {
  return (
    typeof a === "object" && a !== null && (a as { kind?: unknown }).kind === "mind-node" &&
    typeof (a as { uid?: unknown }).uid === "string"
  );
}

/** 导图文档里能否找到该 uid(纯函数零依赖;esbuild 会打进 bundle) */
export function mindAnchorResolvable(contentMd: string, uid: string): boolean {
  const source = standaloneMindSource(contentMd);
  if (!source) return false;
  const doc = parseMindSource(source);
  return !!doc && !!findMindNode(doc, uid);
}

/** 统一判别:锚点能否在文档中解析(文本 quote / 导图节点 uid) */
export function anchorHit(contentMd: string, anchor: AnyAnchor | null | undefined): boolean {
  if (isMindNodeAnchor(anchor)) return anchor.uid !== "" && mindAnchorResolvable(contentMd, anchor.uid);
  if (!anchor) return false;
  return locateAnchor(contentMd, anchor) >= 0;
}

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 去 Markdown 噪声字符:表格竖线/行内代码反引号/加粗斜体星号下划线/标题井号/引用等。
 *  用户选中的是渲染后文本,源码里这些符号不存在。
 *  两种模式互补:sp=替换成空格(跨表格单元格的选中,断词处本来就该有缝);
 *  del=直接删除(行内代码/加粗紧贴前后文时,如「字符;`host`」——替换成空格会
 *  在「字符;host」中间人为插缝导致 miss,删除则保持邻接)。 */
function stripMdNoise(s: string, mode: "sp" | "del" = "sp"): string {
  const re = /[|`*_#>~]/g;
  return (mode === "del" ? s.replace(re, "") : s.replace(re, " ")).replace(/\s+/g, " ").trim();
}

/** 把 md 源码近似成渲染文本:先解码 HTML 实体、去掉反斜杠转义,再去 md 噪声。
 *  序列化器会把 < > & 存成 &lt; &gt; &amp;、把 `\ ` * _ [ ] ~` 等存成反斜杠转义;
 *  只去噪声不解转义,选中「THREAD_NUM」「a & b」「[待填写]」这类内容必 miss
 *  (用户看到的原字符在源码里不存在)。&amp; 最后解码,保持 &amp;lt; → 字面 &lt; 语义。 */
function renderLike(s: string, mode: "sp" | "del" = "sp"): string {
  return stripMdNoise(
    s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\\([\\`*_{}\[\]()#+\-.!~|>])/g, "$1"),
    mode,
  );
}

/** 在 contentMd 中定位锚点;命中返回首个匹配下标,未命中 -1。
 *  两轮:①原文(空格规整)②去 md 噪声后(渲染文本选中场景) */
export function locateAnchor(contentMd: string, anchor: Anchor): number {
  const hay = normalize(contentMd);
  const quote = normalize(anchor.quote);
  if (!quote) return -1;
  const prefix = normalize(anchor.prefix ?? "");
  const suffix = normalize(anchor.suffix ?? "");

  if (prefix || suffix) {
    const joined = `${prefix} ${quote} ${suffix}`.trim();
    const idx = hay.indexOf(joined);
    if (idx >= 0) return idx;
    // 前后文单独消歧:prefix 尾部对齐 quote 起点
    if (prefix) {
      const pIdx = hay.lastIndexOf(prefix);
      if (pIdx >= 0 && hay.slice(pIdx + prefix.length).trimStart().startsWith(quote)) {
        return pIdx;
      }
    }
    if (suffix) {
      const sIdx = hay.indexOf(suffix);
      if (sIdx > quote.length && hay.slice(0, sIdx).trimEnd().endsWith(quote)) {
        return sIdx - quote.length;
      }
    }
  }
  const direct = hay.indexOf(quote);
  if (direct >= 0) return direct;

  // 第二轮:把源码近似成渲染文本(解实体/去转义/去噪声)再找。
  // 表格/行内代码/加粗内,以及含 _ < > & [ ] ~ 等被转义字符的选中都靠这一轮;
  // sp/del 两种去噪模式各试一次(代码紧贴前后文 vs 跨单元格选中的邻接差异)。
  // 调用方(anchorResolvable/mismatch 重校验)只判 >=0,返回近似文中下标即可。
  for (const mode of ["sp", "del"] as const) {
    const hay2 = renderLike(hay, mode);
    const quote2 = stripMdNoise(quote, mode);
    if (quote2 && hay2.includes(quote2)) return hay2.indexOf(quote2);
  }

  // 第三轮:空格不敏感。中西文混排时排版空格是噪声(源码/AI 生成文本「S 的视图」,
  // 复制/选区回填可能丢空格成「S的视图」),渲染等价但逐字符匹配 miss。
  // 只对无空格形态做子串兜底;mismatch 本就不删评论,误命中代价仅是高亮不准。
  const hay3 = stripMdNoise(renderLike(hay, "del"), "del").replace(/\s+/g, "");
  const quote3 = stripMdNoise(quote, "del").replace(/\s+/g, "");
  if (quote3 && hay3.includes(quote3)) return hay3.indexOf(quote3);
  return -1;
}

/** 锚点是否可定位(评论创建时的校验) */
export function anchorResolvable(contentMd: string, anchor: Anchor): boolean {
  return locateAnchor(contentMd, anchor) >= 0;
}

/**
 * 文档更新后重匹配该文档全部评论锚点:miss → mismatch=true(不删除),
 * 重新命中 → mismatch=false。返回是否有变更(调用方据此广播 commentsInvalidated)。
 */
export async function revalidateAnchors(docId: number, contentMd: string): Promise<boolean> {
  const { db } = await import("./db");
  const { comments } = await import("../schema");
  const { eq } = await import("drizzle-orm");
  const rows = await db
    .select({ id: comments.id, anchorJson: comments.anchorJson, mismatch: comments.mismatch, parentId: comments.parentId })
    .from(comments)
    .where(eq(comments.docId, docId));
  let changed = false;
  for (const row of rows) {
    // 回复不带锚(quote 空),重匹配必 miss 会误标失效——只校验顶层评论
    if (row.parentId != null) {
      if (row.mismatch) {
        await db.update(comments).set({ mismatch: false }).where(eq(comments.id, row.id));
        changed = true;
      }
      continue;
    }
    const anchor = row.anchorJson as AnyAnchor;
    const hit = anchorHit(contentMd, anchor);
    if (hit !== !row.mismatch) {
      await db.update(comments).set({ mismatch: !hit }).where(eq(comments.id, row.id));
      changed = true;
    }
  }
  return changed;
}
