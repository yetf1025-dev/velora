/** E2E 种子:两个用户 + 会话 cookie(仅本地联调用,可重复执行)。 */
import { sql } from "drizzle-orm";
import { db, pool } from "../src/lib/db";
import { createSessionToken } from "../src/lib/session";
import { users } from "../src/schema";

async function main(): Promise<void> {
  await db.execute(sql`DELETE c FROM comments c JOIN users u ON c.user_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE c FROM doc_collaborators c JOIN documents d ON c.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE r FROM doc_revisions r JOIN documents d ON r.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE a FROM doc_assets a JOIN documents d ON a.doc_id = d.id JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN users u ON d.owner_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE d FROM documents d JOIN knowledge_bases k ON d.kb_id = k.id JOIN users u ON k.owner_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE k FROM knowledge_bases k JOIN users u ON k.owner_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.execute(sql`DELETE m FROM kb_members m JOIN users u ON m.user_id = u.id WHERE u.username LIKE '__e2e_%'`);
  await db.delete(users).where(sql`username LIKE '__e2e_%'`);

  const [owner] = await db.insert(users).values({ username: "__e2e_owner", email: "tengfei@velora.dev", displayName: "滕飞" });
  const [reader] = await db.insert(users).values({ username: "__e2e_reader", email: "lisi@velora.dev", displayName: "李四" });
  const ownerCookie = await createSessionToken(owner.insertId);
  const readerCookie = await createSessionToken(reader.insertId);
  console.log(JSON.stringify({ owner: { id: owner.insertId, cookie: ownerCookie }, reader: { id: reader.insertId, cookie: readerCookie } }));
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
