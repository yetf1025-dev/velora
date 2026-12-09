// 拼接 parts/ → mockup.html,并做校验。用法:node build.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const rd = (f) => readFileSync(path.join(dir, "parts", f), "utf8");

const topbar = rd("10-topbar.html").trim();
const sidebar = rd("11-sidebar.html").trim();
// 侧栏里的文档行菜单(#rowmenu 及其高亮底)只在编辑态演示,其它屏剥掉
const stripRowMenu = (h) => h.replace(/  <!-- ROWMENU-START -->\n[\s\S]*?  <!-- ROWMENU-END -->\n/, "");
const inject = (s) => {
  const withMenu = s.includes('data-name="edit"');
  return s.replaceAll("{{TOPBAR}}", topbar).replaceAll("{{SIDEBAR}}", withMenu ? sidebar : stripRowMenu(sidebar));
};

const order = [
  "02-head.html",
  "00-symbols-base.svg",
  "01-symbols-extra.svg",
  "02-symbols-elements.svg",
  "03-shell-open.html",
  "20-home.html",
  "21-login.html",
  "22-doc.html",
  "23-edit.html",
  "24-rev.html",
  "30-elements-a.html",
  "31-elements-b.html",
  "40-kb-detail.html",
  "41-kb-list.html",
  "50-mindmap.html",
  "60-dialogs.html",
  "90-tail.html",
];
let html = order.map((f) => inject(rd(f))).join("\n").replaceAll("<!--SPLIT-->", "");

// ---- 校验 ----
const problems = [];

// 1) 占位符残留
if (/\{\{[A-Z]+\}\}/.test(html)) problems.push("占位符未替换: " + html.match(/\{\{[A-Z]+\}\}/g).join(","));

// 2) 垃圾字符(上一版写入损坏时出现过的标记)
for (const bad of ["生成失败", "aside generation", "</bsutton>", "<toggle>", "<screen class", 'fill="currency"', 'stroke="currency"', "hoverable"]) {
  if (html.includes(bad)) problems.push("垃圾字符: " + bad);
}

// 3) HTML 标签平衡(忽略 void 元素与 svg 自闭合)
// 先把 <script> 内容挖空:脚本里的 "<" 与 "</script>" 字面量会干扰标签扫描
let markup = html;
{
  let from = 0, guard = 0;
  while (guard++ < 50) {
    const s = markup.indexOf("<script>", from);
    if (s < 0) break;
    const e = markup.indexOf("</script>", s);
    if (e < 0) { problems.push("<script> 未闭合"); break; }
    markup = markup.slice(0, s + 8) + markup.slice(e);
    from = s + 8;
  }
}
const voids = new Set(["meta", "link", "br", "hr", "img", "input"]);
const stack = [];
const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g;
const lineOf = (i) => markup.slice(0, i).split("\n").length;
let m;
while ((m = tagRe.exec(markup))) {
  const [full, name, selfClose] = m;
  const isClose = full.startsWith("</");
  const n = name.toLowerCase();
  if (voids.has(n) || selfClose) continue;
  if (!isClose) stack.push({ n, line: lineOf(m.index) });
  else {
    const top = stack.pop();
    if (!top) problems.push(`第 ${lineOf(m.index)} 行: 多余的闭合标签 </${n}>`);
    else if (top.n !== n) problems.push(`第 ${lineOf(m.index)} 行: </${n}> 与第 ${top.line} 行的 <${top.n}> 不匹配`);
  }
}
for (const s of stack) problems.push(`第 ${s.line} 行: <${s.n}> 未闭合`);

// 4) 图标引用完整性
const defined = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((x) => x[1]));
const used = new Map();
for (const u of html.matchAll(/<use href="#([^"]+)"/g)) used.set(u[1], (used.get(u[1]) || 0) + 1);
for (const id of used.keys()) if (!defined.has(id)) problems.push("引用了不存在的图标: #" + id);
const unused = [...defined].filter((id) => !used.has(id));
const dupIds = [...markup.matchAll(/ id="([^"]+)"/g)].map((x) => x[1]).filter((id, i, a) => a.indexOf(id) !== i);
if (dupIds.length) problems.push("重复的 HTML id: " + [...new Set(dupIds)].join(", "));

