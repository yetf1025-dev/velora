/**
 * [TOC] 文内目录块:必须可见,且不能改动文档内容。
 *
 * 线上事故:editor-core 的 base 扩展集里是裸的 TocNode(没有 NodeView,只输出一个空 div),
 * 于是正文里的 [TOC] 高度为 0,什么都不显示——8 篇文档受影响。
 * 修法:Web 端把 base 集里的 toc 换成带视图的 Toc(桌面端同款)。
 *
 * 这里守两件事:
 * ① DocPage 真正用的扩展配置里 toc 带视图(否则又变回不可见)
 * ② 换了视图之后序列化与换之前逐字相同 —— 只换渲染,不改文档内容
 *    (线上一打开文档就和云端内容比对,"内容变了"会被当成未保存修改)
 *
 * 配置直接取自 DocPage 导出的 contentExtensions()。之前这里手抄过一份同样的配置:
 * 改了 DocPage,抄的那份不会跟着变 —— 行为测试测的其实是测试自己(变异验证时才发现)。
 */
import { Editor } from "@tiptap/core";
import type { Extensions } from "@tiptap/core";
import { veloraBaseExtensions } from "@velora/editor-core";
import { contentExtensions } from "../src/pages/DocPage";
import { describe, expect, it } from "vitest";

function build(extensions: Extensions, content: string): Editor {
  return new Editor({ extensions, content, contentType: "markdown" });
}

function hasView(ed: Editor): boolean {
  const toc = ed.extensionManager.extensions.find((e) => e.name === "toc");
  // 扩展是 Node / Mark / Extension 的联合;addNodeView 只有 Node 上有,toc 是 Node
  return !!toc && "addNodeView" in toc.config && typeof toc.config.addNodeView === "function";
}

describe("[TOC] 文内目录", () => {
  it("前提:base 扩展集里的 toc 没有视图(所以必须替换;哪天上游补了视图,DocPage 的替换可以撤)", () => {
    expect(hasView(build(veloraBaseExtensions(), "[TOC]\n"))).toBe(false);
  });

  it("DocPage 用的扩展配置(contentExtensions):toc 节点带视图", () => {
    expect(hasView(build(contentExtensions(), "[TOC]\n"))).toBe(true);
  });

  it("只换渲染不改内容:替换后的序列化与替换前逐字相同", () => {
    const samples = [
      "# 标题一\n\n[TOC]\n\n## 标题二\n\n正文\n",
      "# 标题一\n\n[TOC]\n\n正文",
      "## 一\n\n[TOC]\n\n### 1.1\n\n| a | b |\n|---|---|\n| 1 | 2 |\n",
    ];
    for (const md of samples) {
      const before = build(veloraBaseExtensions(), md).getMarkdown();
      const after = build(contentExtensions(), md).getMarkdown();
      expect(after, `内容被改动:\n前 ${JSON.stringify(before)}\n后 ${JSON.stringify(after)}`).toBe(before);
    }
  });

  it("[TOC] 那一行在序列化结果里原样保留", () => {
    const out = build(contentExtensions(), "# 标题一\n\n[TOC]\n\n## 标题二\n").getMarkdown();
    expect(out.split("\n")).toContain("[TOC]");
  });
});
