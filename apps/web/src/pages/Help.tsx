/**
 * 帮助页(/help):内置 Markdown 文档(help.md),用与文档页同一 Tiptap 编辑器
 * 只读渲染——排版、表格、代码块与真实文档完全一致(改 help.md 即改帮助内容)。
 */
import { useEffect, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { veloraBaseExtensions } from "@velora/editor-core";
import helpMd from "./help.md?raw";
import "@velora/editor-core/editor.css";
import "@velora/editor-core/extensions/mermaid/mermaid.css";
import "@velora/editor-core/extensions/details/details.css";
import "@velora/editor-core/extensions/svg/svg.css";
import "@velora/editor-core/extensions/htmlblock/htmlblock.css";

export function HelpPage({ navigate }: { navigate: (to: string) => void }): React.ReactNode {
  const [ready, setReady] = useState(false);
  const editor = useEditor({
    extensions: veloraBaseExtensions(),
    content: helpMd,
    contentType: "markdown",
    editable: false,
    editorProps: { attributes: { class: "velora-editor w-help-editor" } },
  });

  useEffect(() => {
    if (editor) setReady(true);
  }, [editor]);

  return (
    <div className="w-scroll">
      <div className="w-main-inner">
        <div className="w-help-doc">
          {ready ? <EditorContent editor={editor} /> : <div className="w-empty">加载中…</div>}
          <div className="w-help-foot">
            <button className="w-btn primary" onClick={() => navigate("/docs")}>← 返回文档</button>
          </div>
        </div>
      </div>
    </div>
  );
}
