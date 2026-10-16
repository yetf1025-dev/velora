/**
 * 飞书机器人通知(Task 30):邀请协作/评论提醒。
 * - 仅向已绑定飞书(openId)的用户发送;未绑定跳过
 * - 失败重试 1 次;失败仅 log,不阻塞主流程
 * - 凭据仅环境变量(NFR-07)
 */
import { sendFeishuMessage } from "./feishu";
import { db } from "./db";
import { users } from "../schema";
import { eq } from "drizzle-orm";

const BASE_URL = process.env.PUBLIC_BASE_URL ?? "";

export async function notifyUser(
  feishuOpenId: string | null,
  title: string,
  linkPath: string,
): Promise<void> {
  if (!feishuOpenId) return;
  const link = `${BASE_URL}${linkPath}`;
  const content = {
    msg_type: "text",
    content: { text: `${title}\n${link}` },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await sendFeishuMessage(feishuOpenId, content);
      return;
    } catch (e) {
      if (attempt === 1) {
        console.error("[notify] 飞书通知失败(已重试):", e instanceof Error ? e.message : e);
      }
    }
  }
}

/** 邀请协作通知:查被邀请人的 feishuOpenId */
export function notifyInvite(docId: number, docTitle: string, inviteeUserId: number): void {
  void (async () => {
    try {
      const [u] = await db.select().from(users).where(eq(users.id, inviteeUserId));
      if (!u) return;
      await notifyUser(u.feishuOpenId, `【Velora】「${docTitle}」邀请你协作`, `/#/doc/${docId}/read`);
    } catch (e) {
      console.error("[notify] 邀请通知失败:", e instanceof Error ? e.message : e);
    }
  })();
}

/** 评论通知:通知文档所有者 */
export function notifyComment(docId: number, docTitle: string, ownerId: number, commenterName: string): void {
  void (async () => {
    try {
      const [u] = await db.select().from(users).where(eq(users.id, ownerId));
      if (!u) return;
      await notifyUser(u.feishuOpenId, `【Velora】${commenterName} 评论了「${docTitle}」`, `/#/doc/${docId}/read`);
    } catch (e) {
      console.error("[notify] 评论通知失败:", e instanceof Error ? e.message : e);
    }
  })();
}
