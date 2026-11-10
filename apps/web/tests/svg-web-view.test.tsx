/**
 * SvgWebView 单测:内联 SVG 渲染 / 净化 / 文件引用占位 / 解析失败占位。
 * 场景来源:云端文档 32(UML 用例图/时序图全为内联 SVG)此前渲染空白。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeSvgSource, SvgWebView } from "../src/components/SvgWebView";
import type { NodeViewProps } from "@tiptap/react";

let container: HTMLDivElement;
let root: Root;

/** NodeViewProps 最小 mock:仅用到 node/editor/getPos/updateAttributes/selected */
function props(partial: Partial<NodeViewProps>): NodeViewProps {
  return {
    node: { attrs: { src: null, alt: null, source: null }, type: { name: "svgBlock" } },
    editor: { commands: { setNodeSelection: vi.fn() } },
    getPos: () => 0,
    updateAttributes: vi.fn(),
    selected: false,
    ...partial,
  } as unknown as NodeViewProps;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const INLINE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

describe("sanitizeSvgSource", () => {
  it("剔除 script 子树与 on* 属性", () => {
    const dirty = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">'
      + '<script>alert(2)</script><rect width="1" height="1" onclick="x"/></svg>';
    const out = sanitizeSvgSource(dirty)!;
    expect(out).not.toContain("script");
    expect(out).not.toContain("onload");
    expect(out).not.toContain("onclick");
    expect(out).toContain("<rect");
  });

  it("剔除 javascript: 链接", () => {
    const dirty = '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><text>x</text></a></svg>';
    expect(sanitizeSvgSource(dirty)).not.toContain("javascript:");
  });

  it("非 SVG 根(如 <p>)返回 null", () => {
    expect(sanitizeSvgSource("<p>hello</p>")).toBeNull();
  });

  it("保留结构关键属性(viewBox / marker id)", () => {
    const src = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">'
      + '<defs><marker id="arr" viewBox="0 0 10 10"/></defs><path d="M0,0 L10,10"/></svg>';
    const out = sanitizeSvgSource(src)!;
    expect(out).toContain('viewBox="0 0 100 50"');
    expect(out).toContain('id="arr"');
  });
});

describe("SvgWebView 渲染", () => {
  it("内联 SVG 渲染出 svg 元素", async () => {
    await act(async () => {
      root.render(<SvgWebView {...props({ node: { attrs: { src: null, alt: null, source: INLINE_SVG }, type: { name: "svgBlock" } } as unknown as NodeViewProps["node"] })} />);
    });
    const canvas = container.querySelector(".vl-svg-canvas");
    expect(canvas).not.toBeNull();
    expect(canvas!.querySelector("svg")).not.toBeNull();
  });

  it("文件引用显示桌面端提示", async () => {
    await act(async () => {
      root.render(<SvgWebView {...props({ node: { attrs: { src: "figures/fig2.svg", alt: null, source: null }, type: { name: "svgBlock" } } as unknown as NodeViewProps["node"] })} />);
    });
    expect(container.textContent).toContain("桌面端");
  });

  it("无法解析的源码显示错误占位(而非注入 HTML)", async () => {
    await act(async () => {
      root.render(<SvgWebView {...props({ node: { attrs: { src: null, alt: null, source: "<p>not svg</p>" }, type: { name: "svgBlock" } } as unknown as NodeViewProps["node"] })} />);
    });
    expect(container.querySelector(".vl-svg-error")).not.toBeNull();
    expect(container.querySelector("p")).toBeNull();
  });
});