// 5) CSS 类引用(HTML 里用到但 CSS 里没定义的类,排除纯语义/状态类)
const css = readFileSync(path.join(dir, "mockup.css"), "utf8");
const skipCls = new Set(["active", "is-open", "on", "open", "closed", "cur", "doc", "down", "up", "scroll", "can-r", "can-l", "small", "is-hidden", "has-cmt", "danger", "rich", "raw", "always", "more", "st", "kb-side", "kb-main-col", "root", "b2", "is-on", "dlg-share", "sb", "copy", "box", "find", "grp", "tt", "t", "m", "v", "n", "c", "b", "x", "go", "hd", "bd", "lp", "cur", "arrow", "sub", "k", "em", "qt", "qi", "rt", "rp", "rm", "cm", "sep", "cnt", "lbl", "ico", "dot", "p", "ctx", "sig", "tabs", "title", "spacer", "vp", "diff"]);
const usedCls = new Set();
for (const c of markup.matchAll(/class="([^"]+)"/g)) c[1].split(/\s+/).filter(Boolean).forEach((k) => usedCls.add(k));
const missingCls = [...usedCls].filter((k) => !skipCls.has(k) && !new RegExp("\\." + k.replace(/-/g, "\\-") + "(?![\\w-])").test(css));
if (missingCls.length) problems.push("CSS 未定义的类(可能拼写不一致): " + missingCls.join(", "));

