/**
 * Session:HttpOnly 签名 cookie(JWT HS256,7 天)。
 * - createSessionCookie(userId):登录成功后 Set-Cookie 值
 * - verifySession(token):校验并解出 userId;无效/过期返回 null
 */
import { SignJWT, jwtVerify } from "jose";

const COOKIE_NAME = "velora_session";
const SESSION_DAYS = 7;

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET ?? "dev-only-secret-change-me";
  return new TextEncoder().encode(s);
}

export async function createSessionToken(userId: number): Promise<string> {
  return new SignJWT({ uid: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(secret());
}

export async function verifySession(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    const uid = payload.uid;
    return typeof uid === "number" ? uid : null;
  } catch {
    return null;
  }
}

export { COOKIE_NAME as SESSION_COOKIE_NAME };
