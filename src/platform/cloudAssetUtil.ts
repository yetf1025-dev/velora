/**
 * 本地引用判定(桌面端与服务端语义一致:非 http(s)/data:/绝对路径/#)。
 * 独立小模块便于双端复用与单测。
 */
export function isLocalRef(src: string): boolean {
  if (!src) return false;
  return !/^(https?:|data:|\/)/i.test(src) && !src.startsWith("#");
}
