/**
 * 块操作手柄(Notion/桌面端风格):鼠标悬停某块时,在其左侧浮现抓手;
 * 点击弹出格式菜单:转换为 正文/标题/引用/列表/代码块,或删除该块。
 * Web 版自包含下拉菜单(无 Radix 依赖),仅编辑态挂载。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";

interface HandleState {
  /** 顶层块位置 */
  pos: number;
  /** 相对编辑列容器的偏移 */
  top: number;
  left: number;
}

type MenuAction = { label: string; shortcut?: string; run: () => void };

export function WebBlockHandle({
  editor,
  containerRef,
}: {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
}): React.ReactNode {
  const [handle, setHandle] = useState<HandleState | null>(null);
  const handlePosRef = useRef<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const gripRef = useRef<HTMLButtonElement | null>(null);

  const scheduleHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!menuOpen) {
        setHandle(null);
        handlePosRef.current = null;
      }
    }, 500);
  }, [menuOpen]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMove = (e: MouseEvent) => {
      // 只处理正文上的移动:鼠标移到手柄/菜单/两侧留白上时不定位、
      // 更不触发隐藏(否则悬停手柄 ~500ms 手柄会自己消失,无法点击)
      if (!(e.target instanceof Node) || !editor.view.dom.contains(e.target)) return;
      const posInfo = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!posInfo) {
        scheduleHide();
        return;
      }
      const $pos = editor.state.doc.resolve(posInfo.pos);
      if ($pos.depth < 1) {
        scheduleHide();
        return;
      }
      // 取顶层块(列表整体/引用整体),避免列表项内段落抖动
      const topPos = $pos.before(1);
      const topNode = $pos.node(1);
      if (!topNode) {
        scheduleHide();
        return;
      }
      // 表格不显示手柄(表格有自己的编辑交互)
      if (topNode.type.name === "table") {
        scheduleHide();
        return;
      }
      const dom = editor.view.nodeDOM(topPos) as HTMLElement | null;
      if (!dom) {
        scheduleHide();
        return;
      }
      // 同一块内移动不重设(避免子元素抖动闪烁)
      if (handlePosRef.current === topPos) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        return;
      }
      if (hideTimer.current) clearTimeout(hideTimer.current);
      const containerRect = container.getBoundingClientRect();
      const domRect = dom.getBoundingClientRect();
      handlePosRef.current = topPos;
      setHandle({
        pos: topPos,
        top: domRect.top - containerRect.top + 2,
        left: domRect.left - containerRect.left - 30,
      });
    };

    const onLeave = (): void => scheduleHide();
    // 容器 mouseleave:指针离开列(且不在手柄等后代上)才真正隐藏
    container.addEventListener("mousemove", onMove);
    container.addEventListener("mouseleave", onLeave);
    return () => {
      container.removeEventListener("mousemove", onMove);
      container.removeEventListener("mouseleave", onLeave);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [editor, containerRef, scheduleHide]);

  // 菜单开着时:点击外部/Escape 关闭
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || gripRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (!handle) return null;

  const focusBlock = (): void => {
    editor.commands.setTextSelection(handle.pos + 1);
  };

  const node = editor.state.doc.nodeAt(handle.pos);
  const nodeKind = node?.type.name;

  /** 按块类型生成菜单项;特殊块不给无意义的转换,改专属动作 */
  const buildActions = (): MenuAction[] => {
    const convert: MenuAction[] = [
      { label: "正文", shortcut: "⌘0", run: () => editor.commands.setParagraph() },
      { label: "一级标题", shortcut: "⌘1", run: () => editor.commands.setNode("heading", { level: 1 }) },
      { label: "二级标题", shortcut: "⌘2", run: () => editor.commands.setNode("heading", { level: 2 }) },
      { label: "三级标题", shortcut: "⌘3", run: () => editor.commands.setNode("heading", { level: 3 }) },
      { label: "引用", shortcut: "⌘⌥Q", run: () => editor.commands.toggleBlockquote() },
      { label: "无序列表", shortcut: "⌘⌥U", run: () => editor.commands.toggleBulletList() },
      { label: "有序列表", shortcut: "⌘⌥O", run: () => editor.commands.toggleOrderedList() },
      { label: "任务列表", shortcut: "⌘⌥T", run: () => editor.commands.toggleTaskList() },
      { label: "代码块", shortcut: "⌘⌥C", run: () => editor.commands.toggleCodeBlock() },
    ];
    if (nodeKind === "codeBlock") {
      return [
        { label: "转为正文", run: () => editor.commands.setParagraph() },
        { label: "语言: TypeScript", run: () => editor.commands.updateAttributes("codeBlock", { language: "typescript" }) },
        { label: "语言: JavaScript", run: () => editor.commands.updateAttributes("codeBlock", { language: "javascript" }) },
        { label: "语言: Python", run: () => editor.commands.updateAttributes("codeBlock", { language: "python" }) },
        { label: "语言: Bash", run: () => editor.commands.updateAttributes("codeBlock", { language: "bash" }) },
        { label: "语言: Rust", run: () => editor.commands.updateAttributes("codeBlock", { language: "rust" }) },
      ];
    }
    if (nodeKind === "mermaid") {
      const source = (node?.attrs.source as string) ?? "";
      return [{ label: "复制 Mermaid 源码", run: () => void navigator.clipboard.writeText(source) }];
    }
    if (nodeKind === "svgBlock") {
      const source = (node?.attrs.source as string) ?? (node?.attrs.src as string) ?? "";
      return [{ label: "复制 SVG 源码", run: () => void navigator.clipboard.writeText(String(source)) }];
    }
    if (nodeKind === "toc" || nodeKind === "details") {
      return [];
    }
    return convert;
  };

  const actions = buildActions();

  const runAction = (run: () => void): void => {
    focusBlock();
    run();
    setMenuOpen(false);
    editor.commands.focus();
  };

  const deleteBlock = (): void => {
    const blockNode = editor.state.doc.nodeAt(handle.pos);
    if (!blockNode) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: handle.pos, to: handle.pos + blockNode.nodeSize })
      .run();
    setMenuOpen(false);
    setHandle(null);
    handlePosRef.current = null;
  };

  return (
    <div
      className="vl-block-handle"
      style={{ top: handle.top, left: handle.left }}
      onMouseEnter={() => {
        if (hideTimer.current) clearTimeout(hideTimer.current);
      }}
      onMouseLeave={scheduleHide}
    >
      <button
        ref={gripRef}
        type="button"
        className="vl-block-handle-btn"
        title="块操作(转换格式 / 删除)"
        onClick={() => setMenuOpen((v) => !v)}
      >
        ⠿
      </button>

      {menuOpen ? (
        <div ref={menuRef} className="w-block-menu" role="menu">
          {actions.map((a) => (
            <button key={a.label} type="button" role="menuitem" className="w-block-item" onClick={() => runAction(a.run)}>
              <span>{a.label}</span>
              {a.shortcut ? <span className="w-block-shortcut">{a.shortcut}</span> : null}
            </button>
          ))}
          {actions.length > 0 ? <div className="w-block-sep" /> : null}
          <button type="button" role="menuitem" className="w-block-item danger" onClick={deleteBlock}>
            <span>🗑 删除本块</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
