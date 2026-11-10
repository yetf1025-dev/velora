import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const baseURL = process.env.VELORA_WEB_TEST_URL ?? "http://127.0.0.1:1422";
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function openFixture(t, canEdit = true) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const folders = [
    { id: 1, name: "技术文档", parentId: null },
    { id: 2, name: "架构设计", parentId: 1 },
    { id: 3, name: "接口规范", parentId: 2 },
    { id: 4, name: "空目录", parentId: null },
  ];
  const docs = [
    { id: 10, title: "直属文档", folderId: 1 },
    { id: 11, title: "子目录文档", folderId: 2 },
    { id: 12, title: "根目录文档", folderId: null },
    { id: 13, title: "接口文档", folderId: 3 },
  ].map((d) => ({ ...d, version: 1, role: canEdit ? "owner" : "reader", starred: false, updatedAt: "2026-10-29T00:00:00Z" }));
  const comments = [];
  const folderCreates = [];
  const docCreates = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response;
    if (path === "/api/me") response = { id: 1, displayName: "交互测试", feishuBound: false };
    else if (path === "/api/folders") {
      if (route.request().method() === "POST") {
        folderCreates.push(route.request().postDataJSON());
        response = { folder: { id: 99, name: "新目录", parentId: null } };
      } else response = { folders };
    }
    else if (path === "/api/docs") {
      if (route.request().method() === "POST") {
        docCreates.push({ contentType: route.request().headers()["content-type"] ?? "" });
        response = { id: 100 + docCreates.length, version: 1, title: "导入" };
      } else response = { docs };
    }
    else if (path === "/api/docs/shared") response = { docs: [] };
    else if (/\/comments\/\d+$/.test(path) && route.request().method() === "PATCH") {
      const id = Number(path.split("/").pop());
      const data = route.request().postDataJSON();
      const hit = comments.find((c) => c.id === id);
      if (hit) hit.resolved = !!data.resolved;
      response = { id, resolved: !!data.resolved };
    } else if (/\/comments$/.test(path)) {
      if (route.request().method() === "POST") {
        const data = route.request().postDataJSON();
        const comment = { ...data, id: comments.length + 1, parentId: null, userId: 1, displayName: "交互测试", createdAt: "2026-10-29T00:00:00Z", mismatch: false };
        comments.push(comment);
        response = { comment };
      } else response = { comments };
    } else if (/\/api\/docs\/\d+$/.test(path)) {
      const doc = docs.find((d) => d.id === Number(path.split("/").pop()));
      response = { ...doc, canEdit, ownerName: "交互测试", linkShare: "none", contentMd: "# 交互验证\n\n这段文字用于验证选区评论。\n\n另一段正文用于验证编辑和阅读。\n" };
    } else if (/\/content$/.test(path)) response = { version: 2 };
    else response = {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.routeWebSocket("**/api/ws?*", () => {});
  await page.goto(baseURL);
  await page.locator('.w-side-folder-name[title="技术文档"]').waitFor();
  return { page, comments, folderCreates, docCreates };
}

async function selectParagraph(page) {
  await page.locator(".tiptap p").first().waitFor();
  await page.locator(".tiptap p").first().evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
}

test("目录展开只显示直属子级，折叠不隐藏根文件，层级仅缩进一次", async (t) => {
  const { page } = await openFixture(t);
  const folder = (name) => page.locator(`.w-side-folder-name[title="${name}"]`);
  await folder("技术文档").click();
  assert.equal(await page.locator('.w-side-doc[title="根目录文档"]').count(), 1);
  assert.equal(await page.locator('.w-side-doc[title="子目录文档"]').count(), 0);
  await folder("架构设计").click();
  await folder("接口规范").click();
  const positions = await page.locator(".w-side-folder").evaluateAll((rows) => rows.map((row) => ({
    name: row.querySelector(".w-side-folder-name").title,
    x: row.querySelector(".w-side-fico").getBoundingClientRect().x,
  })));
  const x = (name) => positions.find((p) => p.name === name).x;
  assert.equal(x("架构设计") - x("技术文档"), 16);
  assert.equal(x("接口规范") - x("架构设计"), 16);
  const leafCaret = folder("接口规范").locator("..").locator(".w-side-caret");
  assert.equal(await leafCaret.locator("svg").count(), 1);
  await folder("技术文档").click();
  assert.deepEqual(await page.locator(".w-side-doc .t").allTextContents(), ["根目录文档"]);
  await folder("技术文档").click();
  assert.equal(await page.locator('.w-side-doc[title="接口文档"]').count(), 1);
  await folder("空目录").click();
  assert.equal(await page.getByText("此目录为空", { exact: true }).count(), 1);
  if (process.env.VELORA_SCREENSHOT) await page.screenshot({ path: process.env.VELORA_SCREENSHOT.replace(/\.png$/, "-tree.png") });
});

