/**
 * 代码块 Web NodeView:头部(语言)+ 正文(可选行号槽)+ 悬停操作条。
 *
 * - 操作条(悬停淡入,不占布局):行号开关 / 自动换行 / 全屏编辑 | 复制。可编辑态另有语言与删除。
 *   以前这些按钮常驻在头部:一屏十几个代码块就是十几条按钮,阅读时很吵。
 * - 行号、自动换行是【阅读偏好】而非文档内容:存 localStorage、全局生效,只读用户也能切换
 *   (不写节点属性,否则每次切换都是一笔文档事务)
 * - 复制走 lib/clipboard:http 内网下 navigator.clipboard 不存在,直接调会同步抛错
 * - 全屏编辑:覆盖层里的 textarea 改代码文本;Esc 或 ⌘Enter 写回。只读用户没有这一项
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewContent, NodeViewWrapper } from "@tiptap/react";
import { Check, Copy, Maximize2, Trash2, WrapText } from "lucide-react";
import { ElementBar, type ElementBarAction } from "@velora/editor-core";
import { copyText } from "../lib/clipboard";
import { lineRanges, useGutterAlign } from "./codeLineNumbers";
import "@velora/editor-core/extensions/elementbar/elementbar.css";
import "./codeBlock.css";

/* ── 阅读偏好(模块级外部 store:所有代码块同步切换) ── */
type Pref = { ln: boolean; wrap: boolean };
const LN_KEY = "velora-code-linenos";
const WRAP_KEY = "velora-code-wrap";
function readPref(): Pref {
  let ln = false;
  let wrap = false;
  try {
    ln = localStorage.getItem(LN_KEY) === "1";
    wrap = localStorage.getItem(WRAP_KEY) === "1";
  } catch {
    /* 无痕 / 存储被禁:都用默认 */
  }
  return { ln, wrap };
}
let pref: Pref = readPref();
const listeners = new Set<() => void>();
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function setPrefKey(key: typeof LN_KEY | typeof WRAP_KEY, value: boolean): void {
  pref = key === LN_KEY ? { ...pref, ln: value } : { ...pref, wrap: value };
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* 无痕/存储满:本次会话内仍生效 */
  }
  listeners.forEach((f) => f());
}
/** 供单测复位模块级状态 */
export const __resetCodePrefForTest = (): void => {
  pref = readPref();
  listeners.clear();
};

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

/** 全屏编辑层:textarea 改代码文本;⌘/Ctrl+Enter 或「应用」写回,Esc 放弃 */
function CodeFullscreen({ code, language, onApply, onClose }: { code: string; language: string; onApply: (next: string) => boolean; onClose: () => void }): React.ReactNode {
  const [draft, setDraft] = useState(code);
  const [failed, setFailed] = useState(false);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  // 打开时把焦点放进 textarea
  useEffect(() => {
    taRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const apply = (): void => {
    // 写回失败(只读、节点已被删)时 onApply 返回 false:留在全屏里,别把用户的修改吞掉
    if (onApply(draft)) onClose();
    else setFailed(true);
  };
  return createPortal(
    <div className="w-codefs" role="dialog" aria-modal="true" aria-label="全屏编辑代码" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-codefs-box">
        <div className="w-codefs-bar">
          <span className="w-codefs-lang">{LANG_LABEL.get(language) ?? language}</span>
          {failed ? <span className="w-codefs-err">写回失败:文档是只读的,或这个代码块已被删除</span> : null}
          <span className="spacer" />
          <button type="button" className="w-btn sm" onClick={onClose} title="放弃修改 (Esc)">取消</button>
          <button type="button" className="w-btn sm primary" onClick={apply} title="写回文档 (⌘Enter)">应用</button>
        </div>
        <textarea
          ref={taRef}
          className="w-codefs-ta"
          value={draft}
          spellCheck={false}
          onChange={(e) => { setDraft(e.target.value); setFailed(false); }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              apply();
            }
            // Tab 输入制表符,而不是把焦点移出文本框
            if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault();
              const ta = e.currentTarget;
              const { selectionStart: s, selectionEnd: en } = ta;
              // 多行选中时整体缩进 / 反缩进
              const block = draft.slice(s, en);
              const lines = block.split("\n");
              const indented = lines.map((l) => `    ${l}`).join("\n");
              setDraft(draft.slice(0, s) + indented + draft.slice(en));
              requestAnimationFrame(() => {
                ta.selectionStart = s;
                ta.selectionEnd = s + indented.length;
              });
            }
          }}
        />
        <div className="w-codefs-hint">⌘Enter 应用 · Esc 放弃 · Tab 缩进</div>
      </div>
    </div>,
    document.body,
  );
}

