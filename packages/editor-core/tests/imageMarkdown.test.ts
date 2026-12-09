/**
 * 图片 / SVG 块的 Markdown 序列化回归。
 *
 * 线上事故(2026-11-25 实测):SvgNode 为了在解析时认领 `.svg` 引用,把 markdownTokenName
 * 设成了 "image"。但序列化时 tiptap-markdown 【先按 token 名查】、查到就用第一个 ——
 * svgBlock 的 priority 是 200,排在 image 前面,于是【所有】图片节点都被它序列化成
 * `![alt](src)`,title / width / height 全丢:
 *   - 带标题的图片,一保存标题就没了
 *   - 拖拽调整图片大小:拖的时候变了,保存后回到原尺寸(功能一直是无效的)
 *   - `.svg` 引用的标题同样丢
 *
 * 解析侧本来就有"不认领就谢绝"(parseMarkdown 返回 null),序列化侧没有对应的机制。
 */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { veloraBaseExtensions } from "../src";

function make(markdown: string): Editor {
  return new Editor({
    element: document.createElement("div"),
    extensions: veloraBaseExtensions(),
    content: markdown,
    contentType: "markdown",
  });
}

const firstPos = (ed: Editor, type: string): number => {
  let pos = -1;
  ed.state.doc.descendants((_n, p) => {
    if (pos < 0 && ed.state.doc.nodeAt(p)?.type.name === type) pos = p;
  });
  return pos;
};

/** 模拟"拖拽调整大小 / 编辑说明文字":改节点属性,不改结构 */
function setAttrs(ed: Editor, type: string, patch: Record<string, unknown>): void {
  const pos = firstPos(ed, type);
  expect(pos, `找不到 ${type} 节点`).toBeGreaterThan(-1);
  ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...ed.state.doc.nodeAt(pos)!.attrs, ...patch }));
}

describe("图片序列化:svgBlock 不再抢占 image", () => {
  it("带标题的图片:标题在往返后保留", () => {
    const ed = make('![示意图](/assets/a.png "图 1:架构总览")\n');
    expect(ed.state.doc.nodeAt(firstPos(ed, "image"))?.attrs.title).toBe("图 1:架构总览");
    expect(ed.getMarkdown()).toContain('![示意图](/assets/a.png "图 1:架构总览")');
  });

  it("【已知未解决】拖拽调整的尺寸目前存不进 Markdown", () => {
    // Markdown 图片语法没有尺寸字段;本项目的解析器不认 {width=…} 属性语法,也不把 HTML <img>
    // 解析成图片节点(见 2026-11-25 的探针)。所以线上的"拖拽调整图片大小"一直只是临时的:
    // 拖的时候变了,保存后回到原尺寸。要修得先定一种能往返的写法,牵涉桌面端 / 导出 / AI 写入,
    // 属于"往正文格式里加东西"的决定,尚未实施。
    // 这条用例守的是"现状":一旦定了写法并实施,这里会变红,提醒把断言改成"尺寸保留"。
    const ed = make("![](/assets/a.png)\n");
    setAttrs(ed, "image", { width: 400, height: 300 });
    expect(ed.getMarkdown()).not.toMatch(/400/);
  });

  it("改了 alt 也保留", () => {
    const ed = make("![旧说明](/assets/a.png)\n");
    setAttrs(ed, "image", { alt: "新说明" });
    expect(ed.getMarkdown()).toContain("![新说明](/assets/a.png)");
  });

  it("普通图片仍然解析成 image 节点(不被 svgBlock 认领)", () => {
    const ed = make("![](/assets/a.png)\n");
    expect(firstPos(ed, "image")).toBeGreaterThan(-1);
    expect(firstPos(ed, "svgBlock")).toBe(-1);
  });
});

describe("SVG 块序列化:行为不变", () => {
  it(".svg 文件引用仍然解析成 svgBlock,序列化保留 src 与 alt", () => {
    const ed = make("![架构图](/assets/diagram.svg)\n");
    expect(firstPos(ed, "svgBlock")).toBeGreaterThan(-1);
    expect(firstPos(ed, "image")).toBe(-1);
    expect(ed.getMarkdown()).toContain("![架构图](/assets/diagram.svg)");
  });

  it(".svg 引用带标题:标题也保留(以前同样被丢)", () => {
    const ed = make('![架构图](/assets/diagram.svg "系统架构")\n');
    expect(ed.getMarkdown()).toContain('"系统架构"');
  });

  it("内联 <svg> 块原样写回", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const ed = make(`${svg}\n`);
    expect(firstPos(ed, "svgBlock")).toBeGreaterThan(-1);
    expect(ed.getMarkdown()).toContain("<svg");
    expect(ed.getMarkdown()).toContain("</svg>");
  });

  it("同一篇文档里 SVG 引用和普通图片各归各的", () => {
    const ed = make('![](/assets/d.svg "图注")\n\n![普通](/assets/a.png "说明")\n');
    const md = ed.getMarkdown();
    expect(md).toContain('![](/assets/d.svg "图注")');
    expect(md).toContain('![普通](/assets/a.png "说明")');
  });
});