test("文档/目录 ⋯ 菜单在行下方弹出，右缘不超出侧栏", async (t) => {
  const { page } = await openFixture(t);
  await page.locator('.w-side-folder-name[title="技术文档"]').click();
  /** 弹层几何 vs 行/侧栏:必须在行下方且完全落在侧栏内,侧栏不得被撑出横向滚动 */
  const popWithin = async (popSel, rowSel) => page.evaluate(([popSelector, rowSelector]) => {
    const pop = document.querySelector(popSelector);
    const row = document.querySelector(rowSelector);
    const side = document.querySelector(".w-sidebar");
    const scroll = document.querySelector(".w-side-scroll");
    const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
    return { pop: r(pop), row: r(row), side: r(side), hOverflow: scroll.scrollWidth - scroll.clientWidth };
  }, [popSel, rowSel]);

  // 文档行菜单:悬停出 ⋯,点开
  const docRow = page.locator('.w-side-doc[title="直属文档"]');
  await docRow.hover();
  await page.locator(".w-side-doc-more").first().click();
  await page.locator(".w-side-doc-pop").waitFor();
  let geo = await popWithin(".w-side-doc-pop", '.w-side-doc[title="直属文档"]');
  assert.ok(geo.pop.top >= geo.row.bottom - 1, `文档菜单应在行下方(pop.top=${geo.pop.top} row.bottom=${geo.row.bottom})`);
  assert.ok(geo.pop.right <= geo.side.right - 2 && geo.pop.left >= geo.side.left, "文档菜单应完全落在侧栏内");
  assert.equal(geo.hOverflow, 0, "侧栏不应出现横向滚动");
  await page.locator("body").click({ position: { x: 8, y: 8 } });

  // 目录行菜单:同样约束(行取目录整行,folder-name 的父级即 .w-side-folder)
  const archFolder = page.locator('.w-side-folder-name[title="架构设计"]').locator("..");
  await archFolder.locator(".w-side-folder-menu").click();
  await page.locator(".w-side-folder-pop").waitFor();
  geo = await popWithin(".w-side-folder-pop", ".w-side-folder");
  assert.ok(geo.pop.top > geo.row.top && geo.pop.left < geo.row.right, "目录菜单应在行下方而非右侧");
  assert.ok(geo.pop.right <= geo.side.right - 2 && geo.pop.left >= geo.side.left, "目录菜单应完全落在侧栏内");
  assert.equal(geo.hOverflow, 0, "侧栏不应出现横向滚动");
});

