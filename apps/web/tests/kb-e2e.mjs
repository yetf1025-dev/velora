/**
 * 知识库 P0 手工 e2e(真实浏览器 + 真实服务端):
 *   node apps/web/tests/kb-e2e.mjs
 * 前置:
 *   1) server 起在 3100(DATABASE_URL 指向 velora_test)
 *   2) `cd server && npx tsx scripts/seed-kb-e2e.ts > /tmp/velora-e2e-users.json`
 *   3) `cd apps/web && VELORA_API_TARGET=http://localhost:3100 npx vite --port 14800`
 * 产出截图:.ai/web/designs/2026-11-18-kb-ui/e2e/
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.KB_E2E_BASE ?? "http://localhost:14800";
const SHOTS = path.resolve(".ai/web/designs/2026-11-18-kb-ui/e2e");
fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const users = JSON.parse(fs.readFileSync("/tmp/velora-e2e-users.json", "utf8"));
const errors = [];

const browser = await chromium.launch();

async function context(cookie, uid) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await c.addCookies([{ name: "velora_session", value: cookie, url: BASE }]);
  await c.addInitScript((id) => {
    localStorage.setItem(`velora-tour-done-${id}`, "1");
    localStorage.setItem(`velora-whatsnew-read-${id}`, "99");
  }, uid);
  await c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await c.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  return { c, page };
}

async function shot(page, name) {
  await closeToasts(page);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: false });
}

async function closeToasts(page) {
  for (let i = 0; i < 6; i++) {
    const n = page.locator(".w-toast-close");
    if ((await n.count()) === 0) return;
    await n.first().click().catch(() => {});
    await page.waitForTimeout(60);
  }
}

/* ───────────── owner:建库 / 目录 / 文档 ───────────── */
const { page } = await context(users.owner.cookie, users.owner.id);
await page.goto(`${BASE}/#/kb`);
await page.waitForSelector(".w-kb-head h1", { timeout: 20000 });
await shot(page, "01-kb-list-empty.png");

await page.locator(".w-kb-head").getByRole("button", { name: /新建知识库/ }).click();
await page.waitForSelector(".w-kb-modal");
await page.fill("#kb-name", "产品与架构");
await page.fill("#kb-desc", "Velora 产品定义、架构决策与路线图。所有 ADR 都收在这里。");
await page.locator(".w-kb-iconopt", { hasText: "📐" }).click();
await page.locator(".w-kb-seg-opt", { hasText: "全公司可发现" }).click();
await shot(page, "02-new-kb-dialog.png");
await page.getByRole("button", { name: "创建知识库", exact: true }).click();
await page.waitForURL(/#\/kb\/\d+/, { timeout: 20000 });
await page.waitForSelector(".w-kb-hero-title");
const kbId = Number(page.url().match(/kb\/(\d+)/)[1]);
await page.waitForTimeout(300);

await page.getByRole("button", { name: "＋ 目录", exact: true }).click();
const folderInput = page.locator(".w-sidebar .w-inline-edit");
await folderInput.waitFor();
await folderInput.pressSequentially("架构决策", { delay: 30 });
if ((await folderInput.inputValue()) !== "架构决策") throw new Error("目录名输入被重置: " + (await folderInput.inputValue()));
await page.press(".w-sidebar .w-inline-edit", "Enter");
await page.waitForSelector('.w-side-folder-name[title="架构决策"]', { timeout: 10000 });

await page.getByRole("button", { name: "＋ 文档", exact: true }).click();
await page.waitForURL(/#\/doc\/\d+/, { timeout: 20000 });
await page.waitForSelector(".w-title-input", { timeout: 20000 });
const docId = Number(page.url().match(/doc\/(\d+)/)[1]);
const docUrl = page.url();
await page.fill(".w-title-input", "ADR-003:三条边界");
await page.locator(".w-title-input").blur();

const md = `# ADR-003:三条边界

- 状态:已接受
- 日期:2026-08-11

## 决策

\`\`\`text
React Application          Rust/Tauri
(用户看到什么、怎么操作)     (桌面系统能做什么)
       │                        │
   Editor  UI  AI           FS  Git  Export
       │
     Tiptap
       │
  ProseMirror                (文档是什么)
       │
Velora Document Model
\`\`\`

1. **React ≠ 文档模型** —— React 只负责渲染与交互,文档真相在 ProseMirror Document
2. **Tiptap ≠ Markdown** —— Markdown 进出都经过 remark 层,Tiptap 不持有文件格式语义
3. **Tauri ≠ 业务逻辑** —— Rust 侧只做 FS / Git / Export 等系统能力,不含文档业务规则

## 执行方式

MVP 阶段单 package,用 ESLint \`import/no-restricted-paths\` 强制依赖方向:

> editor/ 不依赖 React UI 组件;src/ 不反向依赖 Tauri 命令细节,经 src/platform/ 薄适配层调用。

当出现第二个消费者(CLI / 服务端渲染 / AI 批量处理)时,再把 document/ + markdown/ 抽为独立 package。`;
const putStatus = await page.evaluate(async ({ id, contentMd }) => {
  const r = await fetch(`/api/docs/${id}/content`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: 1, contentMd }),
  });
  return r.status;
}, { id: docId, contentMd: md });
if (putStatus !== 200) throw new Error("写入正文失败: " + putStatus);
await page.reload();
await page.waitForSelector(".w-article .ProseMirror h1", { timeout: 20000 });
await page.locator(".w-article .ProseMirror p").last().click();
await shot(page, "03-kb-doc.png");

