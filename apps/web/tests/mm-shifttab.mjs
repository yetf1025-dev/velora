// 验证 Shift+Tab = 展开/折叠选中节点(不再插入父节点)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const baseURL = process.env.VELORA_WEB_TEST_URL ?? "http://localhost:1422";
const here = dirname(fileURLToPath(import.meta.url));
const md = readFileSync(resolve(here, "../../../tmp-mindmap-doc.md"), "utf8");

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

test("Shift+Tab 切换折叠,不插入父节点", async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));

  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response;
    if (path === "/api/me") response = { id: 1, displayName: "t", feishuBound: false };
    else if (path === "/api/folders") response = { folders: [] };
    else if (path === "/api/docs") response = { docs: [{ id: 12, title: "D", folderId: null, version: 1, role: "owner", starred: false, updatedAt: "2026-11-09T00:00:00Z", kind: "mindmap" }] };
    else if (path === "/api/docs/shared") response = { docs: [] };
    else if (/\/api\/docs\/\d+$/.test(path)) response = { id: 12, version: 1, canEdit: true, ownerName: "t", linkShare: "none", contentMd: md, kind: "mindmap", title: "D", folderId: null, role: "owner", starred: false, updatedAt: "2026-11-09T00:00:00Z" };
    else if (/\/comments$/.test(path)) response = { comments: [] };
    else response = {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.routeWebSocket("**/api/ws?*", (ws) => {
    ws.onMessage((m) => { const msg = JSON.parse(String(m)); if (msg.t === "lock") ws.send(JSON.stringify({ t: "lockOk", blockId: msg.blockId })); });
    setTimeout(() => ws.send(JSON.stringify({ t: "lockState", locks: [] })), 200);
  });
  await page.goto(baseURL);
  await page.locator('.w-side-doc[title="D"]').click();
  const canvas = page.locator(".vl-mm-page .vl-mm-canvas");
  await canvas.locator("svg").first().waitFor({ timeout: 20000 });

  const count = () => canvas.locator(".smm-node").count();
  const base = await count();
  assert.ok(base <= 10, `初始全折叠,实际 ${base}`);

  // 选中一个一级分支,Shift+Tab → 该分支展开(节点变多),总节点数不应 +1 那种插入行为
  const branch = canvas.locator(".smm-node").nth(1);
  await branch.click();
  await page.waitForTimeout(300);
  await canvas.hover({ position: { x: 500, y: 400 } }); // 鼠标保持在画布内
  await page.keyboard.press("Shift+Tab");
  await page.waitForTimeout(800);
  const expanded = await count();
  assert.ok(expanded > base, `Shift+Tab 应展开选中分支:${base} → ${expanded}`);
  // 不应出现新插入的「分支主题/子主题」文本节点
  const texts = await canvas.locator(".smm-node").allInnerTexts();
  assert.ok(!texts.some((x) => /^(分支主题|子主题)/.test(String(x ?? "").trim())), "Shift+Tab 不应插入新节点");

  // 再按一次 → 折叠回去
  await page.keyboard.press("Shift+Tab");
  await page.waitForTimeout(800);
  const collapsed = await count();
  assert.ok(collapsed <= base, `再按 Shift+Tab 应回到折叠态:${collapsed}`);
});