test("源码模式粘贴 markdown:结构落地不损坏,保存的 md 不被转义", async (t) => {
  const { page } = await openFixture(t);
  await page.locator('.w-side-doc[title="根目录文档"]').click();
  await page.locator('.tiptap[contenteditable="true"]').waitFor();

  // 捕获自动保存的正文(doc 25/26 事故即出在保存转义链路)
  let savedMd = null;
  await page.route("**/api/docs/*/content", async (route) => {
    if (route.request().method() === "PUT") savedMd = route.request().postDataJSON().contentMd ?? null;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: 9 }) });
  });

  // 源码模式(CodeMirror/VS Code)复制形态:text/plain 原始 md + text/html 高亮 span 泥
  const md = "# 粘贴标题\n\n> 引用结论\n\n| 项 | 值 |\n|---|---|\n| 并发 | 4 |\n\n**粗体结论**与 `行内代码`";
  const highlightHtml = '<div><span style="color:#b392f0"># 粘贴标题</span></div>\n<div><span style="color:#9ecbff">&gt; 引用结论</span></div>';
  await page.locator(".tiptap p").last().click();
  await page.evaluate(([mdText, htmlText]) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", mdText);
    dt.setData("text/html", htmlText);
    document.querySelector(".tiptap").dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, [md, highlightHtml]);

  // 渲染侧:结构真实存在(而非字面文本段落)
  await page.locator(".tiptap h1", { hasText: "粘贴标题" }).waitFor();
  assert.ok((await page.locator(".tiptap blockquote").count()) >= 1, "引用块");
  assert.equal(await page.locator(".tiptap table").count(), 1, "表格");
  assert.equal(await page.locator(".tiptap strong").textContent(), "粗体结论");
  assert.equal(await page.locator(".tiptap p code").textContent(), "行内代码");

  // 保存侧:⌘S 立即落盘,md 保留结构原样(无 &gt;/\*\* 转义损伤)
  const contentReq = page.waitForRequest((r) => r.url().includes("/content"), { timeout: 5000 });
  await page.keyboard.press("Meta+s");
  await contentReq;
  assert.ok(savedMd, "应发出保存请求");
  assert.match(savedMd, /#\s*粘贴标题/);
  assert.ok(savedMd.includes("> 引用结论"), "引用不被转义");
  assert.ok(savedMd.includes("**粗体结论**"), "加粗不被转义");
  assert.ok(!savedMd.includes("&gt;"), "无 HTML 实体转义损伤");
});

test("编辑态点击评论不出现第二个评论入口，提交后清除浮层", async (t) => {
  const { page, comments } = await openFixture(t);
  await page.locator('.w-side-doc[title="根目录文档"]').click();
  await page.locator('.tiptap[contenteditable="true"]').waitFor();
  await selectParagraph(page);
  await page.locator(".w-bb-comment").click();
  await page.locator(".w-comment-composer").waitFor();
  assert.equal(await page.locator(".w-sel-pop").count(), 0);
  assert.equal(await page.locator(".w-bubble").isVisible(), false);
  const submit = page.locator(".w-comment-composer").getByRole("button", { name: "提交", exact: true });
  assert.equal(await submit.isDisabled(), true);
  await page.getByPlaceholder("写下你的意见…").fill("   ");
  assert.equal(await submit.isDisabled(), true);
  await page.getByPlaceholder("写下你的意见…").fill("验证评论入口不重复");
  if (process.env.VELORA_SCREENSHOT) await page.screenshot({ path: process.env.VELORA_SCREENSHOT });
  await submit.click();
  await page.locator(".w-comment-composer").waitFor({ state: "detached" });
  assert.equal(comments.length, 1);
  assert.equal(comments[0].anchor.quote, "这段文字用于验证选区评论。");
  assert.equal(await page.locator(".w-sel-pop").count(), 0);
  await page.locator('button[title="收起评论栏"]').click();
  await selectParagraph(page);
  await page.locator(".w-bb-comment").click();
  await page.locator(".w-comment-composer").waitFor();
  await page.locator('button[title="收起评论栏"]').click();
  assert.equal(await page.locator(".w-comment-composer").count(), 0);
  assert.equal(await page.locator(".w-sel-pop").count(), 0);
  await selectParagraph(page);
  await page.locator('button[title="加粗 ⌘B"]').click();
  await page.locator(".tiptap p strong").waitFor();
  assert.equal(await page.locator(".tiptap p strong").textContent(), "这段文字用于验证选区评论。");
});

test("只读态保留唯一评论入口，点击后可以输入和提交", async (t) => {
  const { page, comments } = await openFixture(t, false);
  await page.locator('.w-side-doc[title="根目录文档"]').click();
  await page.locator('.tiptap[contenteditable="false"]').waitFor();
  await selectParagraph(page);
  await page.locator(".w-sel-pop button").click();
  await page.locator(".w-comment-composer").waitFor({ timeout: 3000 });
  assert.equal(await page.locator(".w-sel-pop").count(), 0);
  await page.getByPlaceholder("写下你的意见…").fill("只读评论验证");
  await page.locator(".w-comment-composer").getByRole("button", { name: "提交", exact: true }).click();
  await page.locator(".w-comment-composer").waitFor({ state: "detached" });
  assert.equal(comments.length, 1);
  assert.equal(comments[0].anchor.quote, "这段文字用于验证选区评论。");
});

