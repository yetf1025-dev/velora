/**
 * 复现 doc33 评论问题:灌入生产 doc33 全文 + 54 条评论到本地测试库,
 * 建测试用户并打印会话 cookie。用 tsx 跑:DATABASE_URL 默认 3307/velora_test。
 */
import { readFileSync } from "node:fs";
import { db, pool } from "../src/lib/db";
import { comments, docCollaborators, documents, users } from "../src/schema";
import { createSessionToken } from "../src/lib/session";
import { eq } from "drizzle-orm";

const md = readFileSync("/tmp/doc33.md", "utf8");
const rows = readFileSync("/tmp/doc33_comments.tsv", "utf8").split("\n").filter(Boolean);

async function main() {
  // 清理旧复现数据
  const [old] = await db.select().from(documents).where(eq(documents.title, "复现-doc33")).limit(1);
  if (old) {
    await db.delete(comments).where(eq(comments.docId, old.id));
    await db.delete(documents).where(eq(documents.id, old.id));
  }
  await db.delete(users).where(eq(users.username, "zhoulei-test"));

  const [u] = await db
    .insert(users)
    .values({ username: "zhoulei-test", email: "zl-test@t.local", displayName: "周磊(测试)" })
    .catch(() => db.select().from(users).where(eq(users.username, "zhoulei-test")) as never);
  const [user] = await db.select().from(users).where(eq(users.username, "zhoulei-test"));

  const ins = await db
    .insert(documents)
    .values({ title: "复现-doc33", ownerId: user.id, contentMd: md, version: 41 });
  const docId = ins[0].insertId;
  await db.insert(docCollaborators).values({ docId, userId: user.id, role: "owner" });

  // 灌评论:保持相对顺序与锚点(原 id 仅打印)
  let n = 0;
  for (const line of rows) {
    const parts = line.split("\t");
    if (parts.length < 6) continue;
    const [, userId, parentId, body, createdAt, anchorRaw] = parts;
    let anchor: unknown;
    try {
      anchor = JSON.parse(anchorRaw);
    } catch {
      anchor = { quote: "", prefix: "", suffix: "" };
    }
    await db.insert(comments).values({
      docId,
      userId: user.id,
      body: body.slice(0, 500),
      anchorJson: anchor as never,
      parentId: null,
      createdAt: new Date(createdAt.replace(" ", "T") + "Z"),
    });
    n++;
  }
  const token = await createSessionToken(user.id);
  console.log(JSON.stringify({ docId, comments: n, cookie: token }));
  await pool.end();
}

main();
