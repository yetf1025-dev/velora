import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const baseURL = process.env.VELORA_WEB_TEST_URL ?? "http://127.0.0.1:1422";
const here = dirname(fileURLToPath(import.meta.url));
const XMIND_FIXTURE = resolve(here, "../../../tests/fixtures/xmind/idmv5-s3-tiering.xmind");

const MIND_SOURCE = JSON.stringify(
  {
    v: 1,
    layout: "mindMap",
    root: {
      data: { text: "测试导图", uid: "r" },
      children: [
        { data: { text: "分支 A", uid: "a" }, children: [] },
        { data: { text: "分支 B", uid: "b" }, children: [] },
      ],
    },
  },
  null,
  2,
);

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function openDoc(t, { contentMd, lockState = [], kind, comments = [] }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const docs = [{ id: 12, title: "导图文档", folderId: null, version: 1, role: "owner", starred: false, updatedAt: "2026-10-29T00:00:00Z", kind }];
  const saved = [];
  const created = [];
  const wsSent = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    let response;
    if (path === "/api/me") response = { id: 1, displayName: "交互测试", feishuBound: false };
    else if (path === "/api/folders") response = { folders: [] };
    else if (path === "/api/docs" && req.method() === "POST") {
      created.push(req.postDataJSON());
      response = { id: 12, version: 1 };
    } else if (path === "/api/docs") response = { docs };
    else if (path === "/api/docs/shared") response = { docs: [] };
    else if (/\/comments$/.test(path)) {
      if (req.method() === "POST") {
        const b2 = req.postDataJSON();
        comments.push({
          id: comments.length + 1, userId: 1, displayName: "交互测试", body: b2.body,
          anchor: b2.anchor ?? null, parentId: null, mismatch: false, createdAt: new Date().toISOString(),
        });
        response = { comment: { id: comments.length } };
      } else response = { comments };
    }
    else if (/\/api\/docs\/\d+$/.test(path)) {
      response = { ...docs[0], canEdit: true, ownerName: "交互测试", linkShare: "none", contentMd };
    } else if (/\/content$/.test(path)) {
      if (req.method() === "PUT") saved.push(req.postDataJSON().contentMd);
      response = { version: 2 + saved.length };
    } else response = {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.routeWebSocket("**/api/ws?*", (ws) => {
    ws.onMessage((m) => {
      const msg = JSON.parse(String(m));
      wsSent.push(msg);
      if (msg.t === "lock") ws.send(JSON.stringify({ t: "lockOk", blockId: msg.blockId }));
    });
    setTimeout(() => ws.send(JSON.stringify({ t: "lockState", locks: lockState })), 300);
  });
  await page.goto(baseURL);
  await page.locator('.w-side-doc[title="导图文档"]').click();
  await page.locator(".tiptap").waitFor({ state: "attached" });
  return { page, saved, wsSent, created };
}

test("内嵌导图:缩略图渲染,编辑层增删主题后回写 markdown,关闭释放锁", async (t) => {
  const { page, saved, wsSent } = await openDoc(t, {
    contentMd: `# 导图\n\n前文\n\n\`\`\`mindmap\n${MIND_SOURCE}\n\`\`\`\n\n后文\n`,
  });
  const block = page.locator(".vl-mm");
  await block.waitFor();
  assert.equal(await block.locator(".vl-mm-title").innerText(), "测试导图");
  assert.equal(await block.locator(".vl-mm-count").innerText(), "3 个主题");
  await block.locator(".vl-mm-preview svg").first().waitFor({ timeout: 15000 });

  await block.locator(".vl-mm-head .vl-mm-btn").click();
  const overlay = page.locator(".vl-mm-overlay");
  await overlay.waitFor();
  await overlay.locator(".vl-mm-canvas svg").first().waitFor({ timeout: 15000 });
  // PM 必须失焦:编辑层里的按键不能落到文档
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".tiptap") != null), false);
  assert.ok(wsSent.some((m) => m.t === "lock"), "打开编辑层应取锁");

  // smm 初始历史有 100ms 节流,先等它落定
  await page.waitForTimeout(300);
  // 选中根节点 → 插入子主题
  await overlay.locator(".smm-node").first().click();
  await overlay.getByRole("button", { name: "子主题" }).click();
  await page.waitForFunction(() => document.activeElement?.closest(".smm-node-edit-wrap") != null);
  // 新节点进入文本编辑态,回车确认
  await page.keyboard.type("新加主题");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  assert.equal(await overlay.locator('button[title^="撤销"]').isDisabled(), false, "编辑后应可撤销");
  await overlay.getByRole("button", { name: "完成" }).click();
  await overlay.waitFor({ state: "detached" });
  assert.ok(wsSent.some((m) => m.t === "unlock"), "关闭编辑层应释放锁");

  await page.waitForFunction(() => document.querySelector(".vl-mm-count")?.textContent === "4 个主题");
  await page.waitForTimeout(2200);
  const md = saved.at(-1);
  assert.ok(md, "应保存文档");
  assert.match(md, /```mindmap\n/);
  assert.match(md, /新加主题/);
  assert.match(md, /前文[\s\S]*```mindmap[\s\S]*```\n\n后文/);
});

test("他人持锁时编辑层只读", async (t) => {
  const { page } = await openDoc(t, {
    contentMd: `\`\`\`mindmap\n${MIND_SOURCE}\n\`\`\`\n\n正文\n`,
    lockState: [],
  });
  const block = page.locator(".vl-mm");
  await block.waitFor();
  const blockId = await page.evaluate(() => {
    const ed = document.querySelector(".tiptap").editor;
    let id = null;
    ed.state.doc.forEach((n) => { if (n.type.name === "mindmap") id = n.attrs.blockId; });
    ed.commands.setCollabLockState([{ blockId: id, userId: 2, displayName: "张三", color: "#f00" }]);
    return id;
  });
  assert.ok(blockId);
  await block.locator(".vl-mm-lock").waitFor();
  assert.equal(await block.locator(".vl-mm-head .vl-mm-btn").innerText(), "查看");
  await block.locator(".vl-mm-head .vl-mm-btn").click();
  const overlay = page.locator(".vl-mm-overlay");
  await overlay.locator(".vl-mm-ro").waitFor();
  assert.match(await overlay.locator(".vl-mm-ro").innerText(), /张三 正在编辑/);
  assert.equal(await overlay.getByRole("button", { name: "子主题" }).count(), 0);
  await page.keyboard.press("Escape");
  await overlay.waitFor({ state: "detached" });
});

