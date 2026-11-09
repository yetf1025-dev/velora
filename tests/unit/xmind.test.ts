import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  exportXmind,
  importXmind,
  mindDocToXmindSheets,
  xmindSheetsToMindDoc,
} from "../../packages/editor-core/src/extensions/mindmap/xmind";
import {
  countNodes,
  defaultMindDoc,
  mindDocToHtml,
  mindDocToOutline,
  parseMindSource,
  serializeMindDoc,
  ensureUids,
  findMindNode,
  standaloneMindMarkdown,
  standaloneMindSource,
  type MindNode,
} from "../../packages/editor-core/src/extensions/mindmap/model";
import {
  parseMarkdownStandalone,
  serializeMarkdownStandalone,
} from "../../packages/editor-core/src/markdown";

const FIXTURE = resolve(__dirname, "../fixtures/xmind/idmv5-s3-tiering.xmind");
const bytes = (): Uint8Array => new Uint8Array(readFileSync(FIXTURE));

function walk(n: MindNode, fn: (n: MindNode) => void): void {
  fn(n);
  n.children.forEach((c) => walk(c, fn));
}

type T = Record<string, unknown> & { children?: { attached?: T[] } };
function walkTopic(t: T, fn: (t: T) => void): void {
  fn(t);
  (t.children?.attached ?? []).forEach((c) => walkTopic(c, fn));
}

describe("XMind 导入", () => {
  it("真实文件:节点/标记/折叠/备注/布局/左右分布", async () => {
    const doc = await importXmind(bytes());
    expect(countNodes(doc.root)).toBe(428);
    expect(doc.layout).toBe("mindMap");
    let icons = 0;
    let folded = 0;
    let notes = 0;
    walk(doc.root, (n) => {
      icons += n.data.icon?.length ?? 0;
      if (n.data.expand === false) folded += 1;
      if (n.data.note) notes += 1;
    });
    expect(icons).toBe(18);
    // 打开即全折叠:除根与叶子外全部收起,由使用者逐级展开
    const inner = doc.root.children.filter((c) => c.children.length > 0);
    expect(inner.length).toBeGreaterThan(0);
    expect(inner.every((c) => c.data.expand === false)).toBe(true);
    expect(doc.root.data.expand).not.toBe(false);
    expect(notes).toBe(5);
    const dirs = doc.root.children.map((c) => c.data.dir);
    expect(dirs.slice(0, 3)).toEqual(["right", "right", "right"]);
    expect(dirs.slice(3).every((d) => d === "left")).toBe(true);
    expect(doc.root.data.uid).toBe("b9aa22deba98b3b20c7ac8aca2");
    expect(doc.xmind?.sheet.theme).toBeTruthy();
  });

  it("MindDoc JSON 往返无损", async () => {
    const doc = await importXmind(bytes());
    const again = parseMindSource(serializeMindDoc(doc));
    expect(again).toEqual(doc);
  });
});

