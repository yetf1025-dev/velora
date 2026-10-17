/**
 * 标题栏宽度档位切换(与 Web 端一致的就近调节)。
 * 四档映射到编辑器列宽上限(prefsStore.editorMaxWidth,760~1440)。
 */
import { usePrefsStore } from "../settings/prefsStore";

const STEPS: [number, string][] = [
  [820, "窄"],
  [1080, "中"],
  [1260, "宽"],
  [1440, "全宽"],
];

export function WidthControl() {
  const current = usePrefsStore((s) => s.editorMaxWidth);
  const set = usePrefsStore((s) => s.setEditorMaxWidth);
  // 当前宽度落在档位 ±90 内视为该档
  const active = STEPS.find(([w]) => Math.abs(current - w) <= 90);

  return (
    <div className="w-width-ctl" title="编辑器内容宽度">
      {STEPS.map(([w, label]) => (
        <button
          key={w}
          className={active?.[0] === w ? "active" : ""}
          onClick={() => set(w)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