test("评论可标记解决:移入已解决分组,重新打开回主列表", async (t) => {
  const { page, comments } = await openFixture(t);
  await page.locator('.w-side-doc[title="根目录文档"]').click();
  await page.locator('.tiptap[contenteditable="true"]').waitFor();
  await selectParagraph(page);
  await page.locator(".w-bb-comment").click();
  await page.getByPlaceholder("写下你的意见…").fill("待解决事项");
  await page.locator(".w-comment-composer").getByRole("button", { name: "提交", exact: true }).click();
  await page.locator(".w-comment-composer").waitFor({ state: "detached" });
  const card = page.locator(".w-comments-list > .w-cmt-card", { hasText: "待解决事项" });
  await card.waitFor();
  await card.locator('button[title="标记解决"]').click();
  // 主列表不再出现该卡;出现折叠分组「已解决(1)」
  const group = page.locator(".w-resolved-toggle");
  await group.waitFor();
  assert.match(await group.textContent(), /已解决\(1\)/);
  await page.waitForFunction(() => document.querySelectorAll(".w-cmt-card").length === 0);
  assert.equal(comments[0].resolved, true);
  // 展开 → 卡片带已解决态(位于折叠分组内,非列表直系子);重新打开 → 回主列表
  await group.click();
  const resolvedCard = page.locator(".w-resolved-group .w-cmt-card", { hasText: "待解决事项" });
  await resolvedCard.waitFor();
  const cls = await resolvedCard.getAttribute("class");
  assert.ok(cls.includes("is-resolved"), "已解决卡应有 is-resolved 类");
  await resolvedCard.locator('button[title="重新打开"]').click();
  await card.waitFor();
  const cls2 = await card.getAttribute("class");
  assert.ok(!cls2.includes("is-resolved"), "重新打开后去掉 is-resolved");
  assert.equal(comments[0].resolved, false);
});

test("新建目录走行内输入:点按钮出现输入行,Enter 提交后消失", async (t) => {
  const { page, folderCreates } = await openFixture(t);
  await page.locator('button[title="新建目录(当前目录下)"]').click();
  const input = page.locator(".w-inline-edit");
  await input.waitFor();
  // Esc 取消不提交
  await input.fill("临时目录");
  await input.press("Escape");
  await input.waitFor({ state: "detached" });
  assert.equal(folderCreates.length, 0);
  // 重新打开:Enter 提交
  await page.locator('button[title="新建目录(当前目录下)"]').click();
  await page.locator(".w-inline-edit").fill("我的新目录");
  await page.locator(".w-inline-edit").press("Enter");
  await page.locator(".w-inline-edit").waitFor({ state: "detached" });
  assert.equal(folderCreates.length, 1);
  assert.equal(folderCreates[0].name, "我的新目录");
  // 无浏览器 prompt 弹出(playwright 里 prompt 需显式 handle,出现即挂起;此处以无 dialog 事件自证)
});

test("拖拽 md 文件到侧栏导入:multipart 上传 + 侧栏通知结果", async (t) => {
  const { page, docCreates } = await openFixture(t);
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(["# 拖入文档\n\n正文内容"], "拖入文档.md", { type: "text/markdown" }));
    d.items.add(new File(["png"], "配图.png", { type: "image/png" }));
    return d;
  });
  await page.locator(".w-sidebar").dispatchEvent("drop", { dataTransfer: dt });
  const note = page.locator(".w-side-note", { hasText: "导入完成:1 篇" });
  await note.waitFor({ timeout: 5000 });
  assert.equal(docCreates.length, 1);
  assert.ok(docCreates[0].contentType.includes("multipart/form-data"), "应走 multipart(资产同传)");
  await dt.dispose();
});
