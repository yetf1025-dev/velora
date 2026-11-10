/**
 * 复现 doc33:打开灌好数据的文档,测量评论栏布局,
 * 在 3.7.2 选中「（同版本覆盖原地、未覆盖追加）」发评论,观察右侧是否出现。
 */
import { chromium } from "playwright";

const BASE = "http://localhost:1423";
const DOC = 11176;
const COOKIE = process.argv[2];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1680, height: 950 } });
await ctx.addCookies([{ name: "velora_session", value: COOKIE, url: BASE }]);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGEERR:", e.message.slice(0, 200)));
page.on("console", (m) => {
  if (m.type() === "error") console.log("CONSOLE_ERR:", m.text().slice(0, 200));
});

await page.goto(`${BASE}/#/doc/${DOC}/read`);
await page.waitForSelector(".velora-editor", { timeout: 30000 });
await page.waitForTimeout(3000); // 大文档渲染 + 评论加载

// —— 布局测量 ——
const layout = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const main = q(".w-doc-scroll");
  const aside = q(".w-comments-side");
  const anchored = q(".w-cmt-anchored");
  const list = q(".w-comments-list");
  const cards = [...document.querySelectorAll(".w-cmt-anchored > .w-cmt-card")];
  const unanchored = [...document.querySelectorAll(".w-comments-list > .w-cmt-card")];
  return {
    mainScrollH: main?.scrollHeight,
    asideH: aside?.offsetHeight,
    anchoredH: anchored?.style.height,
    anchoredRendered: cards.length,
    unanchoredRendered: unanchored.length,
    unanchoredFirstTop: unanchored[0] ? unanchored[0].getBoundingClientRect().top : null,
    commentsHeader: q(".w-comments-head h3")?.textContent,
    listBottom: list ? list.getBoundingClientRect().bottom : null,
  };
});
console.log("布局:", JSON.stringify(layout, null, 1));

// —— 找到 3.7.2 的目标文字,滚过去,选中 ——
const target = page.locator("text=（同版本覆盖原地、未覆盖追加）").nth(1);
await target.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const box = await target.boundingBox();
console.log("目标文字位置:", JSON.stringify(box));

// 真实鼠标拖选整段文字
await page.mouse.move(box.x + 30, box.y + 8);
await page.mouse.down();
await page.mouse.move(box.x + box.width - 3, box.y + 8, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(600);

// 选中后应出现浮条(只读态)或 BubbleMenu(可编辑态)
const pop = await page.evaluate(() => {
  const sel = document.querySelector(".w-sel-pop");
  const bubble = document.querySelector(".w-bubble");
  return { selPop: !!sel, bubble: !!bubble, selText: String(window.getSelection?.() ?? "").slice(0, 40) };
});
console.log("选中态:", JSON.stringify(pop));

// 点浮条里的「评论」按钮
if (pop.selPop) {
  await page.locator(".w-sel-pop button", { hasText: "评论" }).first().click({ timeout: 3000 });
  await page.waitForTimeout(400);
} else if (pop.bubble) {
  await page.locator(".w-bb-comment").first().click({ timeout: 3000 });
  await page.waitForTimeout(400);
}
const composer = page.locator(".w-comment-composer");
console.log("输入卡可见:", await composer.isVisible().catch(() => false));
await composer.locator("input").fill("复现评论-3.7.2-测试");
await page.screenshot({ path: "/tmp/repro33-before-send.png" });

// 提交前记录卡片数
const before = await page.evaluate(() => ({
  header: document.querySelector(".w-comments-head h3")?.textContent,
  cards: document.querySelectorAll(".w-cmt-anchored > .w-cmt-card").length,
}));

await composer.locator("button", { hasText: "提交" }).click();
await page.waitForTimeout(2500);

const after = await page.evaluate(() => {
  const cards = [...document.querySelectorAll(".w-cmt-anchored > .w-cmt-card")];
  const mine = cards.filter((c) => c.textContent?.includes("复现评论-3.7.2-测试"));
  const err = document.querySelector(".w-comment-err")?.textContent ?? null;
  return {
    header: document.querySelector(".w-comments-head h3")?.textContent,
    cards: cards.length,
    mineVisible: mine.length,
    mineRect: mine[0] ? { top: mine[0].getBoundingClientRect().top, left: mine[0].getBoundingClientRect().left } : null,
    err,
  };
});
console.log("提交前:", JSON.stringify(before));
console.log("提交后:", JSON.stringify(after, null, 1));
const vp = await page.evaluate(() => {
  const main = document.querySelector(".w-doc-scroll");
  const anchored = document.querySelector(".w-cmt-anchored");
  const mine = [...document.querySelectorAll(".w-cmt-card")].find((c) => c.textContent?.includes("复现评论-3.7.2-测试"));
  return {
    scrollTop: main.scrollTop,
    viewportH: innerHeight,
    anchoredH: anchored?.style.height,
    anchoredActualH: anchored?.getBoundingClientRect().height,
    mineTop: mine ? mine.getBoundingClientRect().top : null,
    mineOffsetTop: mine ? mine.offsetTop : null,
  };
});
console.log("视口与卡片位置:", JSON.stringify(vp));
await page.screenshot({ path: "/tmp/repro33-after-send.png" });

await browser.close();