describe("XMind 导出(补丁式)", () => {
  it("未修改:content.json 拓扑字段与原文件一致(branch 除外——导入即全折叠是既定语义)", async () => {
    const original = JSON.parse(
      await (await JSZip.loadAsync(bytes())).file("content.json")!.async("string"),
    ) as T[];
    const doc = await importXmind(bytes());
    const sheets = mindDocToXmindSheets(doc) as unknown as T[];
    // branch(折叠态)被有意改写为「全折叠」,不参与一致性比对
    const pick = (t: T): unknown[] => {
      const out: unknown[] = [];
      walkTopic(t, (x) =>
        out.push([x.id, x.title, x.markers, x.notes, x.attributedTitle, x.customWidth, x.style]),
      );
      return out;
    };
    expect(pick(sheets[0].rootTopic as T)).toEqual(pick(original[0].rootTopic as T));
    expect((sheets[0].rootTopic as T).structureClass).toBe("org.xmind.ui.map.unbalanced");
    expect((sheets[0].rootTopic as T).extensions).toEqual((original[0].rootTopic as T).extensions);
    expect(sheets[0].theme).toEqual(original[0].theme);
    // 有子节点的非根 topic 一律 branch=folded(打开即全折叠,所见即所存)
    let inner = 0;
    let folded = 0;
    walkTopic(sheets[0].rootTopic as T, (x) => {
      const kids = x.children?.attached ?? [];
      if (kids.length > 0 && x !== (sheets[0].rootTopic as T)) {
        inner += 1;
        if (x.branch === "folded") folded += 1;
      }
    });
    expect(inner).toBeGreaterThan(0);
    expect(folded).toBe(inner);
  });

  it("修改后:改名丢弃过期富文本,备注/标记/折叠/左右分布写回", async () => {
    const doc = await importXmind(bytes());
    const withAttr = (() => {
      let hit: MindNode | null = null;
      walk(doc.root, (n) => {
        if (!hit && n.data.xm?.attributedTitle) hit = n;
      });
      return hit as unknown as MindNode;
    })();
    withAttr.data.text = "改过的标题";
    withAttr.data.note = "新备注";
    withAttr.data.icon = ["xmind_priority-1"];
    const first = doc.root.children[0];
    expect(first.data.expand).toBe(false);
    // 展开该分支后导出:不应再写 folded
    first.data.expand = true;
    // 把一个右侧分支挪到左侧
    first.data.dir = "left";
    doc.root.children.push({ data: { text: "新分支", dir: "right" }, children: [] });

    const out = await exportXmind(doc, { base: bytes() });
    const rawSheets = JSON.parse(
      await (await JSZip.loadAsync(out)).file("content.json")!.async("string"),
    ) as T[];
    let exportedFirst: T | null = null;
    walkTopic(rawSheets[0].rootTopic as T, (x) => {
      if (x.id === first.data.uid) exportedFirst = x;
    });
    expect(exportedFirst).not.toBeNull();
    expect((exportedFirst as T).branch).toBeUndefined();

    const back = await importXmind(out);
    expect(countNodes(back.root)).toBe(429);
    let found: MindNode | null = null;
    walk(back.root, (n) => {
      if (n.data.text === "改过的标题") found = n;
    });
    const f = found as unknown as MindNode;
    expect(f.data.note).toBe("新备注");
    expect(f.data.icon).toEqual(["xmind_priority-1"]);
    expect(f.data.xm?.attributedTitle).toBeUndefined();
    const rights = back.root.children.filter((c) => c.data.dir === "right").map((c) => c.data.text);
    expect(rights).toHaveLength(3);
    expect(rights).toContain("新分支");
    expect(back.root.children.find((c) => c.data.uid === first.data.uid)?.data.dir).toBe("left");
    // 重新导入仍会全折叠(打开语义)
    expect(back.root.children.find((c) => c.data.uid === first.data.uid)?.data.expand).toBe(false);

    const zip = await JSZip.loadAsync(out);
    expect(zip.file("Thumbnails/thumbnail.png")).toBeNull();
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    expect(manifest["file-entries"]["Thumbnails/thumbnail.png"]).toBeUndefined();
    expect(zip.file("metadata.json")).not.toBeNull();
  });

  it("无原文件:从零生成合法 xmind,可再导入", async () => {
    const doc = defaultMindDoc("新导图");
    doc.layout = "logicalStructure";
    const out = await exportXmind(doc);
    const zip = await JSZip.loadAsync(out);
    for (const f of ["content.json", "metadata.json", "manifest.json", "content.xml"]) {
      expect(zip.file(f)).not.toBeNull();
    }
    const back = xmindSheetsToMindDoc(JSON.parse(await zip.file("content.json")!.async("string")));
    expect(back.layout).toBe("logicalStructure");
    expect(back.root.data.text).toBe("新导图");
    expect(back.root.children.map((c) => c.data.text)).toEqual(["分支主题 1", "分支主题 2", "分支主题 3"]);
  });

  it("重复 uid(复制粘贴)导出时分配新 id", () => {
    const doc = defaultMindDoc();
    doc.root.children[0].data.uid = "dup";
    doc.root.children[1].data.uid = "dup";
    const [sheet] = mindDocToXmindSheets(doc) as unknown as T[];
    const ids = (sheet.rootTopic as T).children!.attached!.map((t) => t.id);
    expect(new Set(ids).size).toBe(3);
  });
});

