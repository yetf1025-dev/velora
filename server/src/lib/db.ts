/**
 * 数据库连接。测试环境 DATABASE_URL 指向 docker 的 3307 实例(velora_test 库)。
 */
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";

const url = process.env.DATABASE_URL ?? "mysql://root@127.0.0.1:3307/velora_test";

export const pool = mysql.createPool({
  uri: url,
  connectionLimit: 10,
  charset: "utf8mb4_unicode_ci",
});

export const db = drizzle(pool, { schema: {}, mode: "default" });

/**
 * 死锁重试:并发插入/行锁下 InnoDB 会回滚报 ER_LOCK_DEADLOCK(1213),
 * 标准处理是整事务重试。指数退避 3 次。
 */
export async function withDeadlockRetry<T>(fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await db.transaction(fn);
    } catch (e) {
      lastErr = e;
      const code = (e as { code?: string }).code;
      if (code === "ER_LOCK_DEADLOCK" && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 50 * 2 ** i));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}
