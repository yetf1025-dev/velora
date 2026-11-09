// 验证:编辑态 Esc 结束编辑并保留内容;再按 Esc 关面板/编辑层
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

test("Esc 结束节点编辑并保留输入;再按 Esc 关闭编辑层", async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));

  // 内嵌导图(有编辑层 onClose),验证两层 Esc 分层
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response;
    if (path === "/api/me") response = { id: 1, displayName: "t", feishuBound: false };
    else if (path === "/api/folders") response = { folders: [] };
    else if (path === "/api/docs") response = { docs: [{ id: 12, title: "D", folderId: null, version: 1, role: "owner", starred: false, updatedAt: "2026-11-09T00:00:00Z" }] };
    else if (path === "/api/docs/shared") response = { docs: [] };
    else if (/\/api\/docs\/\d+$/.test(path)) response = { id: 12, version: 1, canEdit: true, ownerName: "t", linkShare: "none", contentMd: `# t\n\n\`\`\`mindmap\n${JSON.stringify({ v: 1, layout: "logicalStructure", root: { data: { text: "根", uid: "r" }, children: [{ data: { text: "分支A", uid: "a" }, children: [] }, { data: { text: "分支B", uid: "b" }, children: [] }] } }, null, 2)}\n\`\`\`\n\n正文\n`, title: "D", folderId: null, role: "owner", starred: false, updatedAt: "2026-11-09T00:00:00Z" };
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
  const block = page.locator(".vl-mm");
  await block.locator(".vl-mm-preview svg").first().waitFor({ timeout: 15000 });
  await block.locator(".vl-mm-head .vl-mm-btn").click();
  const overlay = page.locator(".vl-mm-overlay");
  await overlay.locator(".vl-mm-canvas svg").first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  // 双击节点进入编辑,输入文字
  const node = overlay.locator(".smm-node").nth(1);
  await node.dblclick();
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".smm-node-edit-wrap") != null), true, "双击应进入编辑");
  await page.keyboard.type("改名");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".smm-node-edit-wrap") != null), false, "Esc 应退出编辑");
  // 内容保留(hideEditTextBox 会 SET_NODE_TEXT;SVG 节点用 textContent,innerText 不可用)
  const texts = await overlay.locator(".smm-node").allTextContents();
  assert.ok(texts.some((x) => String(x ?? "").includes("改名")), "Esc 后输入的内容应保留");
  // 编辑层还在
  assert.equal(await overlay.count(), 1, "第一次 Esc 不应关闭编辑层");
  // 再按 Esc → 关闭编辑层
  await page.keyboard.press("Escape");
  await overlay.waitFor({ state: "detached", timeout: 3000 });
});
