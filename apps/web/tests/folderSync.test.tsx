/**
 * 目录联动三行为:
 * ① 打开带目录的文档 → 侧栏自动展开其目录链
 * ② 当前文档行高亮(w-side-doc-wrap.active)
 * ③ 目录被手动折叠后,点标题路径段(velora:focus-folder)重新展开并选中
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Folder } from "../src/lib/api";
import { DocListPanel } from "../src/pages/DocListPanel";

let container: HTMLDivElement;
let root: Root;
let folders: Folder[];

function folderRow(name: string): HTMLElement {
  const row = Array.from(container.querySelectorAll<HTMLButtonElement>(".w-side-folder-name"))
    .find((el) => el.title === name)?.closest<HTMLElement>(".w-side-folder");
  if (!row) throw new Error(`找不到目录: ${name}`);
  return row;
}

/** 目录是否展开:caret 按钮带 aria-expanded(folderRow 内部查询) */
function isExpanded(name: string): boolean {
  return folderRow(name).querySelector(".w-side-caret")?.getAttribute("aria-expanded") === "true";
}

async function render(route: string): Promise<void> {
  await act(async () => {
    root.render(<DocListPanel route={route} query="" navigate={() => {}} />);
  });
}

async function clickFolder(name: string): Promise<void> {
  await act(async () => {
    folderRow(name).querySelector<HTMLButtonElement>(".w-side-folder-name")!.click();
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // 目录树:根 A → 子 B → 孙 C;文档放在最深层 C
  folders = [
    { id: 1, name: "根目录A", parentId: null },
    { id: 2, name: "子目录B", parentId: 1 },
    { id: 3, name: "孙目录C", parentId: 2 },
  ];
  vi.spyOn(api, "listDocs").mockResolvedValue({
    docs: [{ id: 33, title: "深处的文档", folderId: 3, role: "owner", starred: false, kind: "doc", version: 1, updatedAt: "2026-11-11T00:00:00Z" }],
  });
  vi.spyOn(api, "listShared").mockResolvedValue({ docs: [] });
  vi.spyOn(api, "listKbs").mockResolvedValue({ kbs: [] });
  vi.spyOn(api, "listFolders").mockResolvedValue({ folders });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("目录联动", () => {
  it("① 打开带目录的文档 → 目录链逐级自动展开", async () => {
    await render("/doc/33");
    expect(isExpanded("根目录A")).toBe(true);
    expect(isExpanded("子目录B")).toBe(true);
  });

  it("② 当前文档行带 active 高亮", async () => {
    await render("/doc/33");
    const active = container.querySelector(".w-side-doc-wrap.active");
    expect(active).not.toBeNull();
    expect(active!.textContent).toContain("深处的文档");
  });

  it("③ 手动折叠后,点标题路径派发的事件重新展开并选中该目录", async () => {
    await render("/doc/33");
    // 默认展开 → 手动折叠「根目录A」(整棵收起)
    await clickFolder("根目录A");
    expect(isExpanded("根目录A")).toBe(false);

    // 模拟点标题路径段「子目录B」(DocPage 派发的全局事件)
    await act(async () => {
      window.dispatchEvent(new CustomEvent("velora:focus-folder", { detail: { folderId: 2, docId: 33 } }));
    });
    // 重新展开整条链,并选中目标目录
    expect(isExpanded("根目录A")).toBe(true);
    expect(isExpanded("子目录B")).toBe(true);
    expect(folderRow("子目录B").classList.contains("active")).toBe(true);
  });

  it("折叠仅影响手动操作:打开另一个无目录的文档不折叠已展开的树", async () => {
    await render("/doc/33");
    expect(isExpanded("根目录A")).toBe(true);
    // 切到一篇根目录下的文档(无目录链):树保持原样,不强制折叠
    vi.spyOn(api, "listDocs").mockResolvedValue({
      docs: [
        { id: 33, title: "深处的文档", folderId: 3, role: "owner", starred: false, kind: "doc", version: 1, updatedAt: "2026-11-11T00:00:00Z" },
        { id: 50, title: "根目录文档", folderId: null, role: "owner", starred: false, kind: "doc", version: 1, updatedAt: "2026-11-11T00:00:00Z" },
      ],
    });
    await render("/doc/50");
    expect(isExpanded("根目录A")).toBe(true);
  });

  it("同一文档重复打开不重复触发(幂等)", async () => {
    await render("/doc/33");
    await render("/doc/33");
    expect(isExpanded("根目录A")).toBe(true);
  });
});
