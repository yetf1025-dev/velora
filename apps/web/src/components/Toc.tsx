/**
 * 文档左侧目录(Outline):从编辑器文档提取 heading 结构,
 * 点击滚动定位;滚动时高亮当前章节。无标题时自动隐藏。
 */
import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";

type Item = { level: number; text: string; pos: number };

export function DocToc({ editor }: { editor: Editor | null }): React.ReactNode {
  const [items, setItems] = useState<Item[]>([]);
  const [activePos, setActivePos] = useState(-1);

  // 标题提取:载入即算;编辑后 500ms 防抖重算
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const recompute = (): void => {
      const out: Item[] = [];
      editor.state.doc.forEach((node, offset: number) => {
        if (node.type.name === "heading" && node.textContent.trim() !== "") {
          out.push({ level: Number(node.attrs.level) || 1, text: node.textContent, pos: offset });
        }
      });
      setItems(out);
    };
    recompute();
    const onUpdate = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(recompute, 500);
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
      if (timer) clearTimeout(timer);
    };
  }, [editor]);

  // 滚动高亮:当前视口顶部所在章节
  useEffect(() => {
    const main = document.querySelector(".w-main") as HTMLElement | null;
    if (!main || !editor || items.length === 0) return;
    let raf = 0;
    const onScroll = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const line = main.getBoundingClientRect().top + 90;
        let cur = -1;
        for (const it of items) {
          try {
            const coords = editor.view.coordsAtPos(it.pos + 1);
            if (coords.top <= line) cur = it.pos;
            else break;
          } catch { /* 节点暂不可见 */ }
        }
        setActivePos(cur);
      });
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      main.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [editor, items]);

  if (items.length === 0) return null;

  const jump = (pos: number): void => {
    const main = document.querySelector(".w-main") as HTMLElement | null;
    if (!main || !editor) return;
    try {
      const coords = editor.view.coordsAtPos(pos + 1);
      main.scrollTo({
        top: main.scrollTop + coords.top - main.getBoundingClientRect().top - 76,
        behavior: "smooth",
      });
    } catch { /* 位置失效 */ }
  };

  return (
    <nav className="w-toc" aria-label="文档目录">
      <div className="w-toc-title">目录</div>
      {items.map((it) => (
        <button
          key={`${it.pos}-${it.text}`}
          type="button"
          className={`w-toc-item lv${it.level} ${activePos === it.pos ? "active" : ""}`}
          style={{ paddingLeft: 6 + (it.level - 1) * 12 }}
          title={it.text}
          onClick={() => jump(it.pos)}
        >
          {it.text}
        </button>
      ))}
    </nav>
  );
}