describe("认领边界:哪些算 SVG 引用", () => {
  it(".svg 结尾(可带 ?query 或 #fragment)才是 svgBlock", () => {
    for (const src of ["/assets/b.svg", "/assets/b.svg?x=1", "/assets/b.svg#frag"]) {
      const ed = make(`![](${src})\n`);
      expect(firstPos(ed, "svgBlock"), src).toBeGreaterThan(-1);
      expect(firstPos(ed, "image"), src).toBe(-1);
    }
  });

  it("文件名里带 .svg 但不是 .svg 结尾的,是普通图片", () => {
    // a.svg.png 是 PNG;x.svgify 是别的后缀。判断必须锚定结尾,不能"包含 .svg 就算"
    for (const src of ["/assets/a.svg.png", "/assets/x.svgify"]) {
      const ed = make(`![](${src})\n`);
      expect(firstPos(ed, "image"), src).toBeGreaterThan(-1);
      expect(firstPos(ed, "svgBlock"), src).toBe(-1);
    }
  });

  it("image 节点的 src 被改成 .svg:写出的是带 title 的图片语法", () => {
    // 序列化 image 节点时落到的是 svgBlock 的 renderMarkdown(按 token 名查的第一个),
    // 这里守的是它对 image 节点也写完整语法,不是只写 `![alt](src)`
    const ed = make("![](/assets/a.png)\n");
    setAttrs(ed, "image", { src: "/assets/now.svg", title: "T" });
    expect(ed.getMarkdown()).toContain('![](/assets/now.svg "T")');
  });
});

describe("特殊字符:写了还能原样读回来", () => {
  const roundTripAttrs = (md: string): Record<string, unknown> => {
    const once = make(md).getMarkdown();
    const twice = make(once);
    const attrs = twice.state.doc.nodeAt(firstPos(twice, "image"))?.attrs ?? {};
    return { ...attrs, __stable: twice.getMarkdown() === once };
  };

  it("alt 里有方括号", () => {
    const r = roundTripAttrs("![a[b]c](/assets/a.png)\n");
    expect(r.alt).toBe("a[b]c");
    expect(r.__stable, "第二次往返结果变了").toBe(true);
  });

  it("alt 里的方括号必须转义:不成对 / 嵌套的括号不转义就会破坏图片语法", () => {
    // 这些 alt 直接写进 ![...] 的话:成对的没事;只有闭括号、两层嵌套会让整张图退化成文字,
    // 闭括号后紧跟 ]( 会把 src 截断。所以序列化时必须转义 —— 改节点属性再保存,读回来要原样
    const alts = ["ab]c", "ab](x", "a[b[c]d]e", "[开头", "结尾]"];
    for (const alt of alts) {
      const ed = make("![](/assets/a.png)\n");
      setAttrs(ed, "image", { alt });
      const md = ed.getMarkdown();
      // 写出去的必须是图片语法(转义后的括号),不是退化成文字
      const again = make(md);
      const node = again.state.doc.nodeAt(firstPos(again, "image"));
      expect(node, `alt=${JSON.stringify(alt)} 保存后不是图片节点了:${JSON.stringify(md.trim())}`).toBeTruthy();
      expect(node?.attrs.alt, `alt=${JSON.stringify(alt)}`).toBe(alt);
      expect(node?.attrs.src).toBe("/assets/a.png");
    }
  });

  it("title 里有双引号", () => {
    const r = roundTripAttrs('![](/assets/a.png "说\\"明")\n');
    expect(r.title).toBe('说"明');
    expect(r.__stable).toBe(true);
  });

  it("alt / title 里有反斜杠", () => {
    // 输入里是一个反斜杠(JS 字符串写作 \\);读回来应该还是那一个
    const r = roundTripAttrs('![C:\\路径](/assets/a.png "a\\b")\n');
    expect(r.alt).toBe("C:\\路径");
    expect(r.title).toBe("a\\b");
    expect(r.__stable, "第二次往返结果变了").toBe(true);
  });

  it("href 里有空格和括号:用尖括号包起来", () => {
    const r = roundTripAttrs("![](</assets/my pic (1).png>)\n");
    expect(r.src).toBe("/assets/my pic (1).png");
    expect(r.__stable).toBe(true);
  });

  it("没标题、没特殊字符的图片:写出来和原来一样,不多不少", () => {
    expect(make("![](/assets/a.png)\n").getMarkdown().trim()).toBe("![](/assets/a.png)");
    expect(make("![示意图](/assets/a.png)\n").getMarkdown().trim()).toBe("![示意图](/assets/a.png)");
  });

  it("反复保存不会漂移:alt / title 里的反斜杠、下划线不翻倍", () => {
    // 解析器对 alt 里的反斜杠是【原样保留】的(不把 \\ 还原成 \)。
    // 序列化时如果"好心"把反斜杠转义成 \\,每次保存就翻一倍:
    //   C:\路径 → C:\\路径 → C:\\\\路径 …  (这个回归是我加转义时亲手引入的,被往返测试抓到)
    const samples = [
      String.raw`![C:\路径](/assets/a.png)`,
      String.raw`![C:\\路径](/assets/a.png)`,
      String.raw`![a_b *c*](/assets/a.png)`,
      String.raw`![](/assets/a.png "a\b")`,
    ];
    for (const src of samples) {
      let md = src;
      const seen = new Set<string>();
      for (let i = 0; i < 4; i++) {
        const ed = make(`${md}\n`);
        const attrs = ed.state.doc.nodeAt(firstPos(ed, "image"))?.attrs ?? {};
        seen.add(`${attrs.alt}\u0000${attrs.title}`);
        md = ed.getMarkdown().trim();
      }
      expect(seen.size, `${src} 在多次保存后发生了变化: ${[...seen].join(" / ")}`).toBe(1);
    }
  });
});
