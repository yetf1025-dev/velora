/**
 * 生产启动入口(start 已无副作用;index.ts 仅导出 startServer 供测试复用)。
 */
import { startServer } from "./index";

const port = Number(process.env.PORT ?? 3000);
startServer(port);
console.log(`velora server listening on http://localhost:${port}`);
