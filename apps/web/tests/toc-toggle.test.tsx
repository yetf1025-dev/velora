/**
 * 目录(左列 DocToc)的显隐:
 * - 快捷键 ⌘⌥\ 必须是开关:按一次收起,再按一次展开
 * - 隐藏状态跨文档记住(localStorage),所以"展不开"会让之后每一篇文档都没有目录
 *
 * 线上事故:keydown 监听的 useEffect 依赖数组是空的 [],回调闭包里的 hidden 永远是
 * 首次渲染的值(false),于是每次都回调 onToggleHidden(true)——只能收起,展不开。
 *
 * 同样的结果还有第二种来法(第二批实施时踩到):DocPage 接 onToggleHidden 时无视参数、
 * 一律设成 true。DocToc 这边的测试抓不到那种回归,所以另有一条源码守卫看着接线。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocToc } from "../src/components/Toc";

let container: HTMLDivElement;
let root: Root;

/** editor 替身:DocToc 只用到 doc.forEach(提取标题)与 on/off(订阅 update) */
function fakeEditor(): Parameters<typeof DocToc>[0]["editor"] {
  const heading = (text: string, level: number) => ({
    type: { name: "heading" },
    attrs: { level },
    textContent: text,
    nodeSize: text.length + 2,
  });
  const nodes = [heading("一、背景", 1), heading("二、方案", 2), heading("三、结论", 1)];
  const doc = {
    forEach(f: (node: ReturnType<typeof heading>, offset: number) => void): void {
      let offset = 0;
      for (const n of nodes) {
        f(n, offset);
        offset += n.nodeSize;
      }
    },
  };
  const listeners = new Set<() => void>();
  return {
    state: { doc },
    on: (_: string, fn: () => void) => {
      listeners.add(fn);
    },
    off: (_: string, fn: () => void) => {
      listeners.delete(fn);
    },
  } as unknown as Parameters<typeof DocToc>[0]["editor"];
}

/** 按一次 ⌘⌥\(与 Toc.tsx 里判断的修饰键一致) */
async function pressTocShortcut(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "\\", metaKey: true, altKey: true, bubbles: true, cancelable: true }),
    );
  });
}

/** 目录当前是否"打开"。
 *  DocToc 现在始终渲染(抽屉形态要靠它在 DOM 里才能做滑入过渡),hidden 用 aria-hidden 表达,
 *  显示与否交给 CSS —— 所以不能用"在不在 DOM 里"判断 */
const isOpen = (): boolean => {
  const toc = container.querySelector(".w-toc");
  return toc !== null && toc.getAttribute("aria-hidden") !== "true";
};

describe("DocToc 快捷键 ⌘⌥\\ 是开关", () => {
  let hiddenBox: { hidden: boolean };

  function Harness(): React.ReactNode {
    // 与 DocPage 相同的接法:状态在父组件,DocToc 只回调 onToggleHidden(next)
    const [hidden, setHidden] = React.useState(() => localStorage.getItem("velora-toc-hidden") === "1");
    hiddenBox = { hidden };
    return <DocToc editor={fakeEditor()} hidden={hidden} onToggleHidden={setHidden} />;
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("初始显示", () => {
    expect(isOpen()).toBe(true);
  });

  it("按一次收起,再按一次展开(可以一直来回切)", async () => {
    await pressTocShortcut();
    expect(isOpen()).toBe(false);
    expect(hiddenBox.hidden).toBe(true);

    await pressTocShortcut();
    expect(isOpen(), "第二次按 ⌘⌥\\ 必须把目录展开——线上在这里卡住,永远展不开").toBe(true);
    expect(hiddenBox.hidden).toBe(false);

    await pressTocShortcut();
    expect(isOpen()).toBe(false);
    await pressTocShortcut();
    expect(isOpen()).toBe(true);
  });

  it("标题栏的「收起」按钮收起后,快捷键仍能展开", async () => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".w-toc-toggle")!.click();
    });
    expect(isOpen()).toBe(false);

    await pressTocShortcut();
    expect(isOpen()).toBe(true);
  });

  it("DocPage 的接线:onToggleHidden 必须按传入的 next 设置(不能无视参数一律收起)", () => {
    // 回调的语义是"把 hidden 设成 next":快捷键传 !hidden,面板按钮传 true。
    // 接线时无视参数一律设 true 的话,抽屉形态下快捷键又只能收不能展 —— 第二批实施时踩到
    const src = readFileSync(join(process.cwd(), "src/pages/DocPage.tsx"), "utf8");
    const m = /<DocToc[\s\S]*?\/>/.exec(src);
    expect(m, "找不到 <DocToc … />").not.toBeNull();
    const jsx = m![0];
    expect(jsx, "回调没有接出参数").toMatch(/onToggleHidden=\{\(next\)\s*=>/);
    expect(jsx, "没有把参数交给 setTocHiddenState").toMatch(/setTocHiddenState\(next\)/);
    expect(jsx, "接线无视参数,一律收起").not.toMatch(/setTocHiddenState\(true\)/);
    expect(jsx, "回调没有接出参数").not.toMatch(/onToggleHidden=\{\(\)\s*=>/);
  });

  it("守卫自检:接线无视参数时,开关用例必须变红", async () => {
    // 上面那条开关用例用的 Harness 是"直通"的,抓不到 DocPage 的接线回归。
    // 这里把回调换成"无视参数一律收起",确认按两次之后目录仍是隐藏的 —— 说明这种回归能被行为测出来
    const Bad = (): React.ReactNode => {
      const [hidden, setHidden] = React.useState(false);
      return <DocToc editor={fakeEditor()} hidden={hidden} onToggleHidden={() => setHidden(true)} />;
    };
    const c2 = document.createElement("div");
    document.body.appendChild(c2);
    const r2 = createRoot(c2);
    const press = () =>
      act(async () => {
        window.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "\\", metaKey: true, altKey: true, bubbles: true, cancelable: true }),
        );
      });
    await act(async () => { r2.render(<Bad />); });
    await press();
    await press();
    expect(c2.querySelector(".w-toc")?.getAttribute("aria-hidden"), "接线无视参数时,按两次后目录应仍是隐藏的").toBe("true");
    await act(async () => { r2.unmount(); });
    c2.remove();
  });
});
