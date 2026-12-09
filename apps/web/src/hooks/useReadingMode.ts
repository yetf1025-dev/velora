/**
 * 阅读模式与专注模式
 * - 阅读模式：隐藏编辑工具，优化排版
 * - 专注模式：进一步简化界面，护眼色背景
 */
import { useEffect, useState } from "react";

export interface ReadingModeState {
  enabled: boolean;
  focusMode: boolean;
}

export function useReadingMode() {
  const [state, setState] = useState<ReadingModeState>({
    enabled: false,
    focusMode: false,
  });

  // 快捷键：⌘⌥R 切换阅读模式，⌘⌥F 切换专注模式
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.altKey) {
        if (e.key.toLowerCase() === "r") {
          e.preventDefault();
          setState(s => ({ ...s, enabled: !s.enabled }));
        } else if (e.key.toLowerCase() === "f") {
          e.preventDefault();
          setState(s => ({ enabled: true, focusMode: !s.focusMode }));
        }
      }

      // Esc 退出专注模式
      if (e.key === "Escape" && state.focusMode) {
        setState(s => ({ ...s, focusMode: false }));
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [state.focusMode]);

  // 应用样式
  useEffect(() => {
    const root = document.documentElement;

    if (state.focusMode) {
      // 专注模式：隐藏所有辅助元素。正文宽度由 .focus-mode .w-doc-main 的样式规则限制,
      // 不在这里写内联的 --content-w —— 内联样式在 <html> 上,退出专注模式后清不掉,
      // 会一直盖住用户选的宽度档位
      root.classList.add("focus-mode");
      root.style.setProperty("--sidebar-w", "0px");
    } else if (state.enabled) {
      // 阅读模式：隐藏编辑工具
      root.classList.add("reading-mode");
      root.classList.remove("focus-mode");
    } else {
      root.classList.remove("reading-mode", "focus-mode");
    }

    return () => {
      root.classList.remove("reading-mode", "focus-mode");
    };
  }, [state.enabled, state.focusMode]);

  const toggle = () => setState(s => ({ ...s, enabled: !s.enabled }));
  const toggleFocus = () => setState(s => ({ enabled: true, focusMode: !s.focusMode }));
  const exit = () => setState({ enabled: false, focusMode: false });

  return { state, toggle, toggleFocus, exit };
}

/**
 * 预估阅读时间
 * 中文 300 字/分钟，英文 200 词/分钟
 */
export function estimateReadTime(text: string): string {
  const cjkCount = (text.match(/[一-龥]/g) || []).length;
  const words = text.split(/\s+/).filter(w => w.length > 0);
  const wordCount = words.length - cjkCount;

  const minutes = Math.ceil((cjkCount / 300) + (wordCount / 200));

  if (minutes < 1) return "< 1 分钟";
  if (minutes === 1) return "约 1 分钟";
  return `约 ${minutes} 分钟`;
}
