/** 拖拽导入规划:md/xmind/资产分类、标题、multipart 表单组装 */
import { describe, expect, it } from "vitest";
import { buildDocForm, importSummary, planImports, titleOf, type DroppedFile } from "../src/lib/dropImport";

const f = (path: string, name = path.split("/").pop() ?? path): DroppedFile => ({
  path,
  file: new File(["x"], name, { type: "text/plain" }),
});

describe("planImports", () => {
  it("① md/xmind 各成文档,图片归资产", () => {
    const plan = planImports([f("设计.md"), f("架构.xmind"), f("images/a.png"), f("logo.svg")]);
    expect(plan.docs.map((d) => d.kind)).toEqual(["md", "xmind"]);
    expect(plan.docs[0].title).toBe("设计");
    expect(plan.assets.map((a) => a.path)).toEqual(["images/a.png", "logo.svg"]);
    expect(plan.skipped).toHaveLength(0);
  });
  it("② 文件夹拖入保留相对路径;__MACOSX/.DS_Store 噪声跳过", () => {
    const plan = planImports([
      f("docs/方案.md"),
      f("docs/assets/图1.png"),
      f("__MACOSX/方案.md", "方案.md"),
      f("docs/.DS_Store", ".DS_Store"),
    ]);
    expect(plan.docs.map((d) => d.file.path)).toEqual(["docs/方案.md"]);
    expect(plan.assets.map((a) => a.path)).toEqual(["docs/assets/图1.png"]);
    expect(plan.skipped).toHaveLength(2);
  });
  it("③ 无可导入文档时 docs 为空(调用方给提示)", () => {
    const plan = planImports([f("a.png"), f("b.jpg")]);
    expect(plan.docs).toHaveLength(0);
    expect(plan.assets).toHaveLength(2);
  });
});

describe("titleOf / importSummary", () => {
  it("标题去扩展名", () => {
    expect(titleOf("笔记.md")).toBe("笔记");
    expect(titleOf("a/b/导图.xmind")).toBe("a/b/导图");
    expect(titleOf(".md")).toBe("未命名");
  });
  it("汇总文案含成功/失败/忽略", () => {
    expect(importSummary(2, [], 0)).toBe("导入完成:2 篇");
    expect(importSummary(1, ["x", "y", "z", "w"], 3)).toContain("失败 4");
    expect(importSummary(1, [], 3)).toContain("忽略 3");
  });
});

describe("buildDocForm", () => {
  it("multipart 字段:contentMd/title/folderId + 资产 part 名 = 相对路径", () => {
    const doc = planImports([f("文档.md")]).docs[0];
    const fd = buildDocForm(doc, "# 正文", [f("images/a.png"), f("b.svg")], 7);
    expect(fd.get("contentMd")).toBe("# 正文");
    expect(fd.get("title")).toBe("文档");
    expect(fd.get("folderId")).toBe("7");
    expect(fd.get("images/a.png")).toBeInstanceOf(File);
    expect(fd.get("b.svg")).toBeInstanceOf(File);
  });
  it("folderId 为 null 不附字段(落根目录)", () => {
    const doc = planImports([f("x.md")]).docs[0];
    const fd = buildDocForm(doc, "c", [], null);
    expect(fd.get("folderId")).toBeNull();
  });
  it("文件夹拖入:资产附全路径 + 相对 md 目录两种 part 名(md 内相对引用可命中)", () => {
    const plan = planImports([f("docs/方案.md"), f("docs/assets/图1.png")]);
    const doc = plan.docs[0];
    const fd = buildDocForm(doc, "![](assets/图1.png)", plan.assets, null);
    expect(fd.get("docs/assets/图1.png")).toBeInstanceOf(File);
    expect(fd.get("assets/图1.png")).toBeInstanceOf(File);
  });
});