// 6) CSS 注释必须成对,且注释外不得残留裸露的说明文字(曾因注释里误写 "*/" 提前闭合而破坏后续规则)
{
  const cssRaw = readFileSync(path.join(dir, "mockup.css"), "utf8");
  if (cssRaw.count ? false : (cssRaw.match(/\/\*/g) || []).length !== (cssRaw.match(/\*\//g) || []).length) problems.push("CSS 注释不成对: /* 与 */ 数量不一致");
  const outside = cssRaw.replace(/\/\*[\s\S]*?\*\//g, "");
  // 注释外出现的 CJK 字符只允许在 content: "…" 里
  const stray = [...outside.matchAll(/[^{};]*[\u4e00-\u9fff]+[^{};]*/g)].map((m) => m[0].trim()).filter((t) => t && !/^content:/.test(t));
  if (stray.length) problems.push("CSS 注释外有裸露的说明文字(可能注释被提前闭合): " + stray.slice(0, 3).join(" | "));
}

// 7) 内嵌脚本必须是合法 JS(只做语法检查,不执行)。
//    说明文字里混进一个英文双引号就会截断字符串、让整个原型的脚本挂掉 —— 而标签/图标/CSS 检查全都发现不了。
{
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) problems.push("找不到内嵌 <script>");
  else {
    try { new Function(m[1]); }
    catch (e) { problems.push("内嵌脚本语法错误: " + e.message); }
  }
}

// 8) design.md:小节编号不得重复、同一级别内必须连续(搬移章节时曾把文档弄出重复段落)
{
  const md = readFileSync(path.join(dir, "design.md"), "utf8");
  const nums = [...md.matchAll(/^### (P\d)-(\d+)\b/gm)].map((m) => [m[1], +m[2]]);
  const seen = new Set();
  for (const [g, n] of nums) { const k = g + "-" + n; if (seen.has(k)) problems.push(`design.md 小节重复: ${k}`); seen.add(k); }
  for (const g of ["P0", "P1", "P2"]) {
    const seq = nums.filter((x) => x[0] === g).map((x) => x[1]);
    if (seq.some((n, i) => n !== i + 1)) problems.push(`design.md 小节编号不连续: ${g} → ${seq.join(",")}`);
  }
  const h2 = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  if (new Set(h2).size !== h2.length) problems.push("design.md 二级标题重复");
}

// 8) CSS 规则数量只增不减(防大段替换误删)。
//    2026-11-25 的事故:一次字符串替换的范围比预期大,删掉了约 200 行样式(登录页 / 编辑浮层 / 历史版本 /
//    目录按钮默认隐藏…)。"CSS 类齐全"照样通过 —— 每个类都还有别的规则。规则数是唯一能发现这种损失的信号。
//    基线存在 .css-rule-count;规则数比基线少就直接失败,并提示是哪一类少了。
{
  const cssRaw = readFileSync(path.join(dir, "mockup.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const count = (cssRaw.match(/\{/g) || []).length;                          // 每个 { 对应一条规则(或一个 @块)
  const groups = {
    "登录页": /\.login-brand|\.login-card|\.shot\b/, "编辑浮层": /\.bubble|\.blockmenu|\.rowmenu/,
    "历史版本": /\.rev\b|\.rev-[a-z]|\.dr\b/, "状态栏": /\.status\b|\.wctl/, "目录按钮默认隐藏": /\.docbar \.tocbtn\b/,
    "评论对齐": /\.cmt-a|\.cmt-mk|\.cmt-lines|\.cmt-no|\.cmt-foot/, "元素操作": /\.elbar|\.cellmenu|\.el\b/,
    "知识库": /\.kbcard|\.kb-hero|\.kb-dir/, "导图": /\.mm-bar|\.mb\b|\.mm-minimap/, "弹层": /\.dlg\b|\.dlg-h|\.tok-/,
    "侧栏": /\.tree-row|\.navitem|\.side-/, "文档三栏": /\.doc-wrap|\.doc-main|\.cmt-col/,
  };
  const base = path.join(dir, ".css-rule-count");
  const prev = existsSync(base) ? Number(readFileSync(base, "utf8").trim()) : null;
  if (prev !== null && count < prev) {
    const lost = Object.entries(groups).filter(([, re]) => !re.test(cssRaw)).map(([k]) => k);
    problems.push(`CSS 规则数从 ${prev} 减少到 ${count}(少了 ${prev - count} 条)—— 可能有大段样式被误删。` + (lost.length ? ` 已整组缺失: ${lost.join("、")}` : " 逐屏对照截图确认。"));
  }
}

// 9) 每个屏都必须有说明文字(NOTES)。少一个,切到那屏时脚本读 NOTES[x].tags 就会抛错。
{
  const names = [...html.matchAll(/<section class="screen"[^>]*data-name="([^"]+)"/g)].map((m) => m[1]);
  const script = (html.match(/<script>([\s\S]*?)<\/script>/) || ["", ""])[1];
  const notesBlock = (script.match(/var NOTES = \{([\s\S]*?)\n  \};/) || ["", ""])[1];
  const missing = names.filter((n) => !new RegExp("^\\s*" + n + ": \\{", "m").test(notesBlock));
  if (missing.length) problems.push("这些屏没有说明文字(NOTES): " + missing.join(", "));
}

// ---- 输出 ----
writeFileSync(path.join(dir, "mockup.html"), html);
console.log(`mockup.html: ${html.split("\n").length} 行, ${(html.length / 1024).toFixed(1)} KB`);
console.log(`图标: 定义 ${defined.size} / 引用 ${used.size} 种 ${[...used.values()].reduce((a, b) => a + b, 0)} 处` + (unused.length ? ` / 未使用 ${unused.length}: ${unused.join(",")}` : ""));
if (problems.length) {
  console.log("\n✗ 校验问题 " + problems.length + " 处:");
  for (const p of problems) console.log("  - " + p);
  process.exit(1);
} else {
  console.log("✓ 校验通过: 标签平衡、无占位符残留、无垃圾字符、图标引用完整、CSS 类齐全");
  // 记录当前 CSS 规则数作为基线:下次构建若比它少,直接失败(防大段替换误删样式)
  {
    const n = (readFileSync(path.join(dir, "mockup.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").match(/\{/g) || []).length;
    writeFileSync(path.join(dir, ".css-rule-count"), String(n) + "\n");
  }
}
