/**
 * 在线成员(文档操作条右侧):显示当前正在查看/编辑这篇文档的人。
 *
 * 数据来自服务端 presence 广播(每次有人进出房间都会重推全量列表)。
 * 同一用户开多个标签页只算一个人 —— 按 userId 去重,避免头像重复堆叠。
 */
import type { PresenceUser } from "@velora/editor-core";

function initials(name: string): string {
  const t = name.trim();
  if (!t) return "?";
  // 英文取词首字母(≤2),中文取首字
  if (/^[\x20-\x7e]+$/.test(t)) {
    return t.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
  }
  return t.slice(0, 1);
}

export function OnlineMembers({
  users,
  meId,
}: {
  users: PresenceUser[];
  meId: number;
}): React.ReactNode {
  if (users.length === 0) return null;

  // 按 userId 去重:同一人多端只显示一个
  const seen = new Set<number>();
  const unique = users.filter((u) => {
    if (seen.has(u.userId)) return false;
    seen.add(u.userId);
    return true;
  });

  const others = unique.filter((u) => u.userId !== meId);
  const me = unique.find((u) => u.userId === meId);
  // 自己排在最前(飞书/Google Docs 习惯),其后按名字排序保证顺序稳定
  const ordered = [...(me ? [me] : []), ...others.sort((a, b) => a.displayName.localeCompare(b.displayName, "zh"))];

  const MAX = 4;
  const shown = ordered.slice(0, MAX);
  const rest = ordered.length - shown.length;

  const title = ordered
    .map((u) => {
      const tags = [u.readOnly ? "只读" : "可编辑"];
      if (u.userId === meId) tags.push("你");
      return `${u.displayName}(${tags.join("/")})`;
    })
    .join("\n");

  return (
    <div className="w-presence" title={`在线 ${ordered.length} 人\n${title}`}>
      <div className="w-presence-stack">
        {shown.map((u) => (
          <span
            key={u.userId}
            className={`w-presence-avatar${u.userId === meId ? " is-me" : ""}`}
            style={{ background: u.color }}
            aria-label={`${u.displayName}${u.userId === meId ? "(你)" : ""}`}
          >
            {initials(u.displayName)}
          </span>
        ))}
        {rest > 0 ? <span className="w-presence-more">+{rest}</span> : null}
      </div>
      <span className="w-presence-label">{ordered.length} 人在线</span>
    </div>
  );
}
