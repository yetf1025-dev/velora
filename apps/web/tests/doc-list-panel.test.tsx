import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Folder } from "../src/lib/api";
import { DocListPanel } from "../src/pages/DocListPanel";

let container: HTMLDivElement;
let root: Root;
let folders: Folder[];

function button(text: string, scope: ParentNode = container): HTMLButtonElement {
  const result = Array.from(scope.querySelectorAll("button")).find((el) => el.textContent?.trim() === text);
  if (!result) throw new Error(`找不到按钮: ${text}`);
  return result;
}

/** 弹出菜单里的按钮。「⋯」菜单(SideMenu)portal 到 body,不在 container 里 ——
 *  以前挂在行里面,被侧栏滚动容器裁掉(滚到底后整张菜单点不到),所以挪了出去 */
function menuButton(text: string): HTMLButtonElement {
  return button(text, document);
}

/** 弹出菜单是否还开着(它 portal 到 body,不能在 container 里查) */
function openMenus(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".w-side-folder-pop, .w-side-doc-pop"));
}

function folderRow(name: string): HTMLElement {
  const row = Array.from(container.querySelectorAll<HTMLButtonElement>(".w-side-folder-name"))
    .find((el) => el.title === name)?.closest<HTMLElement>(".w-side-folder");
  if (!row) throw new Error(`找不到目录: ${name}`);
  return row;
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); });
}

async function openMenu(name: string): Promise<void> {
  await click(folderRow(name).querySelector<HTMLButtonElement>(".w-side-folder-menu")!);
}

