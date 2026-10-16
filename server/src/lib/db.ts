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
