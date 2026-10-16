/**
 * 飞书开放平台(直接 fetch OpenAPI,不引官方 SDK;登录链路只用三个接口)。
 * - getFeishuUser(code):授权码 → user_access_token → 用户信息(open_id/name/email)
 * - exchangeTicket / saveTicket:绑定流程的临时票据(内存,5 分钟)
 */
import { createHmac } from "node:crypto";

const BASE = "https://open.feishu.cn";

export type FeishuIdentity = { openId: string; name: string; email: string | null; avatarUrl: string | null };

async function postJson<T>(url: string, body: unknown, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

/** 授权码换用户身份(OAuth v2:code → user_access_token → user info) */
export async function getFeishuUser(code: string): Promise<FeishuIdentity | null> {
  const tokenRes = await postJson<{ access_token?: string }>(
    `${BASE}/open-apis/authen/v2/oauth/token`,
    {
      grant_type: "authorization_code",
      client_id: process.env.FEISHU_APP_ID ?? "",
      client_secret: process.env.FEISHU_APP_SECRET ?? "",
      code,
      redirect_uri: process.env.FEISHU_REDIRECT_URI ?? "",
    },
  );
  const userToken = tokenRes.access_token;
  if (!userToken) return null;

  const res = await fetch(`${BASE}/open-apis/authen/v1/user/info`, {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  const info = (await res.json()) as {
    data?: { open_id?: string; name?: string; email?: string; avatar_url?: string };
  };
  const openId = info.data?.open_id;
  if (!openId) return null;
  return {
    openId,
    name: info.data?.name ?? openId,
    email: info.data?.email ?? null,
    avatarUrl: info.data?.avatar_url ?? null,
  };
}

/** 机器人发消息(im/v1/messages,receive_id_type=open_id) */
export async function sendFeishuMessage(openId: string, content: unknown): Promise<void> {
  const tokenRes = await postJson<{ app_access_token?: string }>(
    `${BASE}/open-apis/auth/v3/app_access_token/internal`,
    { app_id: process.env.FEISHU_APP_ID ?? "", app_secret: process.env.FEISHU_APP_SECRET ?? "" },
  );
  const token = tokenRes.app_access_token;
  if (!token) throw new Error("获取 app_access_token 失败");
  const res = await fetch(`${BASE}/open-apis/im/v1/messages?receive_id_type=open_id`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ receive_id: openId, ...(content as Record<string, unknown>) }),
  });
  if (!res.ok) throw new Error(`发消息失败 HTTP ${res.status}`);
}

/** 授权页跳转地址 */
export function authorizeUrl(state: string): string {
  const q = new URLSearchParams({
    app_id: process.env.FEISHU_APP_ID ?? "",
    redirect_uri: process.env.FEISHU_REDIRECT_URI ?? "",
    state,
  });
  return `${BASE}/open-apis/authen/v1/authorize?${q.toString()}`;
}

// ── 绑定票据:未关联身份的首次登录暂存飞书身份,待用户登录后凭票据绑定 ──

type PendingIdentity = { identity: FeishuIdentity; expiresAt: number };
const pending = new Map<string, PendingIdentity>();
const TICKET_TTL_MS = 5 * 60 * 1000;

export function savePendingIdentity(identity: FeishuIdentity): string {
  // 票据:对 openId 的 HMAC(不暴露原始 id,服务端可反查)
  const ticket = createHmac("sha256", process.env.AUTH_SECRET ?? "dev")
    .update(`${identity.openId}:${Date.now()}`)
    .digest("hex")
    .slice(0, 32);
  pending.set(ticket, { identity, expiresAt: Date.now() + TICKET_TTL_MS });
  return ticket;
}

export function takePendingIdentity(ticket: string): FeishuIdentity | null {
  const hit = pending.get(ticket);
  if (!hit) return null;
  pending.delete(ticket);
  if (hit.expiresAt < Date.now()) return null;
  return hit.identity;
}
