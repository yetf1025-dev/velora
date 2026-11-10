/**
 * 验证飞书式评论面板改造(doc33 生产数据):
 * ① 面板 sticky 固定视口高、列表独立滚动 ② 54 条评论全部可见(按文档位置排序)
 * ③ 3.7.2 选中发评论 → 面板滚到新卡并 flash ④ 点正文高亮 → 定位对应卡
 */
import { chromium } from "playwright";

const BASE = "http://localhost:1423";
const DOC = 11176;
const COOKIE = process.argv[2];
const PASS = [];
const FAIL = [];
const check = (name, ok, detail = "") => {
  (ok ? PASS : FAIL).push(name);
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? " —— " + detail : ""}`);
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1680, height: 950 } });
await ctx.addCookies([{ name: "velora_session", value: COOKIE, url: BASE }]);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGEERR:", e.message.slice(0, 200)));
await page.goto(`${BASE}/#/doc/${DOC}/read`);
await page.waitForSelector(".velora-editor", { timeout: 30000 });
await page.waitForTimeout(3000);

// —— ① 面板布局 ——
const layout = await page.evaluate(() => {
  const aside = document.querySelector(".w-comments-side");
  const list = document.querySelector(".w-comments-list");
  const cards = [...document.querySelectorAll(".w-comments-list > .w-cmt-card")];
  const rect = aside?.getBoundingClientRect();
  return {
    sticky: aside ? getComputedStyle(aside).position : null,
    asideH: rect?.height,
    viewportH: innerHeight,
    listScrollable: list ? list.scrollHeight > list.clientHeight : false,
    cardCount: cards.length,
    header: document.querySelector(".w-comments-head h3")?.textContent,
    absoluteCards: cards.filter((c) => getComputedStyle(c).position === "absolute").length,
  };
});
check("面板 sticky 定位", layout.sticky === "sticky", `position=${layout.sticky}`);
check("面板高度≈视口高(不再与正文同高 10 万 px)", Math.abs((layout.asideH ?? 0) - 841) < 40, `asideH=${layout.asideH}`);
check("列表独立滚动", layout.listScrollable, "");
check("无绝对定位卡片", layout.absoluteCards === 0, `absolute=${layout.absoluteCards}`);
const totalBefore = Number((layout.header ?? "").match(/\d+/)?.[0] ?? 0);
check("顶层卡片全部可见(无一被放逐)", layout.cardCount === totalBefore, `cards=${layout.cardCount} / 总数=${totalBefore}`);

// 滚正文到深处于,面板应保持钉在视口
const main = page.locator(".w-doc-scroll");
await main.evaluate((el) => { el.scrollTop = 60000; });
await page.waitForTimeout(400);
const asideTop = await page.evaluate(() => document.querySelector(".w-comments-side")?.getBoundingClientRect().top);
check("滚动正文后面板钉在视口顶部", asideTop !== undefined && asideTop < 150, `asideTop=${asideTop}`);

// —— ② 排序:第一张卡的引文应在文档前部 ——
const firstQuote = await page.evaluate(() => {
  const q = document.querySelector(".w-comments-list > .w-cmt-card .w-cmt-quote");
  return q?.textContent ?? "";
});
console.log("  首卡引文:", firstQuote.slice(0, 42));

// —— ③ 3.7.2 选中发评论 → 新卡定位 + flash ——
const target = page.locator("text=（同版本覆盖原地、未覆盖追加）").nth(1);
await target.scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
const box = await target.boundingBox();
await page.mouse.move(box.x + 30, box.y + 8);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.6, box.y + 8, { steps: 10 });
await page.mouse.up();
await page.waitForTimeout(500);
const bubble = await page.locator(".w-bubble").isVisible().catch(() => false);
check("选中文字出现评论入口(BubbleMenu)", bubble);
await page.locator(".w-bb-comment").first().click({ timeout: 3000 });
await page.waitForTimeout(300);
await page.locator(".w-comment-composer input").fill("飞书式改造-验证评论");
await page.locator(".w-comment-composer button", { hasText: "提交" }).click();
await page.waitForTimeout(1100);
const after = await page.evaluate(() => {
  const list = document.querySelector(".w-comments-list");
  const mine = [...list.querySelectorAll(".w-cmt-card")].find((c) => c.textContent?.includes("飞书式改造-验证评论"));
  const rect = mine?.getBoundingClientRect();
  return {
    header: document.querySelector(".w-comments-head h3")?.textContent,
    inPanel: !!mine && rect && rect.top > 0 && rect.bottom < innerHeight,
    visibleInViewport: !!rect && rect.top >= 0 && rect.bottom <= innerHeight,
    flash: mine?.classList.contains("flash"),
  };
});
check("提交成功且计数+1", Number((after.header ?? "").match(/\d+/)?.[0] ?? 0) === totalBefore + 1, `${after.header}(前=${totalBefore})`);
check("新评论卡滚入面板视野", after.visibleInViewport, JSON.stringify({ inPanel: after.inPanel }));
check("新评论卡 flash 强调", after.flash === true, `flash=${after.flash}`);

// —— ④ 点正文高亮 → 定位对应卡 ——
// 先把面板滚到顶(制造「目标卡不在面板视野」的状态)
await page.evaluate(() => { const l = document.querySelector(".w-comments-list"); if (l) l.scrollTop = 0; });
await page.waitForTimeout(200);
const hl = await page.evaluate(() => {
  const el = document.querySelector(".vl-comment-hl[data-comment-id]");
  el?.scrollIntoView({ block: "center" });
  return el ? { id: el.getAttribute("data-comment-id") } : null;
});
await page.waitForTimeout(300);
if (hl) {
  await page.locator(`.vl-comment-hl[data-comment-id="${hl.id}"]`).first().click({ timeout: 3000 });
  await page.waitForTimeout(900);
  const focused = await page.evaluate((id) => {
    const card = document.querySelector(`.w-comments-list [data-comment-id="${id}"]`);
    const r = card?.getBoundingClientRect();
    const list = document.querySelector(".w-comments-list");
    return {
      found: !!card,
      inView: !!r && r.top >= 0 && r.bottom <= innerHeight,
      flash: card?.classList.contains("flash"),
      listScrollTop: list?.scrollTop,
    };
  }, hl.id);
  check("点正文高亮 → 面板滚到对应卡", focused.found && focused.inView, JSON.stringify(focused));
} else {
  check("点正文高亮 → 面板滚到对应卡", false, "页面无高亮元素");
}

console.log(`\n${PASS.length} 通过,${FAIL.length} 失败`);
await browser.close();
process.exit(FAIL.length ? 1 : 0);
