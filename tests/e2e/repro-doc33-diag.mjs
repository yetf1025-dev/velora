/** 诊断:3.7.2 列表项拖选失败——mousedown 落点元素与选区变化 */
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
console.log("目标:", JSON.stringify(box));

const startX = box.x + 3, midY = box.y + box.height / 2;

// mousedown 前的落点元素
const hit = await page.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y);
  const chain = [];
  let cur = el;
  while (cur && chain.length < 6) { chain.push(cur.className?.toString?.().slice(0, 40) || cur.tagName); cur = cur.parentElement; }
  return { tag: el?.tagName, cls: el?.className?.toString?.().slice(0, 60), chain };
}, { x: startX, y: midY });
console.log("落点元素:", JSON.stringify(hit));

// block handle 位置
const handles = await page.evaluate(() => {
  return [...document.querySelectorAll("[data-drag-handle], .vl-block-handle, .w-blockhandle, [class*='block-handle']")].slice(0, 3).map((h) => {
    const r = h.getBoundingClientRect();
    return { cls: h.className?.toString?.().slice(0, 50), x: r.x, y: r.y, w: r.width, h: r.height };
  });
});
console.log("block handle 元素:", JSON.stringify(handles));

// 拖选,分步观察
await page.mouse.move(startX, midY);
await page.mouse.down();
await page.waitForTimeout(150);
const duringDown = await page.evaluate(() => String(window.getSelection?.() ?? "").length);
await page.mouse.move(box.x + box.width - 5, midY, { steps: 15 });
await page.waitForTimeout(150);
const duringMove = await page.evaluate(() => String(window.getSelection?.() ?? "").length);
await page.mouse.up();
await page.waitForTimeout(400);
const after = await page.evaluate(() => ({
  selLen: String(window.getSelection?.() ?? "").length,
  selText: String(window.getSelection?.() ?? "").slice(0, 30),
  bubble: !!document.querySelector(".w-bubble"),
  activeEl: document.activeElement?.className?.toString?.().slice(0, 40),
}));
console.log("按下时选长:", duringDown, " 移动后:", duringMove, " 松手后:", JSON.stringify(after));

// 追加诊断:列表项 P 的 userSelect + mousedown 是否被 preventDefault
const page2 = await ctx.newPage();
await page2.goto(`${BASE}/#/doc/11176/read`);
await page2.waitForSelector(".velora-editor", { timeout: 30000 });
await page2.waitForTimeout(3000);
const t2 = page2.locator("text=（同版本覆盖原地、未覆盖追加）").nth(1);
await t2.scrollIntoViewIfNeeded();
await page2.waitForTimeout(400);
const b2 = await t2.boundingBox();
const info = await page2.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y);
  const cs = getComputedStyle(el);
  // 逐层查 userSelect
  const layers = [];
  let cur = el;
  while (cur && layers.length < 8) {
    layers.push({ cls: (cur.className?.toString?.() || cur.tagName).slice(0, 30), us: getComputedStyle(cur).userSelect });
    cur = cur.parentElement;
  }
  // 手动派发 mousedown 看 defaultPrevented
  const md = new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 1 });
  el.dispatchEvent(md);
  return { userSelect: cs.userSelect, webkitUS: cs.webkitUserSelect, layers, mdPrevented: md.defaultPrevented };
}, { x: b2.x + 3, y: b2.y + b2.height / 2 });
console.log("userSelect 信息:", JSON.stringify(info, null, 1));
await browser.close();
