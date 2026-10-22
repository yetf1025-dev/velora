/**
 * Mermaid Web NodeView:编辑器内实时渲染图表(对齐桌面端体验)。
 * - 查看态:mermaid.render 渲染 SVG;失败显示错误条并可进源码编辑
 * - 编辑态:textarea 改源码,失焦/⌘Enter 提交写回节点属性
 * - 全局串行渲染队列 + 全局唯一 id:大文档几十张图同时挂载时,
 *   并发 render 会互相覆盖临时 DOM(id 撞车)导致大部分图空白
 * 图源来自文档节点(非用户 HTML),mermaid loose 模式渲染。
 */
import { useEffect, useRef, useState } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";

/** 全局渲染队列:mermaid.render 一次只跑一张(链式 Promise) */
let renderChain: Promise<unknown> = Promise.resolve();
/** 全局图 id 计数器(跨组件唯一,避免临时 DOM id 冲突) */
let globalSeq = 0;

function enqueueRender(task: () => Promise<void>): Promise<void> {
  const next = renderChain.then(task, task);
  renderChain = next.catch(() => {});
  return next;
}

export function MermaidWebView({ node, updateAttributes }: NodeViewProps): React.ReactNode {
  const source = (node.attrs.source as string) ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(source);
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const seqRef = useRef(0);

  useEffect(() => {
    if (editing) return;
    const seq = ++seqRef.current;
    let cancelled = false;
    setBusy(true);
    void enqueueRender(async () => {
      if (cancelled || seq !== seqRef.current) return;
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "loose" });
        const { svg: out } = await mermaid.render(`mmd-w-${globalSeq++}`, source);
        if (cancelled || seq !== seqRef.current) return;
        setSvg(out);
        setError(null);
      } catch (e) {
        if (cancelled || seq !== seqRef.current) return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled && seq === seqRef.current) setBusy(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [source, editing]);

  const commit = (): void => {
    setEditing(false);
    if (draft !== source) updateAttributes({ source: draft });
  };

  return (
    <NodeViewWrapper className="vl-mermaid">
      {editing ? (
        <textarea
          className="vl-mermaid-source"
          autoFocus
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(source);
              setEditing(false);
            }
          }}
        />
      ) : error ? (
        <button type="button" className="vl-mermaid-error" onClick={() => { setDraft(source); setEditing(true); }} title="点击编辑源码">
          <span>⚠</span>
          <span>Mermaid 渲染失败:{error}</span>
        </button>
      ) : (
        <div
          className="vl-mermaid-diagram"
          title="Mermaid 图"
          dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
        >
          {busy && !svg ? <span className="w-mermaid-loading">图表渲染中…</span> : null}
        </div>
      )}

      {!editing && !error ? (
        <button
          type="button"
          className="vl-mermaid-edit"
          title="编辑 Mermaid 源码"
          onClick={() => {
            setDraft(source);
            setEditing(true);
          }}
        >
          ✎
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}
