/**
 * 增强型代码块 Web 版 NodeView
 * 集成到 Web 端编辑器，支持行号和复制功能
 */
import { useCallback, useState } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewContent, NodeViewWrapper } from "@tiptap/react";

export function CodeBlockWebView({ node, updateAttributes }: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  const lang = (node.attrs.language as string) || "text";
  const showLineNumbers = (node.attrs.lineNumbers as boolean) ?? false;

  const copyCode = useCallback(() => {
    const code = node.textContent;
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      // 降级：创建临时 textarea
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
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
            {copied ? "✓ 已复制" : "📋 复制"}
          </button>
        </div>
      </div>
      <pre className={showLineNumbers ? "show-line-numbers" : ""}>
        <NodeViewContent as="code" />
      </pre>
    </NodeViewWrapper>
  );
}
