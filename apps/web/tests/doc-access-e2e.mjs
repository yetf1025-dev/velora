/**
 * 个人文档「申请编辑权限」手工 e2e(真实浏览器 + 真实服务端,所有者与读者各一个上下文):
 *   node apps/web/tests/doc-access-e2e.mjs
 * 覆盖:
 *   读者申请 → 所有者开着文档时【当场】收到提示(不用刷新):侧栏「我的文档」角标、文档行红点、分享按钮角标
 *   → 分享面板里同意 → 读者页面不刷新即变为可编辑,并且真的能保存
 *   → 第二篇走拒绝路径:读者仍是只读、可以重新申请;第一篇不受影响
 * 前置同 kb-e2e.mjs(server 3100 / 种子用户 / web 14800),地址可用 DOC_E2E_BASE 覆盖。
 * 产出截图:.ai/web/e2e/doc-access/
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.DOC_E2E_BASE ?? process.env.KB_E2E_BASE ?? "http://localhost:14800";
const SHOTS = path.resolve(".ai/web/e2e/doc-access");
fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const users = JSON.parse(fs.readFileSync("/tmp/velora-e2e-users.json", "utf8"));
const errors = [];

const api = (cookie) => async (p, init = {}) => {
  const r = await fetch(BASE + p, {
    ...init,
    headers: { "Content-Type": "application/json", Cookie: `velora_session=${cookie}` },
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const ownerApi = api(users.owner.cookie);
const readerApi = api(users.reader.cookie);

const browser = await chromium.launch();

async function context(user) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await c.addCookies([{ name: "velora_session", value: user.cookie, url: BASE }]);
  await c.addInitScript((id) => {
    localStorage.setItem(`velora-tour-done-${id}`, "1");
    localStorage.setItem(`velora-whatsnew-read-${id}`, "99");
  }, user.id);
  const page = await c.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${user === users.owner ? "owner" : "reader"}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`pageerror(${user === users.owner ? "owner" : "reader"}): ${e.message}`));
  return page;
}

async function shot(page, name) {
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: false });
}

/** 只读用户尝试编辑(双击正文)→ 出提示条;返回提示条文字 */
async function tryEdit(page) {
  await page.locator(".w-article .ProseMirror p").first().dblclick();
  await page.waitForSelector(".w-noperm-bar", { timeout: 10000 });
  return (await page.locator(".w-noperm-bar").innerText()).replace(/\s+/g, " ");
}

const editableOf = (page) => page.evaluate(() => document.querySelector(".w-article .ProseMirror").contentEditable === "true");

async function openDoc(page, docId) {
  await page.goto(`${BASE}/#/doc/${docId}/read`);
  await page.reload();
  await page.waitForSelector(".w-article .ProseMirror", { timeout: 20000 });
  // 等协同连接建立(实时提醒靠它)
  await page.waitForTimeout(1500);
}

/* ───────────── 准备:两篇文档,读者都是只读协作者 ───────────── */
async function makeDoc(title) {
  const r = await ownerApi("/api/docs", { method: "POST", body: JSON.stringify({ contentMd: `# ${title}\n\n这一段是正文。`, title }) });
  if (!r.body?.id) throw new Error("建文档失败: " + JSON.stringify(r));
  const id = r.body.id;
  const inv = await ownerApi(`/api/docs/${id}/collaborators`, { method: "POST", body: JSON.stringify({ userId: users.reader.id, role: "reader" }) });
  if (inv.status !== 200) throw new Error("邀请读者失败: " + inv.status);
  return id;
}
const LONG_TITLE = "需要评审的设计文档——关于对象模型与存储层拆分方案的说明(评审前请先读第三节)";
const docId = await makeDoc(LONG_TITLE);

/* 所有者先开着这篇文档(协同连接建好),才能验证"当场收到提醒" */
const owner = await context(users.owner);
await openDoc(owner, docId);
if (!(await editableOf(owner))) throw new Error("owner 应可编辑");

/* ───────────── 读者:只读 → 申请 ───────────── */
const reader = await context(users.reader);
await openDoc(reader, docId);
if (await editableOf(reader)) throw new Error("reader 起初应是只读");
if ((await owner.locator(".w-nav-alert").count()) > 0) throw new Error("没有申请时侧栏不应有角标");

let bar = await tryEdit(reader);
if (!bar.includes("申请编辑权限")) throw new Error("只读用户尝试编辑应看到「申请编辑权限」: " + bar);
await shot(reader, "01-reader-noperm.png");

