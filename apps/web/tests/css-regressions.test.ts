/**
 * CSS 回归守卫 —— 守「选择器写错,样式静默失效」这类 bug。
 *
 * 这类 bug 类型检查、构建、组件测试全都发现不了:规则本身合法,只是永远匹配不到。
 * 线上实例:超宽表格的横向滚动条一直不出现(`.velora-editor .ProseMirror .tableWrapper`),
 * 因为 `.velora-editor` 与 `.ProseMirror` 是同一个元素,选择器却要求前者是后者的祖先。
 *
 * 做法:读真实 CSS 文本,在真实 DOM 结构上求值(happy-dom 的 matches() 支持后代组合器)。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

// vitest 以包根为 cwd(apps/web)
const ROOT = process.cwd();
const editorCss = readFileSync(join(ROOT, "../../packages/editor-core/src/editor.css"), "utf8");
const webCss = readFileSync(join(ROOT, "src/web.css"), "utf8");

/** 去掉注释:注释里引用别的选择器很常见(说明"为什么不能这么写"),不能当成规则 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** 从 CSS 文本里取出某个选择器对应的声明块(按选择器原文精确匹配整条规则) */
function declarationOf(css: string, selector: string): string {
  // 逐条规则扫描:selector 后紧跟 " {" 的才算,避免 ".a .b" 误中 ".xa .b"
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\})\\s*(${escaped})\\s*\\{([^}]*)\\}`, "m");
  const m = re.exec(stripComments(css));
  return m ? m[2] : "";
}

/** 列出 CSS 文本里所有规则的选择器(每个都对应一个真实的声明块) */
function selectorsOf(css: string): string[] {
  const body = stripComments(css);
  return (body.match(/([^{}]+?)\s*\{/g) ?? []).map((r) => r.replace(/\s*\{$/, "").trim());
}

/** 建一个带指定 HTML 的文档,返回 body(happy-dom 的 body 类型) */
function dom(html: string): HTMLElement {
  const w = new Window();
  w.document.body.innerHTML = html;
  return w.document.body as unknown as HTMLElement;
}

describe("editor.css 选择器能匹配真实 DOM", () => {
  // editorProps.attributes.class 产出 class="tiptap ProseMirror velora-editor"(同一元素);
  // TableKit renderWrapper 在它里面包一层 .tableWrapper
  const EDITOR_DOM = `<div class="tiptap ProseMirror velora-editor"><div class="tableWrapper"><table><tbody><tr><td>x</td></tr></tbody></table></div></div>`;

  it("表格滚动规则的选择器命中 tableWrapper(velora-editor 与 ProseMirror 是同一元素)", () => {
    const wrap = dom(EDITOR_DOM).querySelector(".tableWrapper") as HTMLElement;
    const decl = declarationOf(editorCss, ".velora-editor .tableWrapper");
    expect(decl, "找不到规则 .velora-editor .tableWrapper").toMatch(/overflow-x:\s*auto/);
    expect(wrap.matches(".velora-editor .tableWrapper")).toBe(true);
  });

  it("不再有规则要求 velora-editor 是 ProseMirror 的祖先", () => {
    // 只看规则本身(declarationOf 要求选择器后紧跟 "{"),注释里引用旧选择器不算
    expect(
      declarationOf(editorCss, ".velora-editor .ProseMirror .tableWrapper"),
      "规则 .velora-editor .ProseMirror .tableWrapper 又回来了:它永远匹配不到",
    ).toBe("");
  });

  it("通用守卫:没有任何规则要求 velora-editor 是 ProseMirror 的祖先", () => {
    // 这类错误的通式是 ".velora-editor .ProseMirror …";逐条规则检查,防换个元素名再犯
    const offenders = selectorsOf(editorCss).filter((sel) => /\.velora-editor\s+\.ProseMirror\b/.test(sel));
    expect(offenders, "这些规则永远匹配不到(两个 class 在同一个元素上)").toEqual([]);
  });

  it("守卫自检:把一条这样的规则塞进去,守卫必须报出来", () => {
    // 没有这一条,上面那条守卫即使失效(正则写错)也会一直是绿的
    const poisoned = `${editorCss}\n.velora-editor .ProseMirror p { color: red; }\n`;
    const offenders = selectorsOf(poisoned).filter((sel) => /\.velora-editor\s+\.ProseMirror\b/.test(sel));
    expect(offenders).toEqual([".velora-editor .ProseMirror p"]);
  });
});

describe("web.css 里的原生控件被重置", () => {
  it("「下载桌面端」按钮没有浏览器原生边框(规则按 <a> 写,实际是 <button>)", () => {
    const decl = declarationOf(webCss, ".w-side-dl");
    expect(decl).toMatch(/border:\s*0/);
    expect(decl).toMatch(/font:\s*inherit/);
    expect(decl).toMatch(/text-align:\s*left/);
  });
});

describe("侧栏文档行的行尾区(徽标 + 收藏 + ⋯)", () => {
  // 行尾区的几条不变量,每一条都对应一次线上或实施中出过的问题:
  //   ① 不占布局 —— 用 display 切换的话,悬停时突然占掉 48px,标题瞬间变窄(线上实测每一行都跳)
  //   ② 徽标在行尾区【里面】—— 各自绝对定位再对齐,徽标与按钮之间会露出一截标题
  //   ③ 角色徽标静止时不可见 —— 「我的文档」里"所有者"是零信息量,却占掉 33px
  //   ④ 遮罩在行尾区的伪元素上、平时透明 —— 常显的话静止时标题会莫名提前淡出一截
  const opsDecl = declarationOf(webCss, ".w-side-doc-ops");

  it("① 行尾区绝对定位,不占布局;不再用 display 切换", () => {
    expect(opsDecl).toMatch(/position:\s*absolute/);
    // 规则里出现 display:none 就回到了老问题(悬停时突然占位)
    expect(opsDecl).not.toMatch(/display:\s*none/);
  });

  it("② 源码里徽标在行尾区里面(DocListPanel.docRow)", () => {
    const src = readFileSync(join(ROOT, "src/pages/DocListPanel.tsx"), "utf8");
    // 取 docRow 里 <span className="w-side-doc-ops"> … </span> 这一段
    const open = src.indexOf('<span className="w-side-doc-ops">');
    expect(open, "找不到行尾区").toBeGreaterThan(-1);
    const close = src.indexOf("</span>", src.indexOf('className="w-side-doc-more"', open));
    const opsBlock = src.slice(open, close);
    expect(opsBlock, "徽标不在行尾区里面").toMatch(/<span className=\{`m \$\{meta != null \? "m-time" : "m-role"\}`\}/);
    // 徽标必须在星标之前(它是行尾区的第一个子元素,遮罩才从它左缘起)
    expect(opsBlock.indexOf('className={`m ')).toBeLessThan(opsBlock.indexOf('className={`w-side-doc-star'));
  });

  it("③ 角色徽标静止时不可见,悬停 / 键盘聚焦才出现", () => {
    expect(declarationOf(webCss, ".w-side-doc .m-role")).toMatch(/opacity:\s*0/);
    // 让它出现的规则必须同时覆盖 :hover 和 :focus-within(键盘用户没有 hover)
    const showRole = stripComments(webCss).match(/[^{}]*\.m-role[^{}]*\{[^{}]*opacity:\s*1[^{}]*\}/g) ?? [];
    const selectors = showRole.map((r) => r.slice(0, r.indexOf("{")).trim()).join("\n");
    expect(selectors).toMatch(/:hover/);
    expect(selectors).toMatch(/:focus-within/);
  });

  /** 所有"让某个东西出现"(声明里 opacity: 1)的选择器,逐个返回。
   *  一条规则可以有多个选择器共用一个声明块。要确认什么,由各条断言自己在这份清单里找 */
  function revealSelectors(): string[] {
    const rules = stripComments(webCss).match(/([^{}]+)\{([^{}]*)\}/g) ?? [];
    const out: string[] = [];
    for (const r of rules) {
      if (!/opacity:\s*1/.test(r.slice(r.indexOf("{")))) continue;
      for (const sel of r.slice(0, r.indexOf("{")).split(",")) if (sel.trim()) out.push(sel.trim());
    }
    return out;
  }

  /** 选择器"作用在谁身上":最后一个复合段。`:has(...)` 是它自带的条件,不算进去;
   *  `::before` 保留 —— "让元素出现"和"让它的遮罩出现"是两件事。
   *  `.a:hover > .b .c:has(.d)::before` → `.c::before` */
  function subjectOf(selector: string): string {
    const last = selector.trim().split(/\s+(?![^(]*\))/).pop() ?? "";
    return last.replace(/:has\([^)]*\)/g, "");
  }

  const dependsOnInteraction = (sel: string): boolean => /:hover|:focus-within/.test(sel);
  const MASK = ".w-side-doc-ops::before";
  const maskReveals = revealSelectors().filter((s) => subjectOf(s) === MASK);

  it("④ 遮罩在行尾区的 ::before 上,默认透明;有看得见的内容时才出现", () => {
    expect(declarationOf(webCss, ".w-side-doc-ops::before")).toMatch(/opacity:\s*0/);
    // 行尾区自己不再带底色(底色在 ::before 上)
    expect(opsDecl).not.toMatch(/background/);
    // 遮罩必须同时跟随 悬停 和 键盘聚焦:徽标和按钮在这两种情况下都会出现,
    // 遮罩只跟 hover 的话,键盘用户的徽标会压在标题文字上
    expect(maskReveals.length, "找不到让遮罩出现的规则").toBeGreaterThan(0);
    expect(maskReveals.some((s) => /:hover/.test(s)), "遮罩没有跟随 :hover").toBe(true);
    expect(maskReveals.some((s) => /:focus-within/.test(s)), "遮罩没有跟随 :focus-within").toBe(true);
  });

  it("「最近」的打开时间是常显的(它不是角色,有信息量)", () => {
    // .m-time 不能被写成 opacity: 0
    expect(declarationOf(webCss, ".w-side-doc .m-time")).not.toMatch(/opacity:\s*0/);
    // 常显 → 行尾区的遮罩要为它出现(否则时间会压在标题文字上)
    expect(maskReveals.some((s) => /:has\(\.m-time\)/.test(s)), "行里有「最近」时间时遮罩没有出现").toBe(true);
  });

  it("已收藏的星标常显(不靠悬停就能看出哪些文档收藏了)", () => {
    // 必须有一个选择器,不依赖 :hover / :focus-within,作用在"已收藏的星标"上。
    // 必须按"作用在谁身上"判断:遮罩规则 `.ops:has(.star.on)::before` 的文本里也含 .star.on,
    // 按"文本包含"找的话,真正的星标规则被删掉后它会被误当成满足
    const unconditional = revealSelectors().filter((s) => !dependsOnInteraction(s) && subjectOf(s) === ".w-side-doc-star.on");
    expect(unconditional, "找不到让已收藏星标常显的规则").toEqual([".w-side-doc-star.on"]);
    // 常显 → 遮罩也要为它出现
    expect(maskReveals.some((s) => /:has\(\.w-side-doc-star\.on\)/.test(s)), "已收藏时遮罩没有出现").toBe(true);
  });

  it("守卫自检:退回老写法时,上面的守卫必须报出来", () => {
    // ① display:none
    expect(`${opsDecl} display: none;`).toMatch(/display:\s*none/);
    // ② 徽标挪到行尾区外面
    const moved = '<span className={`m ${meta != null ? "m-time" : "m-role"`}>…</span><span className="w-side-doc-ops"><button className="w-side-doc-star"';
    const open = moved.indexOf('<span className="w-side-doc-ops">');
    expect(moved.slice(open)).not.toMatch(/<span className=\{`m \$\{meta != null \? "m-time" : "m-role"\}`\}/);
    // ③ 角色徽标常显
    expect("opacity: 1;").not.toMatch(/opacity:\s*0/);
  });
});

describe("独立导图页:铺满高度链不断(2026-11-27 线上空白事故)", () => {
  /* 事故形态:正文定位容器 .w-content-wrap 改成 block 后,导图页高度只剩工具栏 47px,
     simple-mind-map 报「容器元素el的宽高不能为0」,整页空白,428 个主题一个都看不见。
     原因:链上每一层都只写 flex:1 —— flex 项在 block 父级里失效,高度由内容决定,
     而内容(画布)又靠父级高度,互相等成 0。
     所以守卫的不是"某条规则存在",而是"声明了 flex:1 的那一层,父级必须是 flex 容器"。 */
  const decl = (sel: string) => declarationOf(webCss, sel);
  const isFlexColumn = (sel: string) => /display:\s*flex/.test(decl(sel)) && /flex-direction:\s*column/.test(decl(sel));

  it(".w-content-wrap 在导图页是 flex 纵向容器(.w-doc-main 的 flex:1 依赖它)", () => {
    expect(decl(".is-mindpage .w-doc-main"), "找不到 .is-mindpage .w-doc-main 的 flex 拉伸规则").toMatch(/flex:\s*1/);
    expect(isFlexColumn(".is-mindpage .w-content-wrap")).toBe(true);
  });

  it("铺满链上每层父级都是 flex 纵向容器,最后一层画布拿到 flex:1", () => {
    expect(isFlexColumn(".w-doc-root.is-mindpage .w-doc-scroll")).toBe(true);
    expect(isFlexColumn(".is-mindpage .w-article")).toBe(true);
    expect(decl(".is-mindpage .w-article > .vl-mm-page")).toMatch(/flex:\s*1/);
  });
});
