// 验证:帮助面板可开合,快捷键标注按平台显示;按钮名带快捷键括号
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

test("帮助面板 + 按钮快捷键标注(mac 显示 ⌘)", async (t) => {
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

  // 按钮名带快捷键括号(mac chromium)
  const fold = await page.locator('.vl-mm-toolbar button:has-text("折叠 (⌘M)")').count();
  assert.equal(fold, 1, "折叠按钮应标注 (⌘M)");

  // 帮助面板
  await page.locator('.vl-mm-toolbar button[title^="快捷键"]').click();
  const help = page.locator(".vl-mm-panel.is-help");
  await help.waitFor();
  const rows = await help.locator("tr").count();
  assert.ok(rows >= 14, `说明应有 14+ 行,实际 ${rows}`);
  const txt = await help.innerText();
  assert.ok(txt.includes("⌘M"), "mac 应显示 ⌘M");
  assert.ok(txt.includes("直接打字"), "应含打字即编辑提示");
  // 再点关闭
  await page.locator('.vl-mm-toolbar button[title^="快捷键"]').click();
  await help.waitFor({ state: "detached" });
});