await reader.getByRole("button", { name: "申请编辑权限", exact: true }).click();
await reader.waitForSelector(".w-noperm-bar :text('申请已提交')", { timeout: 10000 });
bar = (await reader.locator(".w-noperm-bar").innerText()).replace(/\s+/g, " ");
if (bar.includes("飞书")) throw new Error("没送出飞书就不该提飞书: " + bar);
await shot(reader, "02-reader-applied.png");

/* ───────────── 所有者:当场收到提醒(页面不刷新) ───────────── */
await owner.locator(".w-toast", { hasText: "收到编辑权限申请" }).waitFor({ timeout: 15000 });
const toastText = (await owner.locator(".w-toast", { hasText: "收到编辑权限申请" }).innerText()).replace(/\s+/g, " ");
if (!toastText.includes("李四") || !toastText.includes(LONG_TITLE)) throw new Error("提示应说明是谁、哪篇文档: " + toastText);
const navBadge = owner.locator(".w-navitem", { hasText: "我的文档" }).locator(".w-nav-alert");
await navBadge.waitFor({ timeout: 10000 });
if ((await navBadge.innerText()).trim() !== "1") throw new Error("侧栏「我的文档」角标应为 1");
const rowBadge = owner.locator(".w-side-doc .m-req");
await rowBadge.waitFor({ timeout: 10000 });
if ((await rowBadge.count()) !== 1) throw new Error("侧栏应有且只有 1 行带「申请待处理」徽标");
if (!(await rowBadge.innerText()).includes("🙋")) throw new Error("文档行徽标文字异常: " + (await rowBadge.innerText()));
// 徽标要真的看得见、整枚在行内;它盖住标题尾部时,底下的渐变底必须出现(否则标题会从徽标边上露出来)
const rowCheck = await owner.evaluate(() => {
  const m = document.querySelector(".w-side-doc .m-req");
  const box = m.getBoundingClientRect();
  const row = m.closest(".w-side-doc");
  const rb = row.getBoundingClientRect();
  const ops = m.closest(".w-side-doc-ops");
  return {
    opacity: getComputedStyle(m).opacity,
    inside: box.right <= rb.right + 0.5 && box.left >= rb.left - 0.5 && box.top >= rb.top - 0.5 && box.bottom <= rb.bottom + 0.5,
    maskOpacity: getComputedStyle(ops, "::before").opacity,
    // 标题文字是否长到伸进了徽标底下(短标题测不出渐变底有没有用)
    titleUnderBadge: row.querySelector(".t").scrollWidth > box.left - row.querySelector(".t").getBoundingClientRect().left,
  };
});
if (rowCheck.opacity !== "1") throw new Error("「申请待处理」徽标应常显,opacity=" + rowCheck.opacity);
if (!rowCheck.inside) throw new Error("「申请待处理」徽标溢出了文档行: " + JSON.stringify(rowCheck));
if (rowCheck.maskOpacity !== "1") throw new Error("徽标常显时渐变底也应出现: " + JSON.stringify(rowCheck));
if (!rowCheck.titleUnderBadge) throw new Error("用例标题应长到伸进徽标底下,否则测不出遮挡问题: " + JSON.stringify(rowCheck));
await owner.locator(".w-side-doc", { has: owner.locator(".m-req") }).screenshot({ path: path.join(SHOTS, "03b-owner-row-zoom.png"), scale: "css" });
await shot(owner, "03-owner-realtime.png");
await closeToasts(owner);

/* ───────────── 所有者:分享面板 → 同意 ───────────── */
await owner.locator('button[aria-label="分享"]').click();
await owner.waitForSelector(".w-share-pop");
const reqRow = owner.locator(".w-share-pop .w-kb-req", { hasText: "李四" });
await reqRow.waitFor({ timeout: 10000 });
// 分享弹层只有 560px:整行控件要在弹层内,申请人信息不能被挤没
const fits = await owner.evaluate(() => {
  const box = document.querySelector(".w-share-pop").getBoundingClientRect();
  const row = document.querySelector(".w-share-pop .w-kb-req");
  const btns = [...row.querySelectorAll(".w-btn")].map((b) => b.getBoundingClientRect());
  return {
    inside: btns.every((b) => b.right <= box.right + 0.5 && b.left >= box.left - 0.5),
    whoW: row.querySelector(".who").getBoundingClientRect().width,
  };
});
if (!fits.inside || fits.whoW < 120) throw new Error("分享弹层的申请行溢出或申请人信息被挤没: " + JSON.stringify(fits));
await shot(owner, "04-owner-share-pending.png");
await reqRow.getByRole("button", { name: "同意", exact: true }).click();
await owner.locator(".w-share-pop .w-kb-req").waitFor({ state: "detached", timeout: 10000 });
await owner.locator(".w-share-pop .collab", { hasText: "李四" }).locator(".w-badge.editor").waitFor({ timeout: 10000 });
await navBadge.waitFor({ state: "detached", timeout: 10000 });
await owner.locator('[data-testid="share-pending"]').waitFor({ state: "detached", timeout: 10000 });
await rowBadge.waitFor({ state: "detached", timeout: 10000 });
await shot(owner, "05-owner-share-approved.png");
await owner.locator(".w-rev-head .w-noperm-close").click();

