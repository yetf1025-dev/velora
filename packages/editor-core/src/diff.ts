/**
 * 顶层块切分 + LCS 匹配 + 块级差异(编辑器/Web/服务端共用)。
 *
 * splitBlocks:按空行切顶层块;围栏代码(```/~~~
)、$$ 数学块、
 * 首部 frontmatter、<svg> 原始块内部的空行不切分(保持原子块)。
 *
 * diffBlocks(oldMd, newMd):产出逐块差异行,供版本历史「与当前差异」视图消费。
 */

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

/** LCS 匹配:a[i] → b 中匹配下标(null = 无匹配)。内容相等才匹配。 */
export function matchIndices(a: string[], b: string[]): (number | null)[] {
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

export type DiffRow =
  | { kind: "same"; text: string }
  /** 仅在 old:换成 new 时会消失 */
  | { kind: "removed"; text: string }
  /** 仅在 new:换成 new 时会出现 */
  | { kind: "added"; text: string }
  /** 同一位置两边都改:oldText → newText */
  | { kind: "modified"; oldText: string; newText: string };

/** 块级差异:old/new 逐块对比(未变化块默认折叠,由 UI 决定是否展示) */
export function diffBlocks(oldMd: string, newMd: string): DiffRow[] {
  const A = splitBlocks(oldMd);
  const B = splitBlocks(newMd);
  const aMatch = matchIndices(A, B);

  const rows: DiffRow[] = [];
  let aPrev = -1;
  let bPrev = -1;

  const emitChange = (aStart: number, aEnd: number, bStart: number, bEnd: number): void => {
    const oldSeg = A.slice(aStart, aEnd);
    const newSeg = B.slice(bStart, bEnd);
    if (oldSeg.length === 0) {
      for (const t of newSeg) rows.push({ kind: "added", text: t });
      return;
    }
    if (newSeg.length === 0) {
      for (const t of oldSeg) rows.push({ kind: "removed", text: t });
      return;
    }
    // 两边都改:按位置配对;多出的落 added/removed
    const pairs = Math.min(oldSeg.length, newSeg.length);
    for (let k = 0; k < pairs; k++) {
      if (oldSeg[k] === newSeg[k]) {
        rows.push({ kind: "same", text: oldSeg[k] });
      } else {
        rows.push({ kind: "modified", oldText: oldSeg[k], newText: newSeg[k] });
      }
    }
    for (let k = pairs; k < newSeg.length; k++) rows.push({ kind: "added", text: newSeg[k] });
    for (let k = pairs; k < oldSeg.length; k++) rows.push({ kind: "removed", text: oldSeg[k] });
  };

  for (let i = 0; i < A.length; i++) {
    if (aMatch[i] !== null) {
      emitChange(aPrev + 1, i, bPrev + 1, aMatch[i]!);
      rows.push({ kind: "same", text: A[i] });
      aPrev = i;
      bPrev = aMatch[i]!;
    }
  }
  emitChange(aPrev + 1, A.length, bPrev + 1, B.length);
  return rows;
}
