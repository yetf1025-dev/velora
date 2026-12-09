/**
 * 代码块组件(CodeBlockWebView)源码守卫:行号必须按【真正的换行符】切分。
 *
 * 踩过的坑:组件里把 `split("\n")` 写成了 `split("\\n")`,7 行代码只显示一个行号。
 * lineRanges 的纯函数测试守住了它自己,但组件里另有一处不经过它的 `code.split(...)`
 * (不折行时的行号槽走的是字符串 split,不走 lineRoutes)。这里守那一处。
 *
 * 做法不在源码文本上匹配"双反斜杠"(转义层级太绕,守卫自己都写错过):
 * 而是把源码里出现的每个分隔符字面量【求值成真正的字符串】,再看它是不是换行符。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC_PATH = join(process.cwd(), "src/components/CodeBlockWebView.tsx");
const src = readFileSync(SRC_PATH, "utf8");

/** 源码里所有 split("…") / join("…") 的分隔符字面量(连同它所在的行) */
const SEPARATOR_RE = /\.(split|join)\(("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\)/g;

function separatorLiterals(text: string): { method: string; literal: string; value: string; lineNo: number; line: string }[] {
  const out: { method: string; literal: string; value: string; lineNo: number; line: string }[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const m of line.matchAll(SEPARATOR_RE)) {
      // 字面量原样求值:源码里写 "\n" 得到换行符,写 "\\n" 得到"反斜杠 + n"
      const value = JSON.parse(m[2].replace(/^'|'$/g, '"')) as string;
      out.push({ method: m[1], literal: m[2], value, lineNo: i + 1, line: line.trim() });
    }
  });
  return out;
}

const NL = String.fromCharCode(10);

describe("CodeBlockWebView:行号按真正的换行符切分", () => {
  it("不折行时的行号槽:代码按换行符 split、行号按换行符 join", () => {
    expect(src).toMatch(/code\.split\("\S*"\)\.length/);
    expect(src).toMatch(/Array\.from\(\{ length: n \}, \(_, i\) => i \+ 1\)\.join\("\S*"\)/);
  });

  it("凡是按换行切分/拼接的分隔符,求值后必须正好是一个换行符", () => {
    const seps = separatorLiterals(src);
    expect(seps.length).toBeGreaterThan(0);
    // 只看"意图是换行"的那些:字面量里带 n(写对了是 "\n",写错了是 "\\n")
    const newlineIntended = seps.filter((s) => /n/.test(s.literal) && !/\\t/.test(s.literal));
    expect(newlineIntended.map((s) => s.method)).toContain("split");
    for (const s of newlineIntended) {
      expect(s.value, `第 ${s.lineNo} 行的分隔符 ${s.literal} 求值后是 ${JSON.stringify(s.value)}(应为换行符):${s.line}`).toBe(NL);
    }
  });

  it("守卫自检:把 split 的分隔符写成「反斜杠 + n」,守卫必须报出来", () => {
    // 用和那次 bug 一样的写法污染源码:TS 字符串 "\\n"(源码文本是反斜杠反斜杠 n)
    const poisoned = src.replace('code.split("\\n").length', 'code.split("\\\\n").length');
    expect(poisoned).not.toBe(src);
    const bad = separatorLiterals(poisoned).filter((s) => /n/.test(s.literal) && s.value !== NL && s.method === "split" && s.line.includes("code.split"));
    expect(bad.map((s) => s.literal)).toEqual(['"\\\\n"']);
  });
});
