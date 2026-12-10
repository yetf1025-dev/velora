/**
 * 知识库加入申请:界面用的几个纯判定(角标 / 提示文案)。
 * 真相在服务端 —— pendingRequests 只有 owner/manager 才非 0,这里再按角色挡一道。
 */

/** owner / manager 才能看到并处理加入申请 */
export function isKbManager(role: string | null | undefined): boolean {
  return role === "owner" || role === "manager";
}

/** 侧栏「知识库」入口的角标:我有权处理的、还在等处理的申请总数 */
export function pendingKbRequests(kbs: { role: string | null; pendingRequests: number }[]): number {
  return kbs.reduce((n, k) => n + (isKbManager(k.role) ? k.pendingRequests : 0), 0);
}

/** 「申请访问」之后的提示。申请已经落库、站内可见;飞书只是附加渠道,送没送出要如实说 */
export function applyNotice(r: { already?: boolean; delivered: boolean; ownerName: string }): { title: string; detail: string } {
  if (r.already) return { title: "你已经在这个知识库里", detail: "" };
  // 名字两侧留空格:显示名常是英文账号(如 yetengfei),不留会和中文字粘在一起
  const who = r.ownerName ? `管理员 ${r.ownerName} ` : "管理员";
  return {
    title: "申请已提交",
    detail: `等待${who}在知识库里处理${r.delivered ? "(已同时通过飞书通知)" : ""}`,
  };
}
