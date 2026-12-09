// 渲染设计稿并截图 + 量测。用法:node shot.mjs
// 产物:shots/<屏>-<视口>-<before|after>.png,stdout 输出每张图的关键尺寸。
import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";

const dir = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(path.join(dir, "shots"), { recursive: true });

const screens = [
  ["home", "01-home"],
  ["login", "02-login"],
  ["doc", "03-doc"],
  ["edit", "04-edit"],
  ["rev", "05-rev"],
  ["elements", "06-elements"],
  ["kblist", "07-kb-list"],
  ["kbhome", "08-kb-detail"],
  ["mind", "09-mindmap"],
  ["dialogs", "10-dialogs"],
];
// [预设名, 画布宽, 画布高]。画布尺寸通过原型自己的 setViewport 写入 --vw/--vh。
const vps = [
  ["1280x800", 1280, 800],
  ["1440x900", 1440, 900],
  ["1920x1080", 1920, 1080],
  ["2560x1440", 2560, 1440],
];
const FRAME = 120; // 预留:外壳工具条 + 画布上下留白,窗口必须比画布大这么多
// 两侧面板改抽屉的阈值(与 mockup.css 的容器查询保持一致):画布宽 < DRAWER_BELOW 时目录 / 评论都是抽屉
const DRAWER_BELOW = 1800;

const browser = await chromium.launch();
// 窗口取最大画布 + 余量:画布绝不能被窗口卡住(否则 2K 会悄悄退化成窗口宽)
const maxW = Math.max(...vps.map((v) => v[1])), maxH = Math.max(...vps.map((v) => v[2]));
const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: maxW + FRAME, height: maxH + FRAME } });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });

await page.goto("file://" + path.join(dir, "mockup.html"));
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(200);

const measure = () => page.evaluate(() => {
  const sc = document.querySelector(".screen.active");
  const vw = sc.offsetWidth, vh = sc.offsetHeight;   // 画布真实像素(布局尺寸)
  // 布局尺寸。HTML 元素用 offsetWidth/offsetHeight;SVG 元素没有这两个属性(undefined),改用 getBoundingClientRect。
  // (截图环境窗口比画布宽,画布缩放比为 1,所以 rect 就是布局像素。)
  const box = (sel, root) => {
    const el = (root || sc).querySelector(sel); if (!el) return null;
    const d = getComputedStyle(el); if (d.display === "none") return null;
    const r = el.getBoundingClientRect(); if (r.width === 0) return null;
    return { w: Math.round(r.width), h: Math.round(r.height) };
  };
  const pct = (b) => (b ? Math.round((b.w / vw) * 100) + "%" : "-");
  const o = { vw, vh };  // mode 由外层统一标注
  const ed = box(".doc-main"), sb = box(".sidebar"), toc = box(".toc"), cm = box(".comments");
  if (sb) o["侧栏"] = sb.w;
  if (toc) o["目录"] = toc.w;
  if (ed) o["正文列"] = `${ed.w}px(${pct(ed)})`;
  const body_ = box(".ed"); if (body_) o["正文内容"] = `${body_.w}px(${pct(body_)})`;
  const fh = sc.querySelector("[data-fig-hint]"); if (fh) o["缩放提示"] = getComputedStyle(fh.parentElement).display === "none" ? "(不显示)" : fh.textContent.replace(/原图宽 \d+px,/, "").replace(/\u539f\u56fe\u5bbd \d+px\uff0c/, "");
  if (cm) o["评论"] = cm.w;
  const diaEl = sc.querySelector(".fig svg.dia");
  if (diaEl) { const dia = box(".fig svg.dia"), vb = diaEl.viewBox.baseVal; o["图示"] = dia.w + "px(" + Math.round((dia.w / vb.width) * 100) + "%)"; }
  const tw = sc.querySelector(".tblwrap.scroll"); if (tw) { o["表格overflowX"] = getComputedStyle(tw).overflowX; o["表格scrollW>clientW"] = tw.scrollWidth > tw.clientWidth; }
  const hero = box(".home-hero-old .box"); if (hero) o["欢迎区占屏"] = Math.round((hero.w * hero.h) / (vw * vh) * 100) + "%";
  const hi = box(".home-inner"); if (hi) o["首页内容区"] = hi.w;
  const lb = box(".login-brand"), copy = box(".login-brand .copy"), card = box(".login-card");
  if (lb) { o["品牌区"] = lb.w; if (copy) o["品牌文案"] = copy.w; }
  if (card) o["登录卡"] = card.w;
  const kp = box(".kb-page"); if (kp) o["内容区"] = kp.w;
  const kcards = [...sc.querySelectorAll(".kbcard")];
  if (kcards.length) { const ky = kcards[0].offsetTop; o["知识库卡片"] = kcards.length + " 个 × " + kcards[0].offsetWidth + "px,一行 " + kcards.filter((c) => c.offsetTop === ky).length + " 个"; }
  if (sc.querySelector(".el")) o["元素数"] = sc.querySelectorAll(".el").length;
  const mm = box(".mm-stage"); if (mm) o["导图画布"] = mm.w + "×" + mm.h;
  const ov = sc.querySelector(".overlay.is-on"); if (ov) { const d = box(".dlg", ov); o["弹层"] = d.w + "×" + d.h + " (" + ov.dataset.dialog + ")"; }
  return o;
});

