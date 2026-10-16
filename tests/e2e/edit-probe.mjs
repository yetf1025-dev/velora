import { chromium } from "playwright";
const loginRes = await fetch("http://10.10.3.25:8090/api/auth/ldap", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: process.env.E2E_LDAP_USER, password: process.env.E2E_LDAP_PASS }),
});
const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0];
const browser = await chromium.launch();
const page = await browser.newPage();
await browser.contexts()[0].addCookies([{ name: "velora_session", value: cookie.split("=")[1], url: "http://10.10.3.25:8090" }]);
page.on("pageerror", (e) => console.log("PAGEERR:", e.message.slice(0, 200)));
await page.goto("http://10.10.3.25:8090/#/doc/1/read");
await page.waitForSelector(".w-article", { timeout: 10000 });
// 「编辑」按钮在顶部按钮区
const btn = page.locator(".w-btn.sm", { hasText: "编辑" }).first();
console.log("编辑按钮数:", await btn.count());
await btn.click({ timeout: 5000 }).catch((e) => console.log("CLICK_FAIL:", e.message.slice(0, 80)));
await page.waitForTimeout(1500);
console.log("工具栏:", await page.locator(".w-ftoolbar").count());
console.log("编辑器:", await page.locator(".w-editor-shell .ProseMirror").count());
await page.screenshot({ path: "/tmp/web-edit.png" });
await browser.close();
