/**
 * 增强型代码块组件
 * - 行号显示（可选）
 * - 一键复制按钮
 * - 语法高亮主题切换（预留）
 */
import { useCallback, useState } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewContent, NodeViewWrapper } from "@tiptap/react";

export function CodeBlockEnhanced({ node, updateAttributes, extension }: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  const lang = (node.attrs.language as string) || "text";
  const showLineNumbers = (node.attrs.lineNumbers as boolean) ?? false;

  const copyCode = useCallback(() => {
    const code = node.textContent;
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(err => {
      console.error("Failed to copy:", err);
    });
  }, [node]);

  const toggleLineNumbers = useCallback(() => {
    updateAttributes({ lineNumbers: !showLineNumbers });
  }, [showLineNumbers, updateAttributes]);

  return (
    <NodeViewWrapper className="code-block-enhanced">
      <div className="code-block-header">
        <span className="code-block-lang">{lang}</span>
        <div className="code-block-actions">
          <button
            type="button"
            className="code-block-btn"
            title={showLineNumbers ? "隐藏行号" : "显示行号"}
            onClick={toggleLineNumbers}
          >
            {showLineNumbers ? "☑" : "☐"} 行号
          </button>
          <button
            type="button"
            className="code-block-btn code-block-copy"
            title="复制代码"
            onClick={copyCode}
          >
            {copied ? "✓ 已复制" : "复制"}
          </button>
        </div>
      </div>
      <pre className={showLineNumbers ? "show-line-numbers" : ""}>
        <NodeViewContent as="code" />
      </pre>
    </NodeViewWrapper>
  );
}
