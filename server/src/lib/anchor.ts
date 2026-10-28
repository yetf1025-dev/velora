/**
 * 评论锚定:{ quote, prefix, suffix } 文本三元组(W3C Web Annotation 的 text-quote 简化版)。
 * 匹配策略:① prefix+quote+suffix 连续命中(前后文消歧) ② 退化 quote 单独首个命中。
 * miss → 调用方标记 mismatch(不删除)。
 */
export type Anchor = { quote: string; prefix: string; suffix: string };

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 去 Markdown 噪声字符:表格竖线/行内代码反引号/加粗斜体星号下划线/标题井号/引用等。
 *  用户选中的是渲染后文本,源码里这些符号不存在——表格行、加粗段必 miss 的根因。 */
function stripMdNoise(s: string): string {
  return s.replace(/[|`*_#>~]/g, " ").replace(/\s+/g, " ").trim();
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

  // 第二轮:两边都去掉 md 噪声字符再找(表格/行内代码/加粗内的选中文字)。
  // 调用方(anchorResolvable/mismatch 重校验)只判 >=0,返回噪声文中下标即可。
  const hay2 = stripMdNoise(hay);
  const quote2 = stripMdNoise(quote);
  if (!quote2) return -1;
  return hay2.indexOf(quote2);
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
