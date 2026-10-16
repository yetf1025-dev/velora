/**
 * 迁移脚本:按序执行 drizzle/ 下未应用的迁移(记录于 __drizzle_migrations)。
 * drizzle-kit migrate 对 mysql 的运行依赖交互确认场景少,这里直接用 kit 的 migrate API。
 */
import { migrate } from "drizzle-orm/mysql2/migrator";
import { db, pool } from "../lib/db";

async function main(): Promise<void> {
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("migrations applied");
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
