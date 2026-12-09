/**
 * 代码块行号(codeLineNumbers.ts):逻辑行切分。
 *
 * 踩过的坑(2026-11-25):重写 CodeBlockWebView 时把 `code.split("\n")` 写成了 `code.split("\\n")` ——
 * 后者切的是"反斜杠 + n"两个字符,永远只切出 1 段,于是 7 行代码只显示一个行号「1」。
 * 端到端验证从第一次运行就在报「行号 1 / 逻辑行 7」,我连着三次以为是脚本的量法问题去改脚本,
 * 测试一直红、没被我改绿 —— 是对的。这里用纯函数把"行号数 = 逻辑行数"钉死。
 */
import { describe, expect, it } from "vitest";
import { lineRanges } from "../src/components/codeLineNumbers";

describe("lineRanges:按换行符切出每个逻辑行", () => {
  it("7 行代码 → 7 个逻辑行", () => {
    expect(lineRanges("a\nb\nc\nd\ne\nf\ng")).toHaveLength(7);
  });

  it("单行(没有换行符)→ 1 个逻辑行", () => {
    expect(lineRanges("const a = 1;")).toEqual([[0, 12]]);
  });

  it("空字符串 → 0 个逻辑行", () => {
    expect(lineRanges("")).toEqual([]);
  });

  it("范围首尾相接、覆盖全文:第 i 行的 end 是第 i+1 行的 start(中间隔着换行符)", () => {
    const text = "aaa\nbb\nc";
    const ranges = lineRanges(text);
    expect(ranges).toEqual([
      [0, 3],
      [4, 6],
      [7, 8],
    ]);
    // 每个范围切出来的正好是那一行的文字
    expect(ranges.map(([from, to]) => text.slice(from, to))).toEqual(["aaa", "bb", "c"]);
  });

  it("空行也算一个逻辑行(行号不能跳号)", () => {
    expect(lineRanges("a\n\n\nb")).toEqual([
      [0, 1],
      [2, 2],
      [3, 3],
      [4, 5],
    ]);
  });

  it("以换行符结尾:最后那个空段也算一行(与编辑器里光标能落到下一行一致)", () => {
    expect(lineRanges("a\n")).toEqual([
      [0, 1],
      [2, 2],
    ]);
  });

  it("CRLF:\\r 留在行尾,不影响行数", () => {
    const ranges = lineRanges("a\r\nb\r\n");
    expect(ranges).toHaveLength(3);
  });

  it("「反斜杠 + n」两个字符不是换行:不能被切开", () => {
    // 这就是那次 bug 的反面:字符串里出现字面的 \n(两个字符)时,它只是普通字符
    expect(lineRanges("a\\nb")).toHaveLength(1);
    expect(lineRanges("a\\nb")[0]).toEqual([0, 4]);
  });

  it("行号数 = 逻辑行数(1000 行)", () => {
    const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n");
    expect(lineRanges(text)).toHaveLength(1000);
  });

  it("每个范围的 start 都落在一个真实行的起点上(不落在换行符上)", () => {
    const text = "一\n二二\n三三三\n";
    for (const [from] of lineRanges(text)) {
      expect(text[from - 1] ?? "\n", `偏移 ${from} 的前一个字符应是换行符或开头`).toBe("\n");
    }
  });
});
