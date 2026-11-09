// 一次性验证:打开即全折叠 / 工具栏折叠展开按钮 / 节点工具箱 / 快捷键
// 输入:真实 428 节点 xmind 经 importXmind 转成的独立导图 md(生成:npx vite-node scripts/gen-mindmap-md.mjs)
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const baseURL = process.env.VELORA_WEB_TEST_URL ?? "http://localhost:1422";
const here = dirname(fileURLToPath(import.meta.url));
const DOC_MD = resolve(here, "../../../tmp-mindmap-doc.md");
const md = existsSync(DOC_MD)
  ? readFileSync(DOC_MD, "utf8")
  : null;

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

test("xmind 导入的导图:打开即全折叠 + 一键展开折叠 + 节点工具箱 + 快捷键", { skip: !md }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, [], "不应有页面错误"));

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    let response;
    if (path === "/api/me") response = { id: 1, displayName: "t", feishuBound: false };
    else if (path === "/api/folders") response = { folders: [] };
    else if (path === "/api/docs") response = { docs: [{ id: 12, title: "深度导图", folderId: null, version: 1, role: "owner", starred: false, updatedAt: "2026-11-07T00:00:00Z", kind: "mindmap" }] };
    else if (path === "/api/docs/shared") response = { docs: [] };
    else if (/\/api\/docs\/\d+$/.test(path)) response = { id: 12, version: 1, canEdit: true, ownerName: "t", linkShare: "none", contentMd: md, kind: "mindmap", title: "深度导图", folderId: null, role: "owner", starred: false, updatedAt: "2026-11-07T00:00:00Z" };
    else if (/\/comments$/.test(path)) response = { comments: [] };
    else response = {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.routeWebSocket("**/api/ws?*", (ws) => {
    ws.onMessage((m) => {
      const msg = JSON.parse(String(m));
      if (msg.t === "lock") ws.send(JSON.stringify({ t: "lockOk", blockId: msg.blockId }));
    });
    setTimeout(() => ws.send(JSON.stringify({ t: "lockState", locks: [] })), 200);
  });
  await page.goto(baseURL);
  await page.locator('.w-side-doc[title="深度导图"]').click();
  const canvas = page.locator(".vl-mm-page .vl-mm-canvas");
  await canvas.locator("svg").first().waitFor({ timeout: 20000 });

  // 1) 打开即全折叠:可见节点应只有 根 + 一级分支(428 节点的图不能全渲染出来)
  const visible = await canvas.locator(".smm-node").count();
  assert.ok(visible <= 10, `折叠态可见节点应很少,实际 ${visible}`);
  if (process.env.MM_SHOT) await page.screenshot({ path: process.env.MM_SHOT });

  // 2) 工具栏一键展开
  await page.locator('.vl-mm-toolbar button[title^="全部展开"]').click();
  await page.waitForTimeout(1500);
  const expanded = await canvas.locator(".smm-node").count();
  assert.ok(expanded > 300, `展开后应渲染绝大多数节点(428 图),实际 ${expanded}`);

  // 3) 一键折叠回去
  await page.locator('.vl-mm-toolbar button[title^="全部折叠"]').click();
  await page.waitForTimeout(1500);
  const collapsed = await canvas.locator(".smm-node").count();
  assert.ok(collapsed <= 10, `折叠后可见节点应回到少量,实际 ${collapsed}`);

  // 4) 节点工具箱:悬停一级分支 → 出现工具箱;点展开按钮展开该分支
  const branch = canvas.locator(".smm-node").nth(1);
  await branch.hover();
  const toolbox = page.locator(".vl-mm-toolbox");
  await toolbox.waitFor({ timeout: 3000 });
  assert.ok(await toolbox.isVisible(), "悬停节点应出现工具箱");
  const expandBtn = toolbox.locator('button[title*="展开"]');
  if (await expandBtn.count()) {
    await expandBtn.click();
    await page.waitForTimeout(800);
    const afterExpand = await canvas.locator(".smm-node").count();
    assert.ok(afterExpand > collapsed, `工具箱展开单个分支后节点应变多:${collapsed} → ${afterExpand}`);
  }

  // 5) 快捷键 ⌘M 全部折叠(鼠标先移入画布,enableShortcutOnlyWhenMouseInSvg)
  await canvas.hover({ position: { x: 300, y: 300 } });
  await page.keyboard.press("Meta+m");
  await page.waitForTimeout(1000);
  assert.ok(await canvas.locator(".smm-node").count() <= 10, "⌘M 应全部折叠");

  // 6) 单节点折叠快捷键 / :全折叠态下选中分支按 / → 切换为展开,该分支子节点出现
  const node2 = canvas.locator(".smm-node").nth(1);
  await node2.click();
  await page.waitForTimeout(300);
  await page.keyboard.press("/");
  await page.waitForTimeout(600);
  const afterSlash = await canvas.locator(".smm-node").count();
  assert.ok(afterSlash > 5, `/ 在全折叠态应展开选中分支,节点数 ${afterSlash}`);
  // 再按一次 → 折叠回去
  await page.keyboard.press("/");
  await page.waitForTimeout(600);
  assert.ok(await canvas.locator(".smm-node").count() <= 5, "再按 / 应折叠回去");
});
