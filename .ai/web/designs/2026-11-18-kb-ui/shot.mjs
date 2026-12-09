import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
await page.goto("file://" + dir + "/mockup.html");
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
const names = { s1: "01-kb-list", s2: "02-kb-home", s3: "03-kb-doc", s4: "04-kb-members", s5: "05-kb-create" };
for (const [id, name] of Object.entries(names)) {
  await page.locator("#" + id).screenshot({ path: `${dir}/shots/${name}.png` });
  console.log("shot", name);
}
await browser.close();
