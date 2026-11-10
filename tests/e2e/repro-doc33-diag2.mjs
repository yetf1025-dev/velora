/** 变体诊断:双击/靠右拖选/shift 键选/PM selection 状态 */
import { chromium } from "playwright";

const BASE = "http://localhost:1423";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1680, height: 950 } });
await ctx.addCookies([{ name: "velora_session", value: process.argv[2], url: BASE }]);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGEERR:", e.message.slice(0, 150)));
await page.goto(`${BASE}/#/doc/11176/read`);
await page.waitForSelector(".velora-editor", { timeout: 30000 });
await page.waitForTimeout(3000);

const target = page.locator("text=（同版本覆盖原地、未覆盖追加）").nth(1);
await target.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const box = await target.boundingBox();
const midY = box.y + box.height / 2;
const selState = () =>
  page.evaluate(() => ({
    domSel: String(window.getSelection?.() ?? "").slice(0, 30),
    domLen: String(window.getSelection?.() ?? "").length,
    bubble: !!document.querySelector(".w-bubble"),
    focus: !!document.querySelector(".velora-editor .ProseMirror-focused, .ProseMirror-focused"),
  }));

// 变体 1:双击选词
await page.mouse.dblclick(box.x + box.width * 0.55, midY);
await page.waitForTimeout(500);
console.log("双击:", JSON.stringify(await selState()));

await page.keyboard.press("Escape");
await page.mouse.click(10, 700);
await page.waitForTimeout(300);

// 变体 2:从行中靠右的位置往左拖(反向)
const x2 = box.x + box.width * 0.7;
await page.mouse.move(x2, midY);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.3, midY, { steps: 10 });
await page.mouse.up();
await page.waitForTimeout(500);
console.log("靠右反向拖:", JSON.stringify(await selState()));

await page.mouse.click(10, 700);
await page.waitForTimeout(300);

// 变体 3:焦点后 shift+→
await page.mouse.click(box.x + box.width * 0.5, midY);
await page.waitForTimeout(300);
for (let i = 0; i < 8; i++) await page.keyboard.press("Shift+ArrowRight");
await page.waitForTimeout(400);
console.log("shift+→:", JSON.stringify(await selState()));

await browser.close();
