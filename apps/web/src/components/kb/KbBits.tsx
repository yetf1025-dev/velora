/** 知识库通用小件:图标 / 角色徽标 / 头像堆叠 / 姓名缩写。 */
export const KB_ICONS = ["📐", "🧩", "📊", "🛠️", "🧭", "✨", "📚", "💡"];

const KB_TINTS = ["#eef1ff", "#ecfdf5", "#e8f7fb", "#fff7ed", "#fef2f2", "#f5f3ff", "#f0f3f9", "#fffbe8"];

export function tintOfIcon(icon: string): string {
  const i = KB_ICONS.indexOf(icon);
  return KB_TINTS[(i < 0 ? 6 : i) % KB_TINTS.length];
}

export function KbIcon({ icon, size = 40 }: { icon: string; size?: number }): React.ReactNode {
  return (
    <span
      className="w-kb-icon"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.5),
        background: tintOfIcon(icon),
      }}
      aria-hidden="true"
    >
      {icon || "📚"}
    </span>
  );
}

/** 英文取词首字母(≤2),中文取首字(与顶栏头像同规则) */
export function initials(name: string): string {
  const t = (name ?? "").trim();
  if (t === "") return "?";
  if (/^[\x20-\x7e]+$/.test(t)) {
    return t.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
  }
  return t.slice(0, 1);
}

const AV_COLORS = ["#4f6ff5", "#0f9d75", "#f59e0b", "#8b5cf6", "#ef4444", "#0891b2"];

export function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AV_COLORS[h % AV_COLORS.length];
}

export function KbAvatars({
  names,
  total,
  max = 4,
}: {
  names: string[];
  total?: number;
  max?: number;
}): React.ReactNode {
  const shown = names.slice(0, max);
  const rest = Math.max(0, (total ?? names.length) - shown.length);
  if (shown.length === 0 && rest === 0) return null;
  return (
    <span className="w-kb-avs">
      {shown.map((n, i) => (
        <span
          key={`${n}-${i}`}
          className="w-kb-av"
          style={{ background: avatarColor(n) }}
          title={n}
        >
          {initials(n)}
        </span>
      ))}
      {rest > 0 ? <span className="w-kb-av more">+{rest}</span> : null}
    </span>
  );
}

export const ROLE_LABEL: Record<string, string> = {
  owner: "所有者",
  manager: "可管理",
  editor: "可编辑",
  reader: "可阅读",
};

export function roleLabel(role: string | null | undefined): string {
  return role ? (ROLE_LABEL[role] ?? role) : "未加入";
}

export function RoleBadge({ role }: { role: string | null }): React.ReactNode {
  if (!role) return <span className="w-badge">可发现</span>;
  return <span className={`w-badge ${role}`}>{roleLabel(role)}</span>;
}
