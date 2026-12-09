/**
 * 正文宽度三档:舒适 / 标准(默认) / 全宽(2026-11-24 确认)。
 *
 * 这里只管"当前是哪一档"和它的持久化;每档的像素值在 web.css 里算
 * (html[data-preset] → --w-* → --content-w),所以视口变了宽度自动跟随,不用监听 resize。
 *
 * 以前存的是像素值(720 / 880 / 1100 / 1400,写在 localStorage 的 velora-content-w 里),
 * 并且直接把像素值写进 <html> 的内联样式 —— 那样视口再宽正文也不会变宽(2K 下仍只占 33%)。
 */

export type ContentPreset = "comfort" | "standard" | "full";

export const CONTENT_PRESETS: { id: ContentPreset; label: string; title: string }[] = [
  { id: "comfort", label: "舒适", title: "固定 880px(与原来一样)" },
  { id: "standard", label: "标准", title: "随屏幕变宽,880 ~ 1280px" },
  { id: "full", label: "全宽", title: "占满可用宽度" },
];

export const DEFAULT_PRESET: ContentPreset = "standard";
const STORAGE_KEY = "velora-content-preset";
/** 旧版存的像素值键(不再写入;读到时迁移成档位) */
const LEGACY_KEY = "velora-content-w";

export function isContentPreset(v: unknown): v is ContentPreset {
  return CONTENT_PRESETS.some((p) => p.id === v);
}

/** 旧像素值 → 档位 */
export function presetFromLegacyWidth(px: number): ContentPreset {
  if (!Number.isFinite(px) || px <= 0) return DEFAULT_PRESET;
  if (px <= 880) return "comfort";
  if (px >= 1400) return "full";
  return "standard";
}

/** 读当前档位。有新记录用新记录;只有旧像素记录就迁移;都没有用默认 */
export function readContentPreset(storage: Storage | null = safeStorage()): ContentPreset {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    if (isContentPreset(saved)) return saved;
    const legacy = Number(storage?.getItem(LEGACY_KEY));
    if (storage?.getItem(LEGACY_KEY) != null && Number.isFinite(legacy)) return presetFromLegacyWidth(legacy);
  } catch {
    /* 隐私模式 / 被禁用:用默认 */
  }
  return DEFAULT_PRESET;
}

/** 设档位:写 <html data-preset>,并持久化。旧像素记录一并清掉,免得两份记录打架 */
export function applyContentPreset(preset: ContentPreset, storage: Storage | null = safeStorage()): void {
  const root = document.documentElement;
  root.dataset.preset = preset;
  // 旧版可能在 <html> 上留了内联的 --content-w(像素),优先级高于样式表,必须清掉
  root.style.removeProperty("--content-w");
  try {
    storage?.setItem(STORAGE_KEY, preset);
    storage?.removeItem(LEGACY_KEY);
  } catch {
    /* 写不进去最多下次回到默认档 */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
