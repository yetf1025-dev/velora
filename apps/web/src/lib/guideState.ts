/**
 * 登录后功能导航的状态层:首次分步引导(Tour)与新特性公告(WhatsNew)。
 *
 * 只做 localStorage 读写与判定,全部是纯函数/无副作用导出,便于单测。
 * 明细规则见 `.ai/web/designs/2026-11-11-login-tour-design.md`:
 * - 按用户隔离(`{meId}` 进 key),换账号互不影响
 * - Tour:有记录(走完或跳过)就不再弹
 * - WhatsNew:严格增量——只展示 `version > 已读版本` 的条目;
 *   首次登录(无记录)读作 0,因此能看到全部历史条目
 */

const TOUR_PREFIX = "velora-tour-done-";
const WHATSNEW_PREFIX = "velora-whatsnew-read-";

function tourKey(meId: number): string {
  return `${TOUR_PREFIX}${meId}`;
}

function whatsNewKey(meId: number): string {
  return `${WHATSNEW_PREFIX}${meId}`;
}

/** 读 localStorage;隐私模式/被禁用时直接抛错,统一降级为"没有记录" */
function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 写 localStorage;失败(配额/隐私模式)静默忽略,不影响主流程 */
function writeRaw(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 忽略:写不进去最多下次再看一次引导 */
  }
}

/** 是否还需要展示首次引导(无完成记录即为真) */
export function shouldShowTour(meId: number): boolean {
  return readRaw(tourKey(meId)) !== "1";
}

/** 记录首次引导已处理(走完或跳过都算处理过,避免每次登录都弹) */
export function markTourDone(meId: number): void {
  writeRaw(tourKey(meId), "1");
}

/** 已读到的公告版本号;无记录读作 0(于是能看到全部历史条目) */
export function readWhatsNewVersion(meId: number): number {
  const raw = readRaw(whatsNewKey(meId));
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** 记录已读到某个公告版本(取较大值,避免回退到旧版本) */
export function markWhatsNewRead(meId: number, version: number): void {
  const next = Math.max(readWhatsNewVersion(meId), Math.floor(version));
  if (next > 0) writeRaw(whatsNewKey(meId), String(next));
}

/**
 * 待展示的公告条目:严格增量,只保留 `version > 已读版本` 的。
 * @param items 全量公告条目
 * @param readVersion 已读版本号(无记录传 0)
 */
export function pickPending<T extends { version: number }>(items: T[], readVersion: number): T[] {
  return items.filter((item) => item.version > readVersion);
}
