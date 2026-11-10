/** y 坐标变体:第一行/最后一行/文字真实行高 */
import { chromium } from "playwright";
const BASE = "http://localhost:1423";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1680, height: 950 } });
await ctx.addCookies([{ name: "velora_session", value: process.argv[2], url: BASE }]);
const page = await ctx.newPage();
await page.goto(`${BASE}/#/doc/11176/read`);
await page.waitForSelector(".velora-editor", { timeout: 30000 });
await page.waitForTimeout(3000);
const target = page.locator("text=（同版本覆盖原地、未覆盖追加）").nth(1);
await target.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const box = await target.boundingBox();
const selState = () => page.evaluate(() => ({ len: String(window.getSelection?.() ?? "").length, bubble: !!document.querySelector(".w-bubble") }));

for (const [name, y] of [["第一行+8", box.y + 8], ["bbox中心", box.y + box.height / 2], ["末行-8", box.y + box.height - 8]]) {
  await page.mouse.click(10, 700);
  await page.waitForTimeout(250);
  await page.mouse.move(box.x + 30, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  console.log(name, JSON.stringify(await selState()));
}
await browser.close();
