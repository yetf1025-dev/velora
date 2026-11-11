/**
 * 代码块 Web NodeView:头部(语言 / 行号 / 复制)+ 正文(可选行号槽)。
 * - 行号是阅读偏好而非文档内容:存 localStorage、全局生效,只读用户也能切换
 *   (不再写节点属性,否则每次切换都是一笔文档事务)
 * - 复制走 lib/clipboard:http 内网下 navigator.clipboard 不存在,直接调会同步抛错
 * - 语言可在头部直接改(仅可编辑态);只读态显示为文字
 */
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewContent, NodeViewWrapper } from "@tiptap/react";
import { copyText } from "../lib/clipboard";
import "./codeBlock.css";

/* ── 行号偏好(模块级外部 store:所有代码块同步切换) ── */
const LN_KEY = "velora-code-linenos";
const listeners = new Set<() => void>();
function readLn(): boolean {
  try {
    return localStorage.getItem(LN_KEY) === "1";
  } catch {
    return false;
  }
}
let lnOn = readLn();
function subscribeLn(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function setLn(v: boolean): void {
  lnOn = v;
  try {
    localStorage.setItem(LN_KEY, v ? "1" : "0");
  } catch {
    /* 无痕/存储满:本次会话内仍生效 */
  }
  listeners.forEach((f) => f());
}

const LANGS: [string, string][] = [
  ["plaintext", "纯文本"], ["bash", "Bash"], ["c", "C"], ["cpp", "C++"], ["csharp", "C#"],
  ["css", "CSS"], ["diff", "Diff"], ["go", "Go"], ["graphql", "GraphQL"], ["ini", "INI / TOML"],
  ["java", "Java"], ["javascript", "JavaScript"], ["json", "JSON"], ["kotlin", "Kotlin"],
  ["less", "Less"], ["lua", "Lua"], ["makefile", "Makefile"], ["markdown", "Markdown"],
  ["objectivec", "Objective-C"], ["perl", "Perl"], ["php", "PHP"], ["python", "Python"],
  ["r", "R"], ["ruby", "Ruby"], ["rust", "Rust"], ["scss", "SCSS"], ["shell", "Shell"],
  ["sql", "SQL"], ["swift", "Swift"], ["typescript", "TypeScript"], ["xml", "HTML / XML"],
  ["yaml", "YAML"],
];
const LANG_LABEL = new Map(LANGS);

function Svg({ children }: { children: React.ReactNode }): React.ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}
const LinesIcon = (): React.ReactNode => (
  <Svg><path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5M2 4h.01M2 8h.01M2 12h.01" /></Svg>
);
const CopyIcon = (): React.ReactNode => (
  <Svg><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" /></Svg>
);
const CheckIcon = (): React.ReactNode => (
  <Svg><path d="m3 8.5 3.2 3.2L13 4.5" /></Svg>
);

export function CodeBlockWebView({ node, editor, updateAttributes }: NodeViewProps): React.ReactNode {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showLn = useSyncExternalStore(subscribeLn, () => lnOn);

  const lang = (node.attrs.language as string | null) || "plaintext";
  const editable = editor.isEditable;
  const code = node.textContent;

  const gutter = useMemo(() => {
    if (!showLn) return "";
    const n = code.split("\n").length;
    return Array.from({ length: n }, (_, i) => i + 1).join("\n");
  }, [showLn, code]);

  const onCopy = useCallback(async (): Promise<void> => {
    // copyText 失败返回 false 而不是抛错:只有真正写入成功才提示「已复制」
    const ok = await copyText(code);
    if (!ok) {
      setCopyFailed(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopyFailed(false), 1600);
      return;
    }
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1600);
  }, [code]);

  const langOptions = LANG_LABEL.has(lang) ? LANGS : [[lang, lang] as [string, string], ...LANGS];

  return (
    <NodeViewWrapper className={`vl-code${showLn ? " has-ln" : ""}`}>
      <div className="vl-code-head" contentEditable={false}>
        {editable ? (
          <select
            className="vl-code-select"
            value={lang}
            title="代码语言"
            onChange={(e) => updateAttributes({ language: e.target.value === "plaintext" ? null : e.target.value })}
          >
            {langOptions.map(([v, label]) => (
              <option key={v} value={v}>{label}</option>
            ))}
          </select>
        ) : (
          <span className="vl-code-lang">{LANG_LABEL.get(lang) ?? lang}</span>
        )}
        <span className="vl-code-spacer" />
        <button
          type="button"
          className={`vl-code-btn${showLn ? " on" : ""}`}
          aria-pressed={showLn}
          title={showLn ? "隐藏行号" : "显示行号"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setLn(!showLn)}
        >
          <LinesIcon />
          <span>行号</span>
        </button>
        <button
          type="button"
          className={`vl-code-btn${copied ? " done" : ""}${copyFailed ? " fail" : ""}`}
          title="复制代码"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void onCopy()}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          <span>{copied ? "已复制" : copyFailed ? "复制失败" : "复制"}</span>
        </button>
      </div>
      <div className="vl-code-body">
        {/* 行号槽不用 contentEditable={false}:会命中 ProseMirror 的
            `.ProseMirror [contenteditable="false"]{white-space:normal}`,
            把行号的换行当空格挤成一行。user-select:none + aria-hidden 已足够 */}
        {showLn ? <div className="vl-code-gutter" aria-hidden="true">{gutter}</div> : null}
        <pre className="vl-code-pre">
          <NodeViewContent />
        </pre>
      </div>
    </NodeViewWrapper>
  );
}