await page.goto(`${BASE}/#/kb/${kbId}`);
await page.waitForSelector(".w-kb-hero-title", { timeout: 20000 });
await page.waitForTimeout(400);
await shot(page, "04-kb-home.png");

/* ───────────── reader:可发现 / 申请 / 受限页 ───────────── */
const { page: rp } = await context(users.reader.cookie, users.reader.id);
await rp.goto(`${BASE}/#/kb`);
const discoverable = rp.locator(".w-kb-card", { hasText: "产品与架构" });
await discoverable.waitFor({ timeout: 20000 });
if ((await discoverable.locator(".w-kb-apply").count()) === 0) throw new Error("reader 应看到「申请访问」");
await shot(rp, "05-discoverable.png");
await rp.goto(`${BASE}/#/kb/${kbId}`);
await rp.waitForSelector(".w-kb-restricted", { timeout: 20000 });
await shot(rp, "06-restricted.png");
await rp.goto(`${BASE}/#/kb`);
await rp.locator(".w-kb-card", { hasText: "产品与架构" }).waitFor({ timeout: 20000 });
await rp.locator(".w-kb-card", { hasText: "产品与架构" }).locator(".w-kb-apply").click();
await rp.waitForSelector(".w-toast", { timeout: 10000 });
await closeToasts(rp);

/* ───────────── owner:邀请 reader ───────────── */
await page.goto(`${BASE}/#/kb/${kbId}`);
await page.waitForSelector(".w-kb-hero-title", { timeout: 20000 });
await page.getByRole("button", { name: /知识库设置/ }).click();
await page.waitForSelector(".w-kb-modal");
await page.getByRole("button", { name: "成员与权限", exact: true }).click();
await page.locator(".w-kb-modal select").first().selectOption("reader");
await page.fill(".w-kb-modal input[placeholder='搜索姓名或邮箱…']", "李四");
await page.waitForSelector(".w-kb-suggest .opt", { timeout: 10000 });
await page.locator(".w-kb-suggest .opt").first().click();
await page.waitForSelector(".w-kb-mrow", { timeout: 10000 });
await page.waitForTimeout(300);
await shot(page, "07-members.png");
await page.getByRole("button", { name: "关闭", exact: true }).click();

/* ───────────── owner:复制链接 ───────────── */
await page.goto(docUrl);
await page.waitForSelector(".w-title-input", { timeout: 20000 });
await page.getByRole("button", { name: /复制链接/ }).click();
await page.waitForSelector(".w-toast", { timeout: 10000 });
const copied = await page.evaluate(async () => {
  try { return await navigator.clipboard.readText(); } catch { return ""; }
});
if (!copied.includes("/#/doc/")) throw new Error("复制链接内容异常: " + copied);
await closeToasts(page);

/* ───────────── owner:个人文档移入知识库 ───────────── */
await page.goto(`${BASE}/#/docs`);
await page.waitForSelector(".w-sidebar", { timeout: 20000 });
const personal = await page.evaluate(async () => {
  const res = await fetch("/api/docs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentMd: "# 本地缓存策略\n\n这是一篇准备迁入知识库的个人文档。", title: "本地缓存策略" }),
  });
  return res.json();
});
if (!personal?.id) throw new Error("创建个人文档失败");
await page.reload();
await page.waitForSelector(".w-sidebar", { timeout: 20000 });
const row = page.locator(".w-side-doc", { hasText: "本地缓存策略" }).first();
await row.waitFor({ timeout: 10000 });
await row.hover();
await row.locator(".w-side-doc-more").click();
await page.getByRole("button", { name: /移入知识库/ }).click();
await page.waitForSelector(".w-kb-modal");
await page.waitForTimeout(300);
await shot(page, "08-move-dialog.png");
const moveResp = page.waitForResponse((r) => r.url().includes("/move-to-kb") && r.request().method() === "POST");
await page.getByRole("button", { name: "移动", exact: true }).click();
const mv = await moveResp;
if (!mv.ok()) throw new Error("移入知识库失败: HTTP " + mv.status());
await page.locator(".w-toast.is-success", { hasText: "已移入知识库" }).waitFor({ timeout: 10000 });
await page.waitForTimeout(300);

