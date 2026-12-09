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
const MIN_W = 160;
const MAX_W = 360;
/** 默认 220px:127 项的目录里三级标题(3.5.1 数据组织…)原来在 176px 下全部被截断 */
const DEFAULT_W = 220;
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
  // keydown 监听只注册一次,回调必须读到最新的 hidden / onToggleHidden。
  // 曾经直接闭包捕获 props:依赖数组是空的,hidden 永远停在首次渲染的 false,
  // 于是 ⌘⌥\ 每次都传 true —— 只能收起,再也展不开(而隐藏状态还跨文档记住)
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const onToggleHiddenRef = useRef(onToggleHidden);
  onToggleHiddenRef.current = onToggleHidden;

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
        onToggleHiddenRef.current(!hiddenRef.current);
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

  // 把目录宽度同步到 .w-doc-root 的 --toc-user-w 上:并排形态下全宽档要按它算给面板让多少位。
  // 自定义属性只能从祖先继承给后代,根元素读不到写在 .w-toc 自己身上的值
  useEffect(() => {
    document.querySelector<HTMLElement>(".w-doc-root")?.style.setProperty("--toc-user-w", `${width}px`);
  }, [width]);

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

  // 文档没有标题:目录没有内容,不渲染。
  // hidden(用户收起):照常渲染,只标 aria-hidden —— 显示与否交给 CSS:
  // 并排形态下不占位、不显示;抽屉形态下要靠它在 DOM 里才能做滑入过渡
  if (items.length === 0) return null;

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
      aria-hidden={hidden}
      // 用户拖拽/按键调的宽度写成变量,由 CSS 决定用不用:并排时用它,抽屉时用固定宽度
      style={{ "--toc-user-w": `${width}px` } as React.CSSProperties}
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
            {/* 并排:收起 ⟨;抽屉:关闭 ✕(哪个显示由 CSS 按形态决定) */}
            <span className="as-inline">⟨</span>
            <span className="as-drawer">✕</span>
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
