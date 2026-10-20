/**
 * 三方块级合并(diff3 over top-level Markdown blocks)。
 *
 * 输入三方:base(客户端 baseVersion 的快照)/ ours(本次提交)/ theirs(云端 head)。
 * 三方都应是同一归一化管线的产物(docValidate.normalize),否则会产生伪冲突。
 *
 * 语义(同 git merge-file 的块级版):
 * - 只有 ours 改的块 → 采用 ours
 * - 只有 theirs 改的块 → 采用 theirs
 * - 两边改成一样 → 采用一份
 * - 两边改了同一块且不同 → **保留 theirs**(已发布状态更安全),
 *   冲突以 {base, ours, theirs} 全文返回——ours 一方不会丢
 *   (调用方另存 revision,可逐块找回)。
 *
 * 块切分:按空行切;围栏代码(```/~~~)、$$ 数学块、首部 frontmatter、
 * <svg> 原始块内部的空行不切分(保持原子块)。
 */

export type MergeConflict = { base: string | null; ours: string | null; theirs: string | null };
export type MergeResult = { merged: string; conflicts: MergeConflict[] };

/** 顶层块切分(围栏感知) */
export function splitBlocks(md: string): string[] {
  const lines = md.split("\n");
  const blocks: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null; // "```" | "~~~" | "$$" | "---" | "<svg"

  const flush = (): void => {
    const text = cur.join("\n").trim();
    if (text !== "") blocks.push(text);
    cur = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (fence === null) {
      if (trimmed.startsWith("```")) fence = "```";
      else if (trimmed.startsWith("~~~")) fence = "~~~";
      else if (trimmed === "$$") fence = "$$";
      else if (i === 0 && trimmed === "---") fence = "---";
      else if (trimmed.startsWith("<svg")) fence = "<svg";
    } else {
      const closes =
        (fence === "---" && trimmed === "---") ||
        (fence === "$$" && trimmed === "$$") ||
        (fence === "<svg" && trimmed.includes("</svg>")) ||
        ((fence === "```" || fence === "~~~") && trimmed.startsWith(fence));
      if (closes) {
        cur.push(line);
        const nextBlank = i + 1 < lines.length && lines[i + 1].trim() === "";
        if (nextBlank || i === lines.length - 1 || fence === "---" || fence === "<svg") {
          flush();
          fence = null;
        }
        continue;
      }
    }

    if (fence === null && trimmed === "") {
      flush();
    } else {
      cur.push(line);
    }
  }
  flush();
  return blocks;
}

/** LCS 匹配:返回 a[i] → b 中匹配下标(null = 无匹配)。
 *  块数通常在几十到几百,O(n·m) 足够;内容相等才匹配。 */
function matchIndices(a: string[], b: string[]): (number | null)[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const result: (number | null)[] = new Array(n).fill(null);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      result[i] = j;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return result;
}

/** diff3:以「两边都未改动的 base 块」为锚点,把不稳定区按变更方归并 */
export function mergeThreeWay(baseMd: string, oursMd: string, theirsMd: string): MergeResult {
  const B = splitBlocks(baseMd);
  const A = splitBlocks(oursMd);
  const C = splitBlocks(theirsMd);

  const aMatch = matchIndices(B, A); // base i → ours 下标
  const cMatch = matchIndices(B, C); // base i → theirs 下标

  const merged: string[] = [];
  const conflicts: MergeConflict[] = [];

  let lastStableBase = -1; // 上一个稳定块的 base 下标
  let aPrev = -1; // ours 已消费到的下标(含)
  let cPrev = -1; // theirs 已消费到的下标(含)

  /** 处理一段不稳定区:base (lastStableBase, bBaseEnd),ours [aStart,aEnd),theirs [cStart,cEnd) */
  const resolveChunk = (bBaseEnd: number, aStart: number, aEnd: number, cStart: number, cEnd: number): void => {
    const bStart = lastStableBase + 1;
    if (aStart === aEnd && cStart === cEnd) return; // 双方都没动
    const baseSeg = B.slice(bStart, bBaseEnd).join("\n\n");
    const oursSeg = A.slice(aStart, aEnd).join("\n\n");
    const theirsSeg = C.slice(cStart, cEnd).join("\n\n");

    if (oursSeg === theirsSeg) {
      // 两边做了相同修改(或都删除)
      if (oursSeg !== "") merged.push(...splitBlocks(oursSeg));
      return;
    }
    if (baseSeg === "" && oursSeg !== "" && theirsSeg !== "") {
      // 同点纯插入相遇(如双端各自追加):比 git 更宽容,两边都保留
      // (先 theirs 已发布内容,后 ours 本次提交)
      merged.push(...splitBlocks(theirsSeg), ...splitBlocks(oursSeg));
      return;
    }
    if (oursSeg === baseSeg) {
      if (theirsSeg !== "") merged.push(...splitBlocks(theirsSeg));
      return;
    }
    if (theirsSeg === baseSeg) {
      if (oursSeg !== "") merged.push(...splitBlocks(oursSeg));
      return;
    }
    // 双方改了同一区域且不同 → 保留 theirs(已发布),冲突记录双方全文
    if (theirsSeg !== "") merged.push(...splitBlocks(theirsSeg));
    conflicts.push({
      base: baseSeg === "" ? null : baseSeg,
      ours: oursSeg === "" ? null : oursSeg,
      theirs: theirsSeg === "" ? null : theirsSeg,
    });
  };

  for (let bi = 0; bi < B.length; bi++) {
    if (aMatch[bi] !== null && cMatch[bi] !== null) {
      resolveChunk(bi, aPrev + 1, aMatch[bi]!, cPrev + 1, cMatch[bi]!);
      merged.push(B[bi]);
      lastStableBase = bi;
      aPrev = aMatch[bi]!;
      cPrev = cMatch[bi]!;
    }
  }
  // 尾部不稳定区
  resolveChunk(B.length, aPrev + 1, A.length, cPrev + 1, C.length);

  return { merged: merged.join("\n\n"), conflicts };
}