test("块菜单导入 XMind 插入导图块", async (t) => {
  const { page, saved } = await openDoc(t, { contentMd: "# 导入\n\n正文\n" });
  await page.locator(".tiptap p").first().hover();
  const chooser = page.waitForEvent("filechooser");
  await page.locator('[title="在下方插入"]').click();
  await page.getByText("导入 XMind…").click();
  await (await chooser).setFiles(XMIND_FIXTURE);
  const block = page.locator(".vl-mm");
  await block.waitFor({ timeout: 10000 });
  assert.equal(await block.locator(".vl-mm-count").innerText(), "428 个主题");
  await page.waitForTimeout(2200);
  assert.match(saved.at(-1) ?? "", /```mindmap\n\{\n  "v": 1,\n  "layout": "mindMap"/);
  assert.ok(readFileSync(XMIND_FIXTURE).length > 0);
});

const STANDALONE_MD = `\`\`\`mindmap\n${MIND_SOURCE}\n\`\`\`\n`;

test("独立导图文档:整页画布,编辑写回且仍是单围栏,改动才取锁", async (t) => {
  const { page, saved, wsSent } = await openDoc(t, { contentMd: STANDALONE_MD, kind: "mindmap" });
  const pageEl = page.locator(".w-doc-root.is-mindpage .vl-mm-page");
  await pageEl.locator(".vl-mm-canvas svg").first().waitFor({ timeout: 15000 });
  assert.equal(await page.locator(".tiptap").isVisible(), false, "编辑器隐藏");
  assert.equal(await page.locator(".vl-mm-head").isVisible(), false, "不显示块缩略图");
  assert.equal(await pageEl.getByRole("button", { name: "完成" }).count(), 0);
  if (process.env.MM_SHOT) await page.screenshot({ path: process.env.MM_SHOT });
  const box = await pageEl.boundingBox();
  assert.ok(box && box.height > 600, `画布应铺满(实际 ${box?.height})`);
  await page.waitForTimeout(600);
  assert.equal(wsSent.some((m) => m.t === "lock"), false, "仅打开不取锁");

  await pageEl.locator(".smm-node").first().click();
  await pageEl.getByRole("button", { name: "子主题" }).click();
  await page.waitForFunction(() => document.activeElement?.closest(".smm-node-edit-wrap") != null);
  await page.keyboard.type("整页新增");
  await page.keyboard.press("Enter");
  // 节点仍在:Backspace/Delete 不能落到 PM 删整块
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".tiptap") != null), false);
  await page.waitForTimeout(2600);
  assert.ok(wsSent.some((m) => m.t === "lock"), "改动后取锁");
  const md = saved.at(-1);
  assert.ok(md, "应保存文档");
  assert.match(md, /整页新增/);
  assert.match(md, /^`{3,}mindmap\n[\s\S]*\n`{3,}\n*$/, "保存后仍是独立导图(单围栏)");
});

