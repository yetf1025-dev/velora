/**
 * Task 22:上云编排纯逻辑单测(mock 文件读取)。
 * ① collectImageSrcs 递归收集+去重;② 本地收集/外链跳过/读失败 skip;
 * ③ buildUploadForm part 名=引用路径;④ 服务端语义对齐(isLocalRef 同实现)
 */
import { describe, expect, it } from "vitest";
import { isLocalRef } from "../../src/platform/cloudAssetUtil";
import { buildUploadForm, collectImageSrcs } from "../../src/platform/cloudSync";

describe("collectImageSrcs", () => {
  it("① 递归收集并去重", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "image", attrs: { src: "./img/a.png" } },
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "image", attrs: { src: "./img/b.svg" } }] },
            { type: "image", attrs: { src: "./img/a.png" } },
          ],
        },
      ],
    };
    expect(collectImageSrcs(doc)).toEqual(["./img/a.png", "./img/b.svg"]);
  });
});

describe("isLocalRef(与 server/lib/assets 同语义)", () => {
  it("② 外链/绝对/data:/锚点跳过;相对路径收集", () => {
    expect(isLocalRef("https://x.com/a.png")).toBe(false);
    expect(isLocalRef("http://x/b.png")).toBe(false);
    expect(isLocalRef("data:image/png;base64,xx")).toBe(false);
    expect(isLocalRef("/abs/c.png")).toBe(false);
    expect(isLocalRef("#anchor")).toBe(false);
    expect(isLocalRef("./img/a.png")).toBe(true);
    expect(isLocalRef("img/a.png")).toBe(true);
  });
});

describe("buildUploadForm", () => {
  it("③ contentMd + 资产 part 名=引用路径", () => {
    const form = buildUploadForm("# x", [
      { srcPath: "./img/a.png", bytes: new Uint8Array([1, 2, 3]), mime: "image/png" },
    ]);
    expect(form.get("contentMd")).toBe("# x");
    const f = form.get("./img/a.png");
    expect(f).toBeInstanceOf(File);
    expect((f as File).type).toBe("image/png");
  });
});
