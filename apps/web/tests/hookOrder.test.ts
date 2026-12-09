/**
 * Hook 顺序守卫 —— 防止 React error #310(白屏)。
 *
 * #310 = 「本次渲染的 Hook 数量比上次多」。最常见的成因是某个 hook 被写到
 * 组件级 early return 之后:首次渲染 doc 为 null 在 return 处提前结束(少一个
 * hook),状态就绪后继续往下执行(多一个 hook),React 立刻抛错整页白屏。
 *
 * 这个 bug 在类型检查、构建、普通单测里都发现不了,只有真实打开文档才暴露
 * (曾因此把白屏版本部署到线上)。所以这里用源码扫描做结构性守卫。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// vitest 以包根为 cwd(apps/web),源码相对它定位
const ROOT = process.cwd();

/** 会被 React 计数的 hook(含自定义 hook) */
const HOOK_RE =
  /^  (const \w+(?:: [^=]+)? = |)(useState|useEffect|useCallback|useMemo|useRef|useLayoutEffect|useReducer|useReadingMode|useIsStandaloneMindmap|useEditor)\s*[(<]/;
/** 组件级 early return(2 空格缩进,组件函数体顶层) */
const EARLY_RETURN_RE = /^  if \(.*\)\s*return\b/;
/** 组件声明 */
const COMPONENT_RE = /^(export )?function [A-Z]\w*\(/;

type Violation = { file: string; component: string; earlyLine: number; hookLine: number; hook: string };

function scan(file: string): Violation[] {
  const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
  const out: Violation[] = [];

  // 逐个组件段落检查:从组件声明到下一个顶层声明
  const starts: { line: number; name: string }[] = [];
  lines.forEach((l, i) => {
    const m = COMPONENT_RE.exec(l);
    if (m) starts.push({ line: i + 1, name: l.slice(0, 60).trim() });
  });

  for (const { line: s, name } of starts) {
    // 找到该组件结束(下一个组件声明或文件尾)
    const nextStart = starts.find((x) => x.line > s)?.line ?? lines.length + 1;
    const body = lines.slice(s - 1, nextStart - 1);

    const earlyOffsets = body
      .map((l, i) => (EARLY_RETURN_RE.test(l) ? i : -1))
      .filter((i) => i >= 0);
    if (earlyOffsets.length === 0) continue;
    const firstEarly = earlyOffsets[0];

    body.forEach((l, i) => {
      if (i > firstEarly && HOOK_RE.test(l)) {
        out.push({
          file,
          component: name,
          earlyLine: s + firstEarly,
          hookLine: s + i,
          hook: l.trim().slice(0, 70),
        });
      }
    });
  }
  return out;
}

const FILES = [
  "src/App.tsx",
  "src/pages/DocPage.tsx",
  "src/pages/DocListPanel.tsx",
  "src/pages/KbList.tsx",
  "src/pages/KbHome.tsx",
  "src/components/kb/KbSidebar.tsx",
  "src/components/kb/KbSettings.tsx",
  "src/components/kb/NewKbDialog.tsx",
  "src/components/kb/MoveToKbDialog.tsx",
  "src/components/BlockHandle.tsx",
  "src/components/ImageResizable.tsx",
  "src/components/MermaidWebView.tsx",
  "src/components/SvgWebView.tsx",
  "src/components/RevisionPanel.tsx",
  "src/components/Toc.tsx",
  "src/hooks/useReadingMode.ts",
];

describe("Hook 顺序守卫(防 React #310 白屏)", () => {
  it("所有组件的 hook 都在 early return 之前", () => {
    const all: Violation[] = [];
    for (const f of FILES) {
      try {
        all.push(...scan(f));
      } catch {
        // 文件不存在(重构后改名):跳过,新增页面请补进 FILES
      }
    }
    const detail = all
      .map((v) => `${v.file} ${v.component}\n  early return @${v.earlyLine}\n  但在 @${v.hookLine} 有 hook: ${v.hook}`)
      .join("\n\n");
    expect(all, `发现 hook 位于 early return 之后(会白屏):\n\n${detail}`).toHaveLength(0);
  });
});