const rows = [];
// 画布实际尺寸必须等于预设 —— 不符即失败,绝不让错的数据静默通过
async function assertCanvas(vp, W, H) {
  const got = await page.evaluate(() => {
    const sc = document.querySelector(".screen.active");
    return { w: sc.offsetWidth, h: sc.offsetHeight };   // 布局尺寸,不受预览缩放影响
  });
  if (got.w !== W || got.h !== H) {
    throw new Error(`画布尺寸与预设不符: ${vp} 期望 ${W}x${H},实际 ${got.w}x${got.h}`);
  }
}
// 同一预设下每屏每条件量到的画布尺寸必须一致(防止循环中途被改)
const seen = new Map();

for (const [vp, W, H] of vps) {
  // 走原型自己的视口逻辑:与用户在界面里选"2K"是同一条代码路径
  await page.evaluate(({ vp }) => {
    const sel = document.getElementById("vp");
    const opt = [...sel.options].find((o) => o.value === vp);
    if (!opt) { const o = new Option(vp, vp); sel.add(o); }
    sel.value = vp; sel.dispatchEvent(new Event("change"));
  }, { vp });
  await page.waitForTimeout(60);
  for (const [name, file] of screens) {
    // 条件组:只有文档页有评论栏(需要多拍一个"收起"态);其它屏拍 优化后 + 现状 两张
    const conds = name === "doc" ? [["after", true], ["after", false], ["before", true]] : [["after", true], ["before", true]];
    for (const [mode, cmt] of conds) {
      await page.evaluate(({ name, mode, cmt }) => {
        const b = document.body;
        b.classList.toggle("before", mode === "before");
        b.classList.toggle("after", mode === "after");
        const t = document.getElementById("cmt-toggle");
        t.checked = cmt; t.dispatchEvent(new Event("change"));
        document.querySelector(`#tabs button[data-go="${name}"]`).click();
      }, { name, mode, cmt });
      await page.waitForTimeout(120);
      const suffix = mode === "after" ? (cmt ? "" : "-nocmt") : "";
      const shots = [];
      if (name === "dialogs") {
        // 弹层屏:分享 / Token 各拍一张。现状态没有切换按钮(线上从顶栏打开),分享弹层默认就是打开的,直接拍。
        for (const dlg of mode === "after" ? ["share", "token"] : ["share"]) {
          if (mode === "after") { await page.click(`#s-dialogs [data-dlg="${dlg}"]`); await page.waitForTimeout(200); }
          else { await page.evaluate(() => { document.querySelectorAll("#s-dialogs .overlay").forEach((o) => o.classList.toggle("is-on", o.dataset.dialog === "share")); }); await page.waitForTimeout(150); }
          const out = `shots/${file}-${vp}-${mode}-${dlg}.png`;
          await page.locator(".screen.active").screenshot({ path: path.join(dir, out) });
          shots.push({ out, dlg });
        }
      } else {
        const out = `shots/${file}-${vp}-${mode}${suffix}.png`;
        await page.locator(".screen.active").screenshot({ path: path.join(dir, out) });
        shots.push({ out });
      }
      await assertCanvas(vp, W, H);
      // 只有当前屏的适配层可见;隐藏屏的包装层若占位置会把画布越顶越远
      const visibleFits = await page.evaluate(() => [...document.querySelectorAll(".canvas-fit")].filter((f) => getComputedStyle(f).display !== "none").length);
      if (visibleFits !== 1) throw new Error(`可见的画布适配层数量异常: ${name} ${vp} → ${visibleFits}(应为 1)`);
      const m = await measure();
      // 读数本身必须有效:任何一项出现 undefined / NaN 都是量测代码的 bug(曾因 SVG 没有 offsetWidth 而静默产出坏数据)
      const bad = Object.entries(m).filter(([, v]) => /undefined|NaN/.test(String(v))).map(([k, v]) => k + "=" + v);
      if (bad.length) throw new Error(`量测读数无效 ${name} ${vp} ${mode}: ${bad.join(", ")}`);
      // 抽屉形态(评论为浮层)下:滚到顶和底,抽屉四角都必须能命中自身(防裁切回归)
      // 仅"优化后 + 评论展开"才有抽屉形态(现状态评论栏是并排 sticky;收起态无评论栏)
      if (name === "doc" && mode === "after" && cmt) {
        const drawer = await page.evaluate(() => {
          const sc = document.querySelector(".screen.active"), cb = sc.querySelector(".comments"), scroller = sc.querySelector(".doc-scroll");
          if (!cb || getComputedStyle(cb).position !== "absolute") return null;
          const check = () => { const r = cb.getBoundingClientRect(); return [[r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]].every(([x, y]) => { const el = document.elementFromPoint(x, y); return !!el && cb.contains(el); }); };
          const top = check(); scroller.scrollTop = scroller.scrollHeight; const bottom = check(); scroller.scrollTop = 0;
          return { top, bottom };
        });
        if (drawer && !(drawer.top && drawer.bottom)) throw new Error(`评论抽屉被裁切: ${name} ${vp} ${mode} ${JSON.stringify(drawer)}`);
      }
      if (m.vw !== W || m.vh !== H) throw new Error(`量测口径异常: ${name} ${vp} measure=${m.vw}x${m.vh}`);
      const key = vp + name + mode;
      if (seen.has(key) && seen.get(key) !== `${m.vw}x${m.vh}`) throw new Error(`同一条件下画布尺寸漂移: ${key}`);
      seen.set(key, `${m.vw}x${m.vh}`);
      // 目录抽屉形态(画布 <1440):打开后必须在主区内、遮罩显示、首末项可达;Esc 可关闭
      if ((name === "doc" || name === "edit") && mode === "after" && W < DRAWER_BELOW) {
        const btnShown = await page.evaluate(() => getComputedStyle(document.querySelector(".screen.active .tocbtn")).display !== "none");
        if (!btnShown) throw new Error(`目录按钮应显示(抽屉形态): ${name} ${vp}`);
        await page.click(".screen.active .tocbtn"); await page.waitForTimeout(280);
        const d = await page.evaluate(() => {
          const s = document.querySelector(".screen.active"), toc = s.querySelector(".toc"), b = toc.getBoundingClientRect(), root = s.querySelector(".doc-root").getBoundingClientRect();
          const items = [...toc.querySelectorAll(".toc-i")], reach = (el) => { const q = el.getBoundingClientRect(); const e = document.elementFromPoint(q.x + 20, q.y + q.height / 2); return !!e && el.contains(e); };
          const ts = toc.querySelector(".toc-scroll"); ts.scrollTop = 0; const first = reach(items[0]); ts.scrollTop = 1e5; const last = reach(items[items.length - 1]); ts.scrollTop = 0;
          return { open: toc.classList.contains("is-open"), insideRoot: b.left >= root.left - 0.5 && b.right <= root.right + 0.5 && b.top >= root.top - 0.5 && b.bottom <= root.bottom + 0.5, mask: getComputedStyle(s.querySelector(".toc-mask")).display !== "none", first, last, closeIcon: getComputedStyle(toc.querySelector(".as-drawer")).display !== "none" };
        });
        if (!d.open || !d.insideRoot || !d.mask || !d.first || !d.last || !d.closeIcon) throw new Error(`目录抽屉检查未通过 ${name} ${vp}: ${JSON.stringify(d)}`);
        await page.keyboard.press("Escape"); await page.waitForTimeout(200);
        const stillOpen = await page.evaluate(() => document.querySelector(".screen.active .toc").classList.contains("is-open"));
        if (stillOpen) throw new Error(`Esc 未关闭目录抽屉: ${name} ${vp}`);
      }
      if ((name === "doc" || name === "edit") && mode === "after" && W >= DRAWER_BELOW) {
        const btnShown = await page.evaluate(() => getComputedStyle(document.querySelector(".screen.active .tocbtn")).display !== "none");
        if (btnShown) throw new Error(`并排目录时不应显示目录按钮: ${name} ${vp}`);
      }
      // 编辑态:三个浮层(气泡工具栏 / 块菜单 / 行菜单)互不重叠、不遮各自的锚点、块菜单不越出滚动区且首末项可达
      if (name === "edit" && mode === "after") {
        const f = await page.evaluate(() => {
          const s = document.querySelector(".screen.active"), sc = s.querySelector(".doc-scroll"), bm = s.querySelector("#blockmenu"), bub = s.querySelector("#bubble"), rm = s.querySelector("#rowmenu");
          const R = (el) => el.getBoundingClientRect(), ov = (p, q) => p.x < q.right && q.x < p.right && p.y < q.bottom && q.y < p.bottom;
          const items = [...bm.querySelectorAll(".it")], first = items[0], last = items[items.length - 1];
          const reach = (el) => { const r = el.getBoundingClientRect(); const e = document.elementFromPoint(r.x + 24, r.y + r.height / 2); return !!e && el.contains(e); };
          bm.scrollTop = 0; const firstReachable = reach(first); bm.scrollTop = bm.scrollHeight; const lastReachable = reach(last); bm.scrollTop = 0;
          const br = R(bm), sr = R(sc), ar = R(s.querySelector("#block-anchor")), bb = R(bub), rr = rm.getBoundingClientRect();
          // 视觉完整性:限高时菜单项不得被压扁(行高恒 32),图标不得压到文字上 —— "可达"查不出这类问题
          const rowHeights = new Set(items.map((it) => Math.round(it.getBoundingClientRect().height)));
          const iconOverText = items.filter((it) => { const ri = it.querySelector(".icon").getBoundingClientRect(); const tn = [...it.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()); if (!tn) return false; const rg = document.createRange(); rg.selectNodeContents(tn); return ri.right > rg.getBoundingClientRect().left + 0.5; }).length;
          return { bubbleVsBlock: ov(bb, br), bubbleVsRow: ov(bb, rr), blockVsRow: ov(br, rr), blockCoversAnchor: ov(br, ar), blockCoversSelection: ov(br, R(s.querySelector(".sel"))), blockInsideScroller: br.top >= sr.top - 0.5 && br.bottom <= sr.bottom + 0.5, firstReachable, lastReachable, rowMenuOutsideScroll: !rm.closest(".side-scroll"), rowsNotSquashed: rowHeights.size === 1 && rowHeights.has(32), noIconOverText: iconOverText === 0 };
        });
        // 显式写出每项的期望值(重叠类应为 false,其余应为 true),不靠键名前缀推断
        const EXPECT = { bubbleVsBlock: false, bubbleVsRow: false, blockVsRow: false, blockCoversAnchor: false, blockCoversSelection: false, blockInsideScroller: true, firstReachable: true, lastReachable: true, rowMenuOutsideScroll: true, rowsNotSquashed: true, noIconOverText: true };
        const bad = Object.entries(EXPECT).filter(([k, want]) => f[k] !== want).map(([k, want]) => `${k}(期望 ${want},实际 ${f[k]})`);
        if (bad.length) throw new Error(`编辑态浮层检查未通过 ${vp}: ${bad.join(", ")} ${JSON.stringify(f)}`);
      }
      // 文档类屏:原型右上角的实时读数必须等于真实布局值(否则用户对着原型看到的数字是错的)
      if (m["文字区"] || m["正文列"]) {
        const chk = await page.evaluate(() => {
          const s = document.querySelector(".screen.active"), info = document.getElementById("vp-info").textContent, dm = s.querySelector(".doc-main"), ed = s.querySelector(".ed");
          const g = (re) => { const x = info.match(re); return x ? +x[1] : null; };
          return { shownCol: g(/正文列 (\d+)px/), trueCol: dm ? dm.offsetWidth : null, shownTxt: g(/文字区 (\d+)px/), trueTxt: ed ? ed.offsetWidth : null };
        });
        if ((chk.shownCol === null) !== (chk.trueCol === null) || (chk.shownTxt === null) !== (chk.trueTxt === null) || (chk.shownCol !== null && chk.shownCol !== chk.trueCol) || (chk.shownTxt !== null && chk.shownTxt !== chk.trueTxt)) throw new Error(`实时读数与真实布局不符 ${name} ${vp}: ${JSON.stringify(chk)}`);
      }
      // ---- 新屏断言 ----
      // 侧栏(所有带侧栏的屏,优化后):「所有者」徽标与悬停操作区静止时不可见,悬停行才显示,且悬停前后标题宽度不变
      if (mode === "after" && name !== "login") {
        const sb = await page.evaluate(() => {
          const s = document.querySelector(".screen.active");
          // 只取"同时有徽标和悬停操作区"的文档行(不同屏的侧栏结构略有差异)
          const rows = [...s.querySelectorAll(".tree-row.doc")].filter((r) => r.querySelector(".role") && r.querySelector(".ops") && r.querySelector(".t"));
          if (!rows.length) return null;
          const r = rows[0];
          return { rows: rows.length, badgeIdle: getComputedStyle(r.querySelector(".role")).opacity, opsIdle: getComputedStyle(r.querySelector(".ops")).opacity, titleW: r.querySelector(".t").offsetWidth };
        });
        if (sb && (sb.badgeIdle !== "0" || sb.opsIdle !== "0")) throw new Error(`徽标/操作区在静止时应不可见: ${name} ${vp} ${JSON.stringify(sb)}`);
      }
      // 元素操作屏(优化后):每个元素的操作条都在该元素横向范围内;表格的列菜单在留白区内且不压表格
      if (name === "elements" && mode === "after") {
        const el = await page.evaluate(() => {
          const s = document.querySelector(".screen.active");
          const barsOutside = [...s.querySelectorAll(".el")].filter((e) => { const b = e.querySelector(".elbar"); if (!b) return false; return b.offsetLeft < -0.5 || b.offsetLeft + b.offsetWidth > e.offsetWidth + 0.5; }).length;
          const t = s.querySelector('.el[data-el="table"]'), col = t.querySelector(".cellmenu.col").getBoundingClientRect(), tbl = t.querySelector("table").getBoundingClientRect(), te = t.getBoundingClientRect(), bar = t.querySelector(".elbar").getBoundingClientRect();
          return { barsOutside, colInHeadroom: col.top >= te.top - 0.5 && col.bottom <= tbl.top + 1, barVsCol: bar.bottom > col.top + 0.5 && bar.top < col.bottom - 0.5, els: s.querySelectorAll(".el").length };
        });
        if (el.barsOutside || !el.colInHeadroom || el.barVsCol || el.els !== 10) throw new Error(`元素操作屏检查未通过 ${vp}: ${JSON.stringify(el)}`);
      }
      // 知识库(优化后):卡片不被摊薄(宽 ≥300),目录名不被截断
      if ((name === "kblist" || name === "kbhome") && mode === "after") {
        const kb = await page.evaluate(() => {
          const s = document.querySelector(".screen.active");
          const cards = [...s.querySelectorAll(".kbcard")].map((c) => c.offsetWidth);
          const dirsClipped = [...s.querySelectorAll(".kb-dir .t")].filter((t) => t.scrollWidth > t.clientWidth + 1).length;
          return { minCard: cards.length ? Math.min(...cards) : null, dirsClipped, overflow: s.scrollWidth > s.offsetWidth };
        });
        if ((kb.minCard !== null && kb.minCard < 300) || kb.dirsClipped || kb.overflow) throw new Error(`知识库页检查未通过 ${name} ${vp}: ${JSON.stringify(kb)}`);
      }
      // 导图页(优化后):节点操作条不与任何节点重叠
      if (name === "mind" && mode === "after") {
        const mm = await page.evaluate(() => {
          const s = document.querySelector(".screen.active"), svg = s.querySelector(".mm-svg");
          const bar = svg.querySelector(".mm-nodebar rect").getBBox();
          const hit = [...svg.querySelectorAll(".mmn")].filter((g) => { const r = g.querySelector("rect").getBBox(); return bar.x < r.x + r.width && r.x < bar.x + bar.width && bar.y < r.y + r.height && r.y < bar.y + bar.height; }).length;
          // 工具栏在 svg 之外(.mm-bar 是画布上方的独立容器),要从整屏范围找
          const groups = s.querySelectorAll(".mm-bar .mm-grp").length;
          return { overlappingNodes: hit, minimap: !!s.querySelector(".mm-minimap"), barBtns: s.querySelectorAll(".mm-bar .mb").length, groups };
        });
        if (mm.overlappingNodes || !mm.minimap || mm.barBtns < 15 || mm.groups < 5) throw new Error(`导图页检查未通过 ${vp}: ${JSON.stringify(mm)}`);
      }
      // 弹层屏(优化后):当前弹层有遮罩、标题只出现一次、宽高在画布内;Esc 可关闭
      if (name === "dialogs") {
        const open = await page.evaluate(() => [...document.querySelectorAll("#s-dialogs .overlay.is-on")].map((o) => o.dataset.dialog));
        if (open.length !== 1) throw new Error(`应恰好打开一个弹层: ${vp} → ${JSON.stringify(open)}`);
        const dl = await page.evaluate(() => { const o = document.querySelector("#s-dialogs .overlay.is-on"), d = o.querySelector(".dlg").getBoundingClientRect(), s = document.querySelector(".screen.active").getBoundingClientRect(); return { w: Math.round(d.width), h: Math.round(d.height), inside: d.left >= s.left && d.right <= s.right && d.top >= s.top && d.bottom <= s.bottom, titles: o.querySelectorAll(".dlg-h h3").length, x: !!o.querySelector(".dlg-x") }; });
        // 标题只出现一次 —— 仅对优化后断言(标题重复正是现状的问题)
        if (!dl.inside || !dl.x || (mode === "after" && dl.titles !== 1)) throw new Error(`弹层检查未通过 ${vp} ${mode}: ${JSON.stringify(dl)}`);
      }
      // 文档页(优化后):正文居中 + 评论对齐。在多个滚动位置上量,必须全程成立。
      if (name === "doc" && mode === "after" && cmt) {
        // 前面的"目录抽屉"断言会打开目录抽屉,而目录抽屉与评论抽屉互斥(打开目录会把评论关掉)。
        // 所以这里按循环变量把评论开关重新设回去,否则面板是隐藏的、量到的全是 0。
        await page.evaluate(() => { const t = document.getElementById("cmt-toggle"); if (!t.checked) { t.checked = true; t.dispatchEvent(new Event("change")); } });
        // 量之前先等布局稳定:面板必须可见、且宽度等于它的 CSS 宽度(刚切完视口时画布在重新缩放适配,
        // 这一帧读到的矩形可能还是上一帧的 —— 曾据此误报"面板跑到画布外 700px")。
        try {
          await page.waitForFunction(() => { const s = document.querySelector(".screen.active"), p = s?.querySelector(".comments"); return !!p && p.offsetWidth > 100 && !p.classList.contains("is-closed"); }, null, { timeout: 3000 });
        } catch (e) {
          const st = await page.evaluate(() => { const s = document.querySelector(".screen.active"), p = s?.querySelector(".comments"), t = document.getElementById("cmt-toggle"); return { active: s?.dataset.name, hasPanel: !!p, panelCls: p?.className, display: p ? getComputedStyle(p).display : null, w: p?.offsetWidth, toggleChecked: t.checked, toggleDisabled: t.disabled, bodyCls: document.body.className, vp: document.getElementById("vp").value }; });
          throw new Error(`评论面板未进入可量测状态 ${name} ${vp} ${mode} cmt=${cmt}: ${JSON.stringify(st)}`);
        }
        const align = await page.evaluate(async () => {
          const s = document.querySelector(".screen.active"), sc = s.querySelector(".doc-scroll"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const W = s.offsetWidth, mainL = s.querySelector(".sidebar").getBoundingClientRect().right - s.getBoundingClientRect().x;
          const panel = s.querySelector(".comments"), sticky = getComputedStyle(panel).position === "sticky";
          const rows = [];
          for (const y of [0, 250, 500, 750, 1000, 1250, 1500]) {
            sc.scrollTop = y; await wait(120); await new Promise((r) => requestAnimationFrame(r)); await wait(60);
            const o = s.getBoundingClientRect(), sb = sc.getBoundingClientRect(), pb = panel.getBoundingClientRect(), ed = s.querySelector(".ed").getBoundingClientRect(), art = s.querySelector(".article").getBoundingClientRect();
            const cards = [...s.querySelectorAll(".cmt[data-cmt]")].map((c) => ({ c, cb: c.getBoundingClientRect() }));
            // "自由"的卡:没有被前一张卡挤下去(目标位置就是锚点位置)
            let prevBottom = -Infinity; const pairs = [];
            for (const { c, cb } of cards) {
              const a = s.querySelector('.cmt-a[data-cmt="' + c.dataset.cmt + '"]'), ab = a.getBoundingClientRect();
              const inPanel = cb.bottom > pb.top + 2 && cb.top < pb.bottom - 2, free = (ab.top - 4) >= prevBottom + 8 - 1;
              prevBottom = cb.bottom;
              if (inPanel && free) pairs.push({ id: c.dataset.cmt, dy: Math.round(cb.top - ab.top) });
            }
            rows.push({ bodyOffset: Math.round(ed.x - o.x + ed.width / 2 - (mainL + (W - mainL) / 2)), panelInView: pb.top >= sb.top - 1 && pb.bottom <= sb.bottom + 1, badDy: pairs.filter((p) => Math.abs(p.dy) > 8).map((p) => p.id + ":" + p.dy), lines: s.querySelectorAll(".cmt-lines path").length, overlaps: cards.some((x, i) => i > 0 && x.cb.top < cards[i - 1].cb.bottom - 1), gap: Math.round(pb.x - art.right), panelRight: Math.round(pb.right - o.x), cardsStatic: getComputedStyle(cards[0].c).position === "static" });
          }
          sc.scrollTop = 0;
          return { sticky, rows, W };
        });
        // 抽屉形态下评论是**浮层**,盖在正文上是预期的(窄屏放不下才收成抽屉);所以只要求它贴主区右缘、在主区内、
        // 卡片回到文档流、不画引线。"不盖住正文"只对并排形态成立。
        // 卡片与锚点的对齐(dadDy)只对并排形态成立;抽屉是独立浮层,不跟正文对齐,也不应该。
        const f = align.rows.filter((r) => Math.abs(r.bodyOffset) > 1 || !r.panelInView || (align.sticky && r.badDy.length) || r.overlaps || r.panelRight > align.W
          || (align.sticky ? (r.lines === 0 && align.rows.indexOf(r) === 0) || r.gap < 20 : !r.cardsStatic || r.lines !== 0 || r.panelRight < align.W - 20));
        if (!align.sticky && !f.length) {
          // 评论抽屉:滚动时固定不动(定位基准在滚动容器之外)
          const stays = await page.evaluate(async () => { const s = document.querySelector(".screen.active"), p = s.querySelector(".comments"), y0 = p.getBoundingClientRect().top; s.querySelector(".doc-scroll").scrollTop = 500; await new Promise((r) => setTimeout(r, 150)); const y1 = p.getBoundingClientRect().top; s.querySelector(".doc-scroll").scrollTop = 0; return Math.round(y0) === Math.round(y1); });
          if (!stays) f.push({ drawerMovesOnScroll: true });
        }
        if (f.length) throw new Error(`正文居中 / 评论对齐未通过 ${vp}: ${JSON.stringify(f.slice(0, 3))}`);
      }
      // 文内目录块 [TOC]:优化后可见(有层级、有当前章节),现状不可见(只有说明框)
      if (name === "doc") {
        const t = await page.evaluate(() => { const s = document.querySelector(".screen.active"), nav = s.querySelector(".tocblk.in-doc"), note = s.querySelector(".toc-empty-note"); return { navVisible: getComputedStyle(nav).display !== "none" && nav.offsetHeight > 40, navItems: nav.querySelectorAll(".ti").length, levels: new Set([...nav.querySelectorAll(".ti")].map((a) => (a.className.match(/l\d/) || ["l1"])[0])).size, hasCurrent: !!nav.querySelector(".ti.cur"), noteVisible: getComputedStyle(note).display !== "none" }; });
        const want = mode === "after" ? t.navVisible && t.navItems >= 10 && t.levels === 3 && t.hasCurrent && !t.noteVisible : !t.navVisible && t.noteVisible;
        if (!want) throw new Error(`文内目录块状态不对 ${vp} ${mode}: ${JSON.stringify(t)}`);
      }
      // 导图页:优化后默认 100%(先折叠到前 3 层再适应),有展开层数控件、折叠角标、小地图;现状是 9%
      if (name === "mind" && mode === "after") {
        const mm = await page.evaluate(() => { const s = document.querySelector(".screen.active"); return { zoom: s.querySelector(".mm-zoom").textContent.trim(), levelCtl: !!s.querySelector(".mm-bar select"), levelOptions: s.querySelectorAll(".mm-bar select option").length, foldBadges: s.querySelectorAll(".mmn circle").length, minimap: !!s.querySelector(".mm-minimap"), scale: getComputedStyle(s.querySelector(".mm-svg")).transform }; });
        if (mm.zoom !== "100%" || !mm.levelCtl || mm.levelOptions < 4 || mm.foldBadges < 3 || !mm.minimap || mm.scale !== "none") throw new Error(`导图默认状态不对 ${vp}: ${JSON.stringify(mm)}`);
      }
      // 每张图一行(弹层屏两个弹层各一行)
      for (const sh of shots) {
        rows.push({ screen: name, vp, mode: mode + (cmt ? "+评论" : ""), ...(sh.dlg ? { dialog: sh.dlg } : {}), ...m });
        console.log("shot", sh.out);
      }
    }
  }
}

await browser.close();

if (errors.length) {
  console.log("\n✗ 页面错误:");
  for (const e of errors) console.log("  - " + e);
  process.exit(1);
}
console.log("\n✓ 无页面错误、无控制台报错\n");
import("node:fs").then(({ writeFileSync }) => writeFileSync(path.join(dir, "shots", "measure.json"), JSON.stringify(rows, null, 1)));
console.log("measure.json written");
