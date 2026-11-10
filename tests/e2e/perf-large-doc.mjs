/**
 * 真实 WebKit 下的大文档性能测量(WKWebView 同源引擎)。
 * happy-dom 的 DOM 比真实浏览器慢一个数量级,只有这里的数据能支撑
 * 「要不要引入虚拟滚动」的决策。
 *
 * 跑法:先 pnpm dev,再 node tests/e2e/perf-large-doc.mjs
 */
import { webkit } from "playwright";

const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto("http://localhost:1420", { waitUntil: "networkidle" });
await page.waitForSelector(".ProseMirror", { timeout: 30000 });

const sizes = [500, 2000, 5000, 10000];
console.log("规模".padEnd(14), "首屏".padEnd(10), "聚焦".padEnd(10), "中段插入".padEnd(12), "DOM 节点");
console.log("-".repeat(64));

for (const paragraphs of sizes) {
  const r = await page.evaluate(async (n) => {
    const { Editor } = await import("/node_modules/.vite/deps/@tiptap_core.js");
    const { veloraBaseExtensions } = await import(
      "/@fs/Volumes/BIGBANG/projects/velora/packages/editor-core/src/index.ts"
    );

    const out = [];
    for (let i = 0; i < n; i++) {
      if (i % 20 === 0) out.push(`## 第 ${i / 20 + 1} 节\n`);
      out.push(`这是第 ${i + 1} 段内容。工程文档里常见这种密度的段落,用来模拟真实篇幅。`);
      out.push("");
    }
    const md = out.join("\n");

    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-99999px;top:0;width:800px";
    document.body.appendChild(host);

    const t0 = performance.now();
    const ed = new Editor({
      element: host,
      extensions: veloraBaseExtensions(),
      content: md,
      contentType: "markdown",
    });
    void host.getBoundingClientRect(); // 强制布局,把排版成本计入
    const firstPaint = performance.now() - t0;
    const domNodes = host.querySelectorAll("*").length;

    const t1 = performance.now();
    ed.commands.focus("end");
    void host.getBoundingClientRect();
    const focusMs = performance.now() - t1;

    const t2 = performance.now();
    ed.commands.insertContentAt(Math.floor(ed.state.doc.content.size / 2), "插入测试");
    void host.getBoundingClientRect();
    const insertMs = performance.now() - t2;

    ed.destroy();
    host.remove();
    return { firstPaint, focusMs, insertMs, domNodes };
  }, paragraphs);

  console.log(
    `${String(paragraphs).padEnd(14)}`,
    `${r.firstPaint.toFixed(0)}ms`.padEnd(10),
    `${r.focusMs.toFixed(1)}ms`.padEnd(10),
    `${r.insertMs.toFixed(1)}ms`.padEnd(12),
    r.domNodes,
  );
}

await browser.close();
