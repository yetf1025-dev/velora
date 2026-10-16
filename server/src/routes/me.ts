/**
 * GET /api/me —— 当前登录用户与飞书绑定状态。
 */
import { Hono } from "hono";
import { authMiddleware, AppEnv } from "../middleware/auth";

export const meRoute = new Hono<AppEnv>();

meRoute.use("/me", authMiddleware);
meRoute.get("/me", (c) => {
  const user = c.get("user");
  return c.json({
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    feishuBound: user.feishuOpenId != null,
  });
});
