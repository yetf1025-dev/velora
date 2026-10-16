/**
 * 启动入口:HTTP + WebSocket upgrade 挂载。测试用 startServer(port) 拿 server 实例。
 */
import { serve } from "@hono/node-server";
import { app } from "./app";
import { handleUpgrade } from "./routes/ws";
import { startLockSweeper } from "./lib/locks";

export function startServer(port: number) {
  startLockSweeper();
  const server = serve({ fetch: app.fetch, port });
  server.on("upgrade", (req, socket, head) => {
    void handleUpgrade(req, socket, head);
  });
  return server;
}