/** 行内命名输入填值并 Enter 提交(Esc 取消另行派发) */
async function submitInline(name: string): Promise<void> {
  const input = () => container.querySelector<HTMLInputElement>(".w-inline-edit");
  if (!input()) throw new Error("行内输入未出现");
  const set = (v: string): void => {
    const target = input();
    if (!target) throw new Error("行内输入消失");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, v);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => { set(name); });
  await act(async () => { input()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
}

async function render(query = ""): Promise<void> {
  await act(async () => {
    root.render(<DocListPanel route="/docs" query={query} navigate={() => {}} />);
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  folders = [
    { id: 1, name: "技术文档", parentId: null },
    { id: 2, name: "学习笔记", parentId: null },
  ];
  vi.spyOn(api, "listDocs").mockResolvedValue({ docs: [] });
  vi.spyOn(api, "listShared").mockResolvedValue({ docs: [] });
  vi.spyOn(api, "listKbs").mockResolvedValue({ kbs: [] });
  vi.spyOn(api, "listFolders").mockImplementation(async () => ({ folders: [...folders] }));
  vi.spyOn(api, "createFolder").mockImplementation(async (name, parentId) => {
    const folder = { id: folders.length + 1, name, parentId: parentId ?? null };
    folders.push(folder);
    return folder;
  });
  vi.stubGlobal("alert", vi.fn());
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await render();
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("云端子目录创建(行内输入)", () => {
  it("菜单以所在目录为父目录,输入 Enter 提交", async () => {
    await click(folderRow("学习笔记").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await openMenu("技术文档");
    await click(menuButton("新建子目录"));
    // 输入行出现在「技术文档」的子级区(而不是当前选中的学习笔记)
    await submitInline("  架构设计  ");
    expect(api.createFolder).toHaveBeenCalledWith("架构设计", 1);
    expect(folderRow("架构设计").closest(".w-side-children")).not.toBeNull();
    expect(openMenus(), "点完菜单项后菜单应关闭").toEqual([]);

    await openMenu("架构设计");
    await click(menuButton("新建子目录"));
    await submitInline("接口定义");
    expect(api.createFolder).toHaveBeenLastCalledWith("接口定义", 3);
    expect(folderRow("接口定义").style.paddingLeft).toBe("36px"); // 4 + depth*16(mac 树缩进)
  });

  it("顶部入口在未选择目录时创建根目录并立即刷新", async () => {
    await click(button("＋ 目录"));
    await submitInline("子目录");
    expect(api.createFolder).toHaveBeenCalledWith("子目录", null);
    expect(folderRow("子目录").closest(".w-side-children")).toBeNull();
  });

  it("顶部入口在选择目录时创建子目录并自动展开", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await click(button("＋ 目录"));
    await submitInline("子目录");
    expect(api.createFolder).toHaveBeenCalledWith("子目录", 1);
    expect(folderRow("子目录").closest(".w-side-children")).not.toBeNull();
  });

  it("Esc 取消与空名提交都不发送请求", async () => {
    await openMenu("技术文档");
    await click(menuButton("新建子目录"));
    const input = container.querySelector<HTMLInputElement>(".w-inline-edit");
    await act(async () => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(api.createFolder).not.toHaveBeenCalled();

    await openMenu("技术文档");
    await click(menuButton("新建子目录"));
    await submitInline("   ");
    expect(api.createFolder).not.toHaveBeenCalled();
    expect(api.listFolders).toHaveBeenCalledTimes(1);
  });

  it("失败时侧栏通知错误,不插入虚假目录", async () => {
    vi.mocked(api.createFolder).mockRejectedValue(new Error("创建失败"));
    await openMenu("技术文档");
    await click(menuButton("新建子目录"));
    await submitInline("新目录");
    await vi.waitFor(() => {
      const el = container.querySelector(".w-side-note");
      expect(el?.textContent).toContain("创建失败");
      expect(el?.className).toContain("err");
    });
    expect(container.querySelectorAll(".w-side-folder-name")).toHaveLength(2);
    expect(api.listFolders).toHaveBeenCalledTimes(1);
  });

  it("搜索时不沿用被隐藏的选中目录", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await render("架构");
    await click(button("＋ 目录"));
    await submitInline("子目录");
    expect(api.createFolder).toHaveBeenCalledWith("子目录", null);
  });
});

describe("云端目录树", () => {
  beforeEach(async () => {
    folders = [
      { id: 1, name: "技术文档", parentId: null },
      { id: 2, name: "架构", parentId: 1 },
    ];
    vi.spyOn(api, "listDocs").mockResolvedValue({
      docs: [
        { id: 10, title: "直属文档", version: 1, updatedAt: new Date().toISOString(), role: "owner", folderId: 1, starred: false },
        { id: 11, title: "子目录文档", version: 1, updatedAt: new Date().toISOString(), role: "owner", folderId: 2, starred: false },
        { id: 12, title: "根目录文档", version: 1, updatedAt: new Date().toISOString(), role: "owner", folderId: null, starred: false },
      ],
    });
    vi.spyOn(api, "listShared").mockResolvedValue({
      docs: [{ id: 20, title: "共享文档", version: 1, updatedAt: new Date().toISOString(), role: "reader", folderId: 1, starred: false }],
    });
    vi.spyOn(api, "listFolders").mockImplementation(async () => ({ folders: [...folders] }));
    // 外层 beforeEach 已用旧数据渲染过;同 root.render 同组件不会重新 mount,必须重建
    await act(async () => { root.unmount(); });
    container.innerHTML = "";
    root = createRoot(container);
    await render();
  });

  function navButton(text: string): HTMLButtonElement {
    const result = Array.from(container.querySelectorAll("button")).find((el) => el.textContent?.includes(text));
    if (!result) throw new Error(`找不到按钮: ${text}`);
    return result;
  }

  function docTitles(): string[] {
    // 去掉行首图标 ▤,只留标题文字
    return Array.from(container.querySelectorAll(".w-side-doc .t"))
      .map((el) => (el.textContent?.trim() ?? "").replace(/^▤/, "").trim());
  }

  it("展开目录只显示直属子级，根目录文档始终保留", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    expect(docTitles()).toEqual(["直属文档", "根目录文档"]);
    expect(folderRow("架构")).toBeDefined();
    await click(folderRow("架构").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    expect(docTitles()).toEqual(["子目录文档", "直属文档", "根目录文档"]);
  });

  it("只有文档的目录也有展开箭头，并与名称使用同一折叠状态", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    const row = folderRow("架构");
    const caret = row.querySelector<HTMLButtonElement>(".w-side-caret")!;
    expect(caret.querySelector("svg")).not.toBeNull();
    await click(caret);
    expect(docTitles()).toContain("子目录文档");
    await click(row.querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    expect(docTitles()).not.toContain("子目录文档");
    expect(caret.getAttribute("aria-expanded")).toBe("false");
  });

  it("选中目录不限制全局搜索，搜索结果不携带树缩进", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await render("文档");
    expect(docTitles()).toHaveLength(3);
    const paddings = Array.from(container.querySelectorAll<HTMLAnchorElement>(".w-side-doc"))
      .map((el) => el.style.paddingLeft);
    expect(new Set(paddings).size).toBe(1);
  });

  it("选中目录后切换到「与我共享」，共享文档可见", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    expect(docTitles()).not.toContain("共享文档"); // 我的 tab:共享文档不在列表
    await click(navButton("与我共享"));
    expect(docTitles()).toEqual(["共享文档"]);
  });

  it("目录行显示递归文档数", async () => {
    const cnt = folderRow("技术文档").querySelector(".w-side-folder-cnt");
    expect(cnt?.textContent).toBe("2");
  });

  it("再次点击目录收起全部子级，重开时保留子目录展开状态", async () => {
    const nameBtn = folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!;
    await click(nameBtn);
    await click(folderRow("架构").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await click(nameBtn);
    expect(docTitles()).toEqual(["根目录文档"]);
    expect(container.querySelectorAll(".w-side-folder-name")).toHaveLength(1);
    await click(nameBtn);
    expect(docTitles()).toEqual(["子目录文档", "直属文档", "根目录文档"]);
  });
});

describe("收藏与最近", () => {
  beforeEach(async () => {
    folders = [
      { id: 1, name: "技术文档", parentId: null },
      { id: 2, name: "学习笔记", parentId: null },
    ];
    vi.spyOn(api, "listDocs").mockResolvedValue({
      docs: [
        { id: 10, title: "已收藏文档", version: 1, updatedAt: new Date().toISOString(), role: "owner", folderId: null, starred: true },
        { id: 11, title: "普通文档", version: 1, updatedAt: new Date().toISOString(), role: "owner", folderId: null, starred: false },
      ],
    });
    vi.spyOn(api, "listShared").mockResolvedValue({ docs: [] });
    vi.spyOn(api, "listFolders").mockImplementation(async () => ({ folders: [...folders] }));
    vi.spyOn(api, "starDoc").mockResolvedValue({ starred: true });
    vi.spyOn(api, "unstarDoc").mockResolvedValue({ starred: false });
    localStorage.setItem("velora-recent-docs", JSON.stringify([{ id: 11, at: Date.now() }]));
    await act(async () => { root.unmount(); });
    container.innerHTML = "";
    root = createRoot(container);
    await render();
  });

  function navButton(text: string): HTMLButtonElement {
    const result = Array.from(container.querySelectorAll("button")).find((el) => el.textContent?.includes(text));
    if (!result) throw new Error(`找不到按钮: ${text}`);
    return result;
  }

  function docTitles(): string[] {
    return Array.from(container.querySelectorAll(".w-side-doc .t"))
      .map((el) => (el.textContent?.trim() ?? ""));
  }

  it("收藏视图只列星标文档", async () => {
    await click(navButton("收藏"));
    const titles = docTitles();
    expect(titles.some((t) => t.includes("已收藏文档"))).toBe(true);
    expect(titles.some((t) => t.includes("普通文档"))).toBe(false);
  });

  it("点星标取消收藏(乐观更新 + 调 unstar API)", async () => {
    await click(navButton("收藏"));
    const starBtn = container.querySelector<HTMLButtonElement>(".w-side-doc-star.on");
    if (!starBtn) throw new Error("找不到已点亮的星标按钮");
    await click(starBtn);
    expect(api.unstarDoc).toHaveBeenCalledWith(10);
  });

  it("未收藏文档 hover 星标点亮点亮并调 star API", async () => {
    await click(navButton("我的文档"));
    const starBtn = Array.from(container.querySelectorAll<HTMLButtonElement>(".w-side-doc-star"))
      .find((b) => !b.classList.contains("on"));
    if (!starBtn) throw new Error("找不到未点亮的星标按钮");
    await click(starBtn);
    expect(api.starDoc).toHaveBeenCalledWith(11);
  });

  it("最近视图按本机打开顺序列出", async () => {
    await click(navButton("最近"));
    const titles = docTitles();
    expect(titles.some((t) => t.includes("普通文档"))).toBe(true);
    expect(titles.some((t) => t.includes("已收藏文档"))).toBe(false); // 未打开过,不出现
  });
});
