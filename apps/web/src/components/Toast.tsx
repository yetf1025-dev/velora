/**
 * 全局提示(toast):右上角堆叠,自动消失,可手动关闭。
 *
 * 设计取舍:用轻量自建 store 而不是引 UI 库——只需要「推一条消息」这一个能力,
 * 引入组件库不划算。store 是模块级的,任何代码(含 WS 回调)都能直接 toast(),
 * 不必层层传 props。
 */
import { useEffect, useState, useSyncExternalStore } from "react";

export type ToastKind = "info" | "success" | "warn" | "error";
export type Toast = {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  /** 点击后跳转(可选) */
  onClick?: () => void;
};

let seq = 0;
let items: Toast[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

const DURATION: Record<ToastKind, number> = {
  info: 4000,
  success: 3500,
  warn: 6000,
  error: 8000,
};

/** 推一条提示;返回 id 便于手动关闭 */
export function toast(kind: ToastKind, title: string, opts: { detail?: string; onClick?: () => void } = {}): number {
  const id = ++seq;
  const t: Toast = { id, kind, title, detail: opts.detail, onClick: opts.onClick };
  // 最多同时 4 条,超出丢最早的,避免刷屏
  items = [...items, t].slice(-4);
  emit();
  setTimeout(() => dismiss(id), DURATION[kind]);
  return id;
}

export function dismiss(id: number): void {
  items = items.filter((t) => t.id !== id);
  emit();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function snapshot(): Toast[] {
  return items;
}

const ICON: Record<ToastKind, string> = {
  info: "ℹ",
  success: "✓",
  warn: "⚠",
  error: "✕",
};

export function ToastHost(): React.ReactNode {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  // 首帧不渲染,避免 SSR/挂载顺序问题(本项目纯 CSR,保留习惯)
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || list.length === 0) return null;

  return (
    <div className="w-toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div
          key={t.id}
          className={`w-toast is-${t.kind}${t.onClick ? " clickable" : ""}`}
          onClick={() => {
            t.onClick?.();
            dismiss(t.id);
          }}
        >
          <span className="w-toast-icon">{ICON[t.kind]}</span>
          <div className="w-toast-body">
            <div className="w-toast-title">{t.title}</div>
            {t.detail ? <div className="w-toast-detail">{t.detail}</div> : null}
          </div>
          <button
            type="button"
            className="w-toast-close"
            title="关闭"
            onClick={(e) => {
              e.stopPropagation();
              dismiss(t.id);
            }}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
