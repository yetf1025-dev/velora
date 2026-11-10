/** 左缘拖选失败根因:是否触发了 dragstart */
import { chromium } from "playwright";
const BASE = "http://localhost:1423";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1680, height: 950 } });
await ctx.addCookies([{ name: "velora_session", value: process.argv[2], url: BASE }]);
const page = await ctx.newPage();
await page.goto(`${BASE}/#/doc/11176/read`);
await page.waitForSelector(".velora-editor", { timeout: 30000 });
await page.waitForTimeout(3000);
await page.evaluate(() => {
  (window).__events = [];
  for (const t of ["dragstart", "selectstart"]) {
    document.addEventListener(t, (e) => {
      (window).__events.push(t + (e.defaultPrevented ? ":prevented" : "") + "@" + ((e.target).className?.toString?.() || e.target.tagName).slice(0, 20));
    }, { capture: true });
  }
});
const target = page.locator("text=（同版本覆盖原地、未覆盖追加）").nth(1);
await target.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const box = await target.boundingBox();
for (const [name, x] of [["左缘x+3", box.x + 3], ["行中x+30", box.x + 30]]) {
  await page.evaluate(() => { (window).__events = []; });
  await page.mouse.click(10, 700);
  await page.waitForTimeout(250);
  await page.mouse.move(x, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(x + 200, box.y + 8, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => ({
    events: (window).__events,
    selLen: String(window.getSelection?.() ?? "").length,
  }));
  console.log(name, JSON.stringify(r));
}
await browser.close();
