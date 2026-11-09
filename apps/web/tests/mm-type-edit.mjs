// 验证:选中节点直接打字进入编辑;F2/空格;只读不打字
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

async function open(t) {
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
  return page;
}

test("选中节点直接打字进入编辑", async (t) => {
  const page = await open(t);
  const canvas = page.locator(".vl-mm-page .vl-mm-canvas");
  await page.waitForTimeout(600);
  const branch = canvas.locator(".smm-node").nth(1);
  await branch.click();
  await page.waitForTimeout(300);
  // 焦点探测:点完节点后 activeElement
  const focus = await page.evaluate(() => document.activeElement?.tagName + "." + (document.activeElement?.className?.toString?.().slice(0, 40) ?? ""));
  console.log("焦点:", focus);
  // 直接打字(中文输入法的字母起点=字母键)
  await page.keyboard.press("a");
  await page.waitForTimeout(500);
  const editing = await page.evaluate(() => document.activeElement?.closest(".smm-node-edit-wrap") != null);
  console.log("打字后进入编辑:", editing);
  assert.ok(editing, "选中后直接打字应进入编辑");
  await page.keyboard.press("Escape");
});

test("F2 与空格进入编辑", async (t) => {
  const page = await open(t);
  const canvas = page.locator(".vl-mm-page .vl-mm-canvas");
  await page.waitForTimeout(600);
  await canvas.locator(".smm-node").nth(1).click();
  await page.waitForTimeout(300);
  await canvas.hover({ position: { x: 500, y: 400 } });
  await page.keyboard.press("F2");
  await page.waitForTimeout(500);
  let editing = await page.evaluate(() => document.activeElement?.closest(".smm-node-edit-wrap") != null);
  assert.ok(editing, "F2 应进入编辑");
  await page.keyboard.press("Enter"); // 结束编辑(Enter 在编辑态=确认)
  await page.waitForTimeout(400);
  await page.keyboard.press(" "); // 空格(无修饰键)
  await page.waitForTimeout(500);
  editing = await page.evaluate(() => document.activeElement?.closest(".smm-node-edit-wrap") != null);
  assert.ok(editing, "空格应进入编辑");
  await page.keyboard.press("Enter");
});
