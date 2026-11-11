/**
 * 首次分步引导(Spotlight Tour)。
 *
 * 实现要点:
 * - 聚光灯用「一个 fixed 空盒子 + 巨型 box-shadow」挖洞,比 clip-path 更容易做圆角过渡
 * - 目标元素靠 `data-tour` 定位;元素不存在时该步自动跳过(不让引导卡死)
 * - Esc 用 window 级 capture 监听并阻断冒泡:阅读模式/专注模式也在 window 上吃 Esc,
 *   挂在卡片 div 上的 onKeyDown 拿不到焦点就收不到事件
 * - 目标在滚动容器内时先 scrollIntoView 再定位,否则聚光会落在视口外
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GuideStep } from "../lib/whatsNew";
import "./tour.css";

/** 聚光框到目标的留白(px) */
const PAD = 8;
/** 气泡与聚光框的间距 */
const GAP = 14;
/** 气泡预估尺寸(用于决定放上方还是下方) */
const BUBBLE_W = 320;
const BUBBLE_H_EST = 190;

type Rect = { top: number; left: number; width: number; height: number };

/** 目标是否完全落在视口外(在滚动容器里滚出去的常见情形) */
function isOffscreen(r: DOMRect): boolean {
  return r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth;
}

/** 读锚点元素的视口坐标;元素不存在返回 null */
function measure(anchor: string): Rect | null {
  const el = document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

/** 锚点在视口外就滚进来(只在切换步骤时调,避免 scroll 监听里再触发滚动形成回环) */
function scrollAnchorIntoView(anchor: string): void {
  const el = document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`);
  if (el && isOffscreen(el.getBoundingClientRect())) {
    el.scrollIntoView({ block: "center", inline: "nearest" });
  }
}

export function Tour({
  steps,
  onFinish,
  onSkip,
}: {
  steps: GuideStep[];
  /** 走完最后一步 */
  onFinish: () => void;
  /** 跳过(Esc / 点遮罩 / 【跳过】) */
  onSkip: () => void;
}): React.ReactNode {
  // 只保留锚点真实存在的步骤,避免某步元素缺失时引导卡住
  const [active] = useState<GuideStep[]>(() =>
    steps.filter((s) => document.querySelector(`[data-tour="${s.anchor}"]`) !== null),
  );
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [arrowUp, setArrowUp] = useState(true);
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  const step = active[index];
  const isLast = index >= active.length - 1;

  // 一个锚点都找不到(页面结构变了)→ 当作跳过收尾,不能留下永不消失的遮罩
  useEffect(() => {
    if (active.length === 0) onSkip();
  }, [active.length, onSkip]);

  /** 重新测量并更新聚光位置(只读几何,不滚动) */
  const refresh = useCallback((): void => {
    if (!step) return;
    setRect(measure(step.anchor));
  }, [step]);

  // 切换步骤:先把锚点滚进视口,再在布局阶段测量
  useLayoutEffect(() => {
    if (!step) return;
    scrollAnchorIntoView(step.anchor);
    refresh();
  }, [step, refresh]);

  useEffect(() => {
    let frame = 0;
    const schedule = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("velora:sidebar-collapse", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("velora:sidebar-collapse", schedule);
    };
  }, [refresh]);

  // 计算气泡放在聚光框下方还是上方
  useLayoutEffect(() => {
    if (!rect) return;
    const below = rect.top + rect.height + GAP;
    const fitsBelow = below + BUBBLE_H_EST < window.innerHeight;
    setArrowUp(fitsBelow);
  }, [rect, index]);

  // Esc:capture 阶段拦截,阻止阅读模式/编辑器收到
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      onSkip();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onSkip]);

  // 引导期间锁 body 滚动
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // 焦点移到气泡,便于键盘操作
  useEffect(() => {
    bubbleRef.current?.focus();
  }, [index]);

  const next = (): void => {
    if (isLast) onFinish();
    else setIndex((i) => i + 1);
  };

  if (!step) {
    // 没有任何可锚定的步骤:直接算完成,不留空遮罩
    return null;
  }

  // 气泡定位:优先下方,放不下则上方;水平方向夹在视口内
  let bubbleTop = 0;
  let bubbleLeft = 0;
  if (rect) {
    const rawLeft = rect.left + rect.width / 2 - BUBBLE_W / 2;
    bubbleLeft = Math.max(12, Math.min(rawLeft, window.innerWidth - BUBBLE_W - 12));
    bubbleTop = arrowUp ? rect.top + rect.height + GAP : rect.top - GAP - BUBBLE_H_EST;
    bubbleTop = Math.max(12, Math.min(bubbleTop, window.innerHeight - BUBBLE_H_EST - 12));
  }

  return (
    <div className="w-tour" role="dialog" aria-modal="true" aria-label="功能引导">
      {/* 点击遮罩 = 跳过 */}
      <div className="w-tour-backdrop" onClick={onSkip} />

      {/* 聚光框:空盒子 + 巨型 box-shadow 形成四周暗化 */}
      {rect ? (
        <div
          className="w-tour-spot"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
          }}
        />
      ) : null}

      <div
        ref={bubbleRef}
        tabIndex={-1}
        className={`w-tour-bubble${arrowUp ? " arrow-up" : " arrow-down"}`}
        style={{ top: bubbleTop, left: bubbleLeft, width: BUBBLE_W }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-tour-head">
          <span className="w-tour-step">{index + 1} / {active.length}</span>
          <button type="button" className="w-tour-x" title="跳过引导" onClick={onSkip}>✕</button>
        </div>
        <h4 className="w-tour-title">{step.title}</h4>
        <p className="w-tour-desc">{step.desc}</p>
        <div className="w-tour-foot">
          <button type="button" className="w-tour-btn ghost" onClick={onSkip}>跳过</button>
          <span className="w-tour-dots">
            {active.map((s, i) => (
              <i key={s.anchor} className={i === index ? "on" : ""} />
            ))}
          </span>
          <button
            type="button"
            className="w-tour-btn ghost"
            disabled={index === 0}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
          >
            上一步
          </button>
          <button type="button" className="w-tour-btn primary" onClick={next}>
            {isLast ? "完成" : "下一步"}
          </button>
        </div>
      </div>
    </div>
  );
}