export function CodeBlockWebView({ node, editor, updateAttributes, getPos, deleteNode }: NodeViewProps): React.ReactNode {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const { ln: showLn, wrap: wrapOn } = useSyncExternalStore(subscribe, () => pref);

  const lang = (node.attrs.language as string | null) || "plaintext";
  const editable = editor.isEditable;
  const code = node.textContent;

  // 行号槽:行号 + 自动换行都开时逐行对齐(见 codeLineNumbers.ts);否则靠相同的 line-height 自然对齐
  useGutterAlign(showLn && wrapOn, bodyRef, code);
  const lines = useMemo(() => (showLn ? (wrapOn ? lineRanges(code).map((_, i) => i + 1) : []) : []), [showLn, wrapOn, code]);
  const gutterText = useMemo(() => {
    if (!showLn || wrapOn) return "";
    const n = code.split("\n").length;
    return Array.from({ length: n }, (_, i) => i + 1).join("\n");
  }, [showLn, wrapOn, code]);

  const flash = useCallback((kind: "copied" | "failed"): void => {
    if (kind === "copied") setCopied(true);
    else setCopyFailed(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied(false);
      setCopyFailed(false);
    }, 1600);
  }, []);
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const onCopy = useCallback(async (): Promise<void> => {
    // copyText 失败返回 false 而不是抛错:只有真正写入成功才提示「已复制」
    const ok = await copyText(code);
    flash(ok ? "copied" : "failed");
  }, [code, flash]);

  const langOptions = LANG_LABEL.has(lang) ? LANGS : [[lang, lang] as [string, string], ...LANGS];

  /** 全屏编辑写回:替换这个节点的文本内容。返回是否成功 */
  const applyCode = (next: string): boolean => {
    if (!editable || typeof getPos !== "function") return false;
    const pos = getPos();
    if (pos == null || !editor.state.doc.nodeAt(pos)) return false;
    try {
      // 从块内容区起点到终点整体替换(保留节点本身与语言属性)
      const size = editor.state.doc.nodeAt(pos)!.content.size;
      editor.chain().focus().insertContentAt({ from: pos + 1, to: pos + 1 + size }, next).run();
      return true;
    } catch {
      return false;
    }
  };

  const actions: ElementBarAction[] = [
    { key: "ln", title: showLn ? "隐藏行号" : "显示行号", icon: <WrapTextLinesIcon on={showLn} />, active: showLn, onClick: () => setPrefKey(LN_KEY, !showLn) },
    { key: "wrap", title: wrapOn ? "关闭自动换行(长行横向滚动)" : "自动换行(长行折成多行显示)", icon: <WrapText size={14} />, active: wrapOn, onClick: () => setPrefKey(WRAP_KEY, !wrapOn) },
    ...(editable ? [{ key: "fs", title: "全屏编辑 (⌘Enter 应用 · Esc 放弃)", icon: <Maximize2 size={14} />, onClick: () => setFullscreen(true) }] : []),
    { key: "copy", title: copied ? "已复制" : copyFailed ? "复制失败" : "复制代码", icon: copied ? <Check size={14} /> : <Copy size={14} />, onClick: () => void onCopy() },
    ...(editable ? [{ key: "del", title: "删除代码块", icon: <Trash2 size={14} />, danger: true, onClick: () => deleteNode() }] : []),
  ];

  return (
    <NodeViewWrapper className={`vl-code vl-el-host${showLn ? " has-ln" : ""}${wrapOn ? " has-wrap" : ""}`}>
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
      </div>
      <div className="vl-code-body" ref={bodyRef}>
        {/* 行号槽不用 contentEditable={false}:会命中 ProseMirror 的
            `.ProseMirror [contenteditable="false"]{white-space:normal}`,
            把行号的换行当空格挤成一行。user-select:none + aria-hidden 已足够 */}
        {showLn ? (
          wrapOn ? (
            // 自动换行:每个行号一个格子,位置由 useGutterAlign 按代码行的实际位置同步
            <div className="vl-code-gutter is-aligned" aria-hidden="true">
              {lines.map((n) => (
                <span key={n} className="vl-code-ln">{n}</span>
              ))}
            </div>
          ) : (
            <div className="vl-code-gutter" aria-hidden="true">{gutterText}</div>
          )
        ) : null}
        <pre className="vl-code-pre">
          <NodeViewContent />
        </pre>
      </div>
      <ElementBar actions={actions} label="代码块操作" />
      {fullscreen ? <CodeFullscreen code={code} language={lang} onApply={applyCode} onClose={() => setFullscreen(false)} /> : null}
    </NodeViewWrapper>
  );
}

/** 行号图标:左侧一列点 + 右侧几条线;开着时点亮 */
function WrapTextLinesIcon({ on }: { on: boolean }): React.ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5" opacity={on ? 1 : 0.55} />
      <circle cx="2.6" cy="4" r="0.9" fill={on ? "currentColor" : "none"} />
      <circle cx="2.6" cy="8" r="0.9" fill={on ? "currentColor" : "none"} />
      <circle cx="2.6" cy="12" r="0.9" fill={on ? "currentColor" : "none"} />
    </svg>
  );
}
