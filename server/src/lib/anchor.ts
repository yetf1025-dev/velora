/**
 * 评论锚定:{ quote, prefix, suffix } 文本三元组(W3C Web Annotation 的 text-quote 简化版)。
 * 匹配策略:① prefix+quote+suffix 连续命中(前后文消歧) ② 退化 quote 单独首个命中。
 * miss → 调用方标记 mismatch(不删除)。
 */
export type Anchor = { quote: string; prefix: string; suffix: string };

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 在 contentMd 中定位锚点;命中返回首个匹配下标,未命中 -1 */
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
  return hay.indexOf(quote);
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
    .select({ id: comments.id, anchorJson: comments.anchorJson, mismatch: comments.mismatch })
    .from(comments)
    .where(eq(comments.docId, docId));
  let changed = false;
  for (const row of rows) {
    const anchor = row.anchorJson as Anchor;
    const hit = anchorResolvable(contentMd, anchor);
    if (hit !== !row.mismatch) {
      await db.update(comments).set({ mismatch: !hit }).where(eq(comments.id, row.id));
      changed = true;
    }
  }
  return changed;
}