await page.goto(`${BASE}/#/kb/${kbId}`);
await page.waitForSelector(".w-kb-docline", { timeout: 20000 });
const recentText = await page.locator(".w-kb-doclist").innerText();
if (!recentText.includes("本地缓存策略")) throw new Error("移入后知识库最近更新未出现该文档");
const personalTitles = await page.evaluate(async () => {
  const r = await (await fetch("/api/docs")).json();
  return (r.docs ?? []).map((d) => d.title);
});
if (personalTitles.includes("本地缓存策略")) throw new Error("移入后个人列表仍出现该文档");
await page.goto(`${BASE}/#/kb`);
await page.locator(".w-kb-card", { hasText: "产品与架构" }).waitFor({ timeout: 10000 });
await shot(page, "09-kb-list-cards.png");

/* ───────────── reader:加入后的只读视图 ───────────── */
await rp.goto(`${BASE}/#/kb`);
await rp.reload();
await rp.locator(".w-kb-card", { hasText: "产品与架构" }).waitFor({ timeout: 20000 });
await rp.locator(".w-kb-card", { hasText: "产品与架构" }).click();
await rp.waitForSelector(".w-kb-hero-title", { timeout: 20000 });
if ((await rp.getByRole("button", { name: /新建文档/ }).count()) > 0) throw new Error("reader 不应看到新建文档");
if ((await rp.getByRole("button", { name: /邀请成员/ }).count()) > 0) throw new Error("reader 不应看到邀请成员");
await rp.waitForTimeout(400);
await shot(rp, "10-reader-home.png");
await rp.locator(".w-kb-docline").first().click();
await rp.waitForSelector(".w-doctitle", { timeout: 20000 });
await rp.waitForTimeout(800);
if ((await rp.locator(".w-title-input").count()) > 0) throw new Error("reader 不应能编辑标题");
await rp.locator(".w-article .ProseMirror p").last().click();
await shot(rp, "11-reader-doc.png");

/* ───────────── 交互回归:重命名 / 拖拽 / 移出 ───────────── */
{
  // 切回 owner
  const op = page;
  await op.goto(`${BASE}/#/kb/${kbId}`);
  await op.waitForSelector(".w-side-folder-name", { timeout: 20000 });

  // 新建目录 → 重命名
  await op.getByRole("button", { name: "＋ 目录", exact: true }).click();
  await op.fill(".w-sidebar .w-inline-edit", "会议纪要");
  await op.press(".w-sidebar .w-inline-edit", "Enter");
  const folderRowEl = op.locator(".w-side-folder", { hasText: "会议纪要" }).first();
  await folderRowEl.waitFor({ timeout: 10000 });
  await folderRowEl.hover();
  await folderRowEl.locator(".w-side-folder-menu").click();
  await op.getByRole("button", { name: "重命名", exact: true }).click();
  await op.fill(".w-sidebar .w-inline-edit", "会议纪要 2026");
  await op.press(".w-sidebar .w-inline-edit", "Enter");
  await op.locator(".w-side-folder-name[title='会议纪要 2026']").waitFor({ timeout: 10000 });

  // 拖拽:把「本地缓存策略」拖进「架构决策」
  const dragDoc = op.locator(".w-side-doc", { hasText: "本地缓存策略" }).first();
  const dragTarget = op.locator(".w-side-folder", { hasText: "架构决策" }).first();
  await op.dragAndDrop(".w-side-doc:has-text('本地缓存策略')", ".w-side-folder:has-text('架构决策')");
  await op.waitForTimeout(800);
  const movedFolder = await op.evaluate(async ({ id }) => {
    const r = await (await fetch(`/api/kbs/${id}/docs`)).json();
    return r.docs.find((d) => d.title === "本地缓存策略")?.kbFolderId ?? null;
  }, { id: kbId });
  const folderIds = await op.evaluate(async ({ id }) => {
    const r = await (await fetch(`/api/kbs/${id}/folders`)).json();
    return r.folders.map((f) => ({ id: f.id, name: f.name }));
  }, { id: kbId });
  const target = folderIds.find((f) => f.name === "架构决策");
  if (!target || movedFolder !== target.id) throw new Error("拖拽移动未生效: " + movedFolder);

  // 文档页移出知识库(先展开刚拖入的目录)
  await op.locator(".w-side-folder-name[title='架构决策']").click();
  await op.locator(".w-side-doc", { hasText: "本地缓存策略" }).first().click();
  await op.waitForSelector(".w-kb-doc-menu", { timeout: 20000 });
  op.once("dialog", (d) => d.accept());
  await op.locator(".w-kb-doc-menu .w-pill").click();
  await op.locator(".w-kb-doc-pop button", { hasText: "移出知识库" }).click();
  await op.waitForURL(/#\/docs/, { timeout: 20000 });
  const backInPersonal = await op.evaluate(async () => {
    const r = await (await fetch("/api/docs")).json();
    return (r.docs ?? []).some((d) => d.title === "本地缓存策略");
  });
  if (!backInPersonal) throw new Error("移出知识库后个人列表未出现");
  console.log("interaction regression OK");
}

await browser.close();
if (errors.length) {
  console.log("CONSOLE ERRORS:\n" + errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("KB E2E OK; screenshots:", SHOTS);
}
