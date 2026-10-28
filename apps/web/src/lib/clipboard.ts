/**
 * 剪贴板写入(带降级):Clipboard API 仅在安全上下文(HTTPS/localhost)可用,
 * 生产是 http://10.10.3.25:8090 → navigator.clipboard 为 undefined,
 * 直接调用静默失败却提示「已复制」。降级用隐藏 textarea + execCommand。
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* 权限拒绝等,降级 */ }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