describe("mindmap 围栏 Markdown 往返", () => {
  it("服务端归一化链路字节稳定", async () => {
    const doc = await importXmind(bytes());
    const md = `# 标题\n\n${"```"}mindmap\n${serializeMindDoc(doc)}\n${"```"}\n\n正文\n`;
    const once = serializeMarkdownStandalone(parseMarkdownStandalone(md));
    const twice = serializeMarkdownStandalone(parseMarkdownStandalone(once));
    expect(twice).toBe(once);
    const json = parseMarkdownStandalone(once);
    const node = json.content?.find((n) => n.type === "mindmap");
    expect(parseMindSource(node?.attrs?.source as string)).toEqual(doc);
  });

  it("备注含反引号围栏时自动加长围栏", () => {
    const doc = defaultMindDoc();
    doc.root.data.note = "示例:\n```js\nx()\n```";
    const src = serializeMindDoc(doc);
    const md = serializeMarkdownStandalone({
      type: "doc",
      content: [{ type: "mindmap", attrs: { source: src } }],
    });
    expect(md.startsWith("````mindmap")).toBe(true);
    const back = parseMarkdownStandalone(md).content?.[0];
    expect(back?.type).toBe("mindmap");
    expect(back?.attrs?.source).toBe(src);
  });

  it("大纲降级包含全部节点文字", async () => {
    const doc = await importXmind(bytes());
    const outline = mindDocToOutline(doc);
    expect(outline.split("\n").filter((l) => l.trimStart().startsWith("- "))).toHaveLength(427);
  });

  it("HTML 大纲转义文本、只放行 http(s) 链接", () => {
    const html = mindDocToHtml({
      v: 1,
      layout: "mindMap",
      root: {
        data: { text: "根" },
        children: [
          { data: { text: "<img src=x onerror=alert(1)>", hyperlink: "javascript:alert(1)" }, children: [] },
          { data: { text: "ok", hyperlink: "https://a.example/?q=\"x\"" }, children: [] },
        ],
      },
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://a.example/?q=&quot;x&quot;"');
    expect((html.match(/<li>/g) ?? []).length).toBe(2);
  });
});

describe("独立导图文档识别", () => {
  it("单围栏 ↔ 往返稳定;混排/多块不算独立", () => {
    const doc = defaultMindDoc("规划");
    doc.root.data.note = "含 ``` 的备注";
    const md = standaloneMindMarkdown(doc);
    expect(md.startsWith("````mindmap\n")).toBe(true);
    expect(standaloneMindSource(md)).toBe(serializeMindDoc(doc));
    const back = parseMarkdownStandalone(md);
    expect(back.content?.map((c) => c.type)).toEqual(["mindmap"]);
    expect(standaloneMindSource(serializeMarkdownStandalone(back))).toBe(serializeMindDoc(doc));
    expect(standaloneMindSource(`${md}\n正文\n`)).toBeNull();
    expect(standaloneMindSource(`# 标题\n\n${md}`)).toBeNull();
    expect(standaloneMindSource("```mindmap\n{}\n```\n\n```mindmap\n{}\n```\n")).toBeNull();
  });

  it("findMindNode / ensureUids(评论锚定前提)", () => {
    const doc = defaultMindDoc("根");
    expect(findMindNode(doc, "x")).toBeNull();
    const { doc: withUids, changed } = ensureUids(doc);
    expect(changed).toBe(true);
    const uid1 = withUids.root.data.uid;
    expect(uid1).toMatch(/^mm-/);
    for (const c of withUids.root.children) expect(c.data.uid).toMatch(/^mm-/);
    const all = [withUids.root, ...withUids.root.children].map((n) => n.data.uid);
    expect(new Set(all).size).toBe(all.length);
    expect(findMindNode(withUids, uid1)).toBe(withUids.root);
    expect(ensureUids(withUids).changed).toBe(false);
  });
});