/* ───────────── 读者:不刷新即变为可编辑,并且能保存 ───────────── */
await reader.waitForFunction(() => document.querySelector(".w-article .ProseMirror")?.contentEditable === "true", null, { timeout: 15000 });
await reader.waitForFunction(() => !document.querySelector(".w-noperm-bar"), null, { timeout: 15000 });
// 申请人收到的提示要说清是自己被同意了(同一条事件也会发给其他管理者,他们看到的应是另一种说法)
const readerToast = reader.locator(".w-toast", { hasText: "你已获得编辑权限" });
await readerToast.waitFor({ timeout: 15000 });
if ((await readerToast.innerText()).includes("滕飞 已同意") === false) throw new Error("申请人的提示应说明是谁同意的: " + (await readerToast.innerText()));
await shot(reader, "06-reader-now-editable.png");
await reader.locator(".w-article .ProseMirror p").first().click();
await reader.keyboard.press("End");
await reader.keyboard.type("读者补充的一句话。");
let saved = false;
for (let i = 0; i < 40 && !saved; i++) {
  await reader.waitForTimeout(250);
  const d = await readerApi(`/api/docs/${docId}`);
  saved = typeof d.body?.contentMd === "string" && d.body.contentMd.includes("读者补充的一句话");
}
if (!saved) throw new Error("被同意后读者应能真正保存正文");

/* ───────────── 拒绝路径(第二篇) ───────────── */
const doc2 = await makeDoc("另一篇待评审的文档");
await openDoc(reader, doc2);
if (await editableOf(reader)) throw new Error("第二篇起初应是只读");
bar = await tryEdit(reader);
if (!bar.includes("申请编辑权限")) throw new Error("第二篇应可申请: " + bar);
await reader.getByRole("button", { name: "申请编辑权限", exact: true }).click();
await reader.waitForSelector(".w-noperm-bar :text('申请已提交')", { timeout: 10000 });

// 所有者还开着第一篇:总数角标回来,但第一篇的分享按钮上不应有角标(申请是第二篇的)
await navBadge.waitFor({ timeout: 15000 });
if ((await owner.locator('[data-testid="share-pending"]').count()) !== 0) throw new Error("第一篇没有申请,分享按钮上不该有角标");
await openDoc(owner, doc2);
await owner.locator('[data-testid="share-pending"]').waitFor({ timeout: 10000 });
await owner.locator('button[aria-label="分享"]').click();
await owner.waitForSelector(".w-share-pop");
const req2 = owner.locator(".w-share-pop .w-kb-req", { hasText: "李四" });
await req2.waitFor({ timeout: 10000 });
await req2.getByRole("button", { name: "拒绝", exact: true }).click();
await owner.locator(".w-share-pop .w-kb-req").waitFor({ state: "detached", timeout: 10000 });
await navBadge.waitFor({ state: "detached", timeout: 10000 });
await shot(owner, "07-owner-share-rejected.png");
// 申请人当场被告知"未通过"(而不是含糊的"已处理")
await reader.locator(".w-toast", { hasText: "编辑权限申请未通过" }).waitFor({ timeout: 15000 });
await closeToasts(reader);

// 读者:刷新后仍是只读,提示条回到「申请编辑权限」(可以重新申请),不是「已提交」
await openDoc(reader, doc2);
if (await editableOf(reader)) throw new Error("被拒后读者仍应是只读");
bar = await tryEdit(reader);
if (!bar.includes("申请编辑权限") || bar.includes("申请已提交")) throw new Error("被拒后应回到可申请: " + bar);
// 第一篇(已同意)不受影响
const first = await readerApi(`/api/docs/${docId}`);
if (first.body?.role !== "editor") throw new Error("第一篇的权限不应受影响: " + first.body?.role);

await browser.close();
if (errors.length) {
  console.log("CONSOLE ERRORS:\n" + errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("DOC ACCESS E2E OK; screenshots:", SHOTS);
}

async function closeToasts(page) {
  for (let i = 0; i < 6; i++) {
    const n = page.locator(".w-toast-close");
    if ((await n.count()) === 0) return;
    await n.first().click().catch(() => {});
    await page.waitForTimeout(60);
  }
}
