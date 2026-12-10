/**
 * 个人文档「申请编辑权限」:界面用的纯判定(角标 / 实时事件的提示文案)。
 * 真相在服务端 —— pendingRequests 只有 owner / manager 的文档才带,这里再按角色挡一道。
 */
import type { DocSummary } from "./api";

/** 侧栏「我的文档」入口的角标:我 owner / manager 的文档里,还在等处理的编辑申请总数 */
export function pendingDocRequests(docs: Pick<DocSummary, "role" | "pendingRequests">[]): number {
  return docs.reduce((n, d) => n + (d.role === "owner" || d.role === "manager" ? d.pendingRequests ?? 0 : 0), 0);
}

export type DocsChangedLike = { kind: string; docId: number; title?: string; by?: string; userId?: number };

/** 这类事件表示"某篇文档的权限申请有变化":相关页面要刷新权限相关的字段,不只是列表 */
export function isAccessChange(kind: string): boolean {
  return kind === "accessRequest" || kind === "accessApproved" || kind === "accessRejected";
}

/**
 * 实时事件(文档列表变更)的提示文案。
 * meId = 当前用户:申请被处理的提示同一条事件会发给申请人和能处理的人,两边该看到不同的说法。
 */
export function docsChangeNotice(e: DocsChangedLike, meId: number): { title: string; detail: string } {
  const title = e.title ?? `#${e.docId}`;
  const mine = e.userId != null && e.userId === meId;
  const handled = e.by ? `· ${e.by} 处理` : "· 已处理";
  switch (e.kind) {
    case "created":
      return { title: "新增文档", detail: title };
    case "deleted":
      return { title: "文档已删除", detail: title };
    case "renamed":
      return { title: "文档已重命名", detail: title };
    case "accessRequest":
      return { title: "收到编辑权限申请", detail: `${e.by ?? "有人"} 申请编辑「${title}」` };
    case "accessApproved":
      return mine
        ? { title: "你已获得编辑权限", detail: e.by ? `「${title}」· ${e.by} 已同意` : `「${title}」` }
        : { title: "编辑权限申请已同意", detail: `「${title}」${handled}` };
    case "accessRejected":
      return mine
        ? { title: "编辑权限申请未通过", detail: `「${title}」,可以重新申请` }
        : { title: "编辑权限申请已拒绝", detail: `「${title}」${handled}` };
    default:
      return { title: "文档已移动", detail: title };
  }
}