test("独立导图文档:他人持锁只读", async (t) => {
  const { page } = await openDoc(t, { contentMd: STANDALONE_MD, kind: "mindmap" });
  const pageEl = page.locator(".vl-mm-page");
  await pageEl.waitFor();
  await page.evaluate(() => {
    const ed = document.querySelector(".tiptap").editor;
    const id = ed.state.doc.firstChild.attrs.blockId;
    ed.commands.setCollabLockState([{ blockId: id, userId: 2, displayName: "李四", color: "#f00" }]);
  });
  await pageEl.locator(".vl-mm-ro").waitFor();
  assert.match(await pageEl.locator(".vl-mm-ro").innerText(), /李四 正在编辑/);
  assert.equal(await pageEl.getByRole("button", { name: "子主题" }).count(), 0);
});

test("导图节点评论:选节点评论 → 角标;锚点为 mind-node", async (t) => {
  const comments = [];
  const { page, saved } = await openDoc(t, {
    contentMd: "```mindmap\n" + MIND_SOURCE + "\n```\n",
    kind: "mindmap",
    comments,
  });
  const canvas = page.locator(".vl-mm-page .vl-mm-canvas");
  await canvas.locator("svg").first().waitFor({ timeout: 15000 });

  // 选中「分支 A」(第二个节点:根节点第一个)→ 工具栏评论
  await canvas.locator(".smm-node").nth(1).click();
  await page.locator(".vl-mm-toolbar").getByRole("button", { name: "评论" }).click();
  const composer = page.locator(".w-comment-composer");
  await composer.waitFor();
  await composer.locator("input").fill("这个分支要展开");
  await composer.getByRole("button", { name: "提交" }).click();
  await page.waitForTimeout(300);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].anchor.kind, "mind-node");
  assert.equal(comments[0].anchor.uid, "a");
  assert.ok(comments[0].anchor.quote.includes("分支 A"));
  // 角标出现且计数 1
  await page.locator(".vl-mm-page .vl-mm-cmt-badge").first().waitFor({ timeout: 5000 });
  assert.equal(await page.locator(".vl-mm-page .vl-mm-cmt-badge").first().innerText(), "1");
  // 保存的 markdown 仍保留 uid(commitUids 不丢 uid)
  await page.waitForTimeout(2200);
  const md = saved.at(-1);
  if (md) assert.match(md, /"uid": ?"a"/);
});

test("导图节点评论:新节点无 uid → commitUids 落盘后锚点可校验", async (t) => {
  const comments = [];
  const NO_UID = JSON.stringify({
    v: 1, layout: "mindMap",
    root: { data: { text: "无uid根" }, children: [{ data: { text: "无uid子" }, children: [] }] },
  });
  const { page, saved } = await openDoc(t, {
    contentMd: "```mindmap\n" + NO_UID + "\n```\n",
    kind: "mindmap",
    comments,
  });
  const canvas = page.locator(".vl-mm-page .vl-mm-canvas");
  await canvas.locator("svg").first().waitFor({ timeout: 15000 });
  await canvas.locator(".smm-node").nth(1).click();
  await page.locator(".vl-mm-toolbar").getByRole("button", { name: "评论" }).click();
  const composer = page.locator(".w-comment-composer");
  await composer.waitFor();
  await composer.locator("input").fill("评新节点");
  await composer.getByRole("button", { name: "提交" }).click();
  await page.waitForTimeout(2500);
  assert.equal(comments.length, 1);
  const uid = comments[0].anchor.uid;
  assert.ok(uid, "应拿到 uid");
  // 保存的 markdown 里含同一 uid(uid 已落盘,服务端可校验)
  const md = saved.at(-1);
  assert.ok(md, "应已保存");
  assert.ok(md.includes(`"uid": "${uid}"`), `保存内容应含 uid ${uid}`);
});

test("侧栏:＋ 导图新建独立导图;导入 .xmind 成为独立导图", async (t) => {
  const { page, created } = await openDoc(t, { contentMd: "# 普通\n\n正文\n" });
  page.on("dialog", (d) => void d.accept("季度规划"));
  await page.getByRole("button", { name: "＋ 导图" }).click();
  await page.waitForTimeout(300);
  assert.equal(created.length, 1);
  assert.equal(created[0].title, "季度规划");
  assert.match(created[0].contentMd, /^```mindmap\n\{[\s\S]*"text": "季度规划"[\s\S]*\n```\n$/);

  await page.locator('.w-side-actions input[type="file"]').setInputFiles(XMIND_FIXTURE);
  await page.waitForTimeout(1500);
  assert.equal(created.length, 2);
  assert.equal(created[1].title, "idmv5-s3-tiering");
  assert.match(created[1].contentMd, /^`{3,}mindmap\n\{\n  "v": 1,/);
  assert.match(created[1].contentMd, /\n`{3,}\n$/);
});
