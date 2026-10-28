/**
 * 文档目录(Outline)独立左列:从编辑器文档提取 heading 结构,
 * 点击滚动定位;滚动时高亮当前章节。无标题时自动隐藏。
 * 宽度:拖拽边缘或按键调整(⌘⌥←/→ 收窄加宽,⌘⌥\ 显隐),localStorage 持久化;
 * 独立列不挤占正文宽度(--content-w 只作用于正文列)。
 */
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";

type Item = { level: number; text: string; pos: number };

const TOC_W_KEY = "velora-toc-w";
const MIN_W = 140;
const MAX_W = 320;
const DEFAULT_W = 176;
const STEP = 24;

const readW = (): number => {
  const n = Number(localStorage.getItem(TOC_W_KEY));
  return Number.isFinite(n) && n >= MIN_W && n <= MAX_W ? n : DEFAULT_W;
};

export function DocToc({
  editor,
  hidden,
  onToggleHidden,
}: {
  editor: Editor | null;
  hidden: boolean;
  onToggleHidden: (next: boolean) => void;
}): React.ReactNode {
  const [items, setItems] = useState<Item[]>([]);
  const [activePos, setActivePos] = useState(-1);
  const [width, setWidth] = useState(readW);
  const widthRef = useRef(width);
  widthRef.current = width;

  // 按键调整:⌘⌥←/→(Ctrl+Alt+←/→)收窄/加宽,⌘⌥\ 显隐。
  // preventDefault 拦下浏览器「后退/前进」手势
  useEffect(() => {
    const clamp = (w: number): number => Math.min(MAX_W, Math.max(MIN_W, w));
    const apply = (w: number): void => {
      const v = clamp(w);
      setWidth(v);
      localStorage.setItem(TOC_W_KEY, String(v));
    };
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || !e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "arrowleft" || key === "arrowright") {
        e.preventDefault();
        apply(widthRef.current + (key === "arrowleft" ? -STEP : STEP));
      } else if (key === "\\") {
        e.preventDefault();
        onToggleHidden(!hidden);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 拖拽边缘调整宽度(与侧栏 resizer 同交互)
  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = widthRef.current;
    const onMove = (ev: MouseEvent): void => {
      const w = Math.min(MAX_W, Math.max(MIN_W, Math.round(startW + ev.clientX - startX)));
      setWidth(w);
    };
    const onUp = (): void => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      localStorage.setItem(TOC_W_KEY, String(Math.round(widthRef.current)));
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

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
    const main = document.querySelector(".w-doc-scroll") as HTMLElement | null;
    if (!main || !editor || items.length === 0) return;
    let raf = 0;
    const onScroll = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const line = main.getBoundingClientRect().top + 24;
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

  if (items.length === 0 || hidden) return null;

  const jump = (pos: number): void => {
    const main = document.querySelector(".w-doc-scroll") as HTMLElement | null;
    if (!main || !editor) return;
    try {
      const coords = editor.view.coordsAtPos(pos + 1);
      main.scrollTo({
        top: main.scrollTop + coords.top - main.getBoundingClientRect().top - 16,
        behavior: "smooth",
      });
    } catch { /* 位置失效 */ }
  };

  return (
    <nav
      className="w-toc"
      aria-label="文档目录"
      style={{ width }}
      title="拖拽右缘调整宽度;⌘⌥←/→ 收窄加宽,⌘⌥\ 隐藏"
    >
      <div className="w-toc-scroll">
        <div className="w-toc-title">
          目录
          <button
            type="button"
            className="w-toc-toggle"
            title="收起目录(⌘⌥\ 再按展开)"
            onClick={() => onToggleHidden(true)}
          >
            ⟨
          </button>
        </div>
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
      </div>
      <div className="w-toc-resizer" onMouseDown={startResize} title="拖拽调整宽度" />
    </nav>
  );
}
