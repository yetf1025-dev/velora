/**
 * 本机最近打开文档(localStorage,跨会话;最多 20 条)。
 * 记录为打开顺序,不存内容;DocPage 打开文档时 touchRecent。
 */
const KEY = "velora-recent-docs";
const KEEP = 20;

export type RecentEntry = { id: number; at: number };

export function readRecent(): RecentEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as RecentEntry[];
    return Array.isArray(raw) ? raw.filter((r) => typeof r?.id === "number" && typeof r?.at === "number") : [];
  } catch {
    return [];
  }
}

export function touchRecent(id: number): void {
  const next = [{ id, at: Date.now() }, ...readRecent().filter((r) => r.id !== id)].slice(0, KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* 存储满等,忽略 */ }
}
