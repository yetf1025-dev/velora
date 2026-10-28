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
  vi.spyOn(api, "listFolders").mockImplementation(async () => ({ folders: [...folders] }));
  vi.spyOn(api, "createFolder").mockImplementation(async (name, parentId) => {
    const folder = { id: folders.length + 1, name, parentId: parentId ?? null };
    folders.push(folder);
    return folder;
  });
  vi.stubGlobal("prompt", vi.fn(() => "子目录"));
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

describe("云端子目录创建", () => {
  it("菜单以所在目录为父目录，而不是当前选中的目录，并立即展开和刷新", async () => {
    await click(folderRow("学习笔记").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await openMenu("技术文档");
    vi.mocked(window.prompt).mockReturnValue("  架构设计  ");
    await click(button("新建子目录"));
    expect(api.createFolder).toHaveBeenCalledWith("架构设计", 1);
    expect(folderRow("架构设计").closest(".w-side-children")).not.toBeNull();
    expect(container.querySelector(".w-side-folder-pop")).toBeNull();

    await openMenu("架构设计");
    vi.mocked(window.prompt).mockReturnValue("接口定义");
    await click(button("新建子目录"));
    expect(api.createFolder).toHaveBeenLastCalledWith("接口定义", 3);
    expect(folderRow("接口定义").style.paddingLeft).toBe("36px"); // 4 + depth*16(mac 树缩进)
  });

  it("顶部入口在未选择目录时创建根目录并立即刷新", async () => {
    await click(button("＋ 目录"));
    expect(api.createFolder).toHaveBeenCalledWith("子目录", null);
    expect(folderRow("子目录").closest(".w-side-children")).toBeNull();
  });

  it("顶部入口在选择目录时创建子目录并自动展开", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await click(button("＋ 目录"));
    expect(api.createFolder).toHaveBeenCalledWith("子目录", 1);
    expect(folderRow("子目录").closest(".w-side-children")).not.toBeNull();
  });

  it.each([null, "   "])("取消或空名称不发送请求: %s", async (name) => {
    vi.mocked(window.prompt).mockReturnValue(name);
    await openMenu("技术文档");
    await click(button("新建子目录"));
    expect(api.createFolder).not.toHaveBeenCalled();
    expect(api.listFolders).toHaveBeenCalledTimes(1);
  });

  it("失败时显示错误，不插入虚假目录", async () => {
    vi.mocked(api.createFolder).mockRejectedValue(new Error("创建失败"));
    await openMenu("技术文档");
    await click(button("新建子目录"));
    expect(window.alert).toHaveBeenCalledWith("创建失败");
    expect(container.querySelectorAll(".w-side-folder-name")).toHaveLength(2);
    expect(api.listFolders).toHaveBeenCalledTimes(1);
  });

  it("搜索时不沿用被隐藏的选中目录", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    await render("架构");
    await click(button("＋ 目录"));
    expect(api.createFolder).toHaveBeenCalledWith("子目录", null);
  });
});

describe("云端目录过滤", () => {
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

  it("点目录列出该目录及子目录下的文档(子目录文档不再消失)", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    const titles = docTitles();
    expect(titles).toContain("直属文档");
    expect(titles).toContain("子目录文档");
    expect(titles).not.toContain("根目录文档");
  });

  it("切换到「与我共享」清掉目录过滤,共享文档可见", async () => {
    await click(folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!);
    expect(docTitles()).not.toContain("共享文档"); // 我的 tab:共享文档不在列表
    await click(navButton("与我共享"));
    expect(docTitles()).toEqual(["共享文档"]);
  });

  it("目录行显示递归文档数", async () => {
    const cnt = folderRow("技术文档").querySelector(".w-side-folder-cnt");
    expect(cnt?.textContent).toBe("2");
  });

  it("再次点击目录取消过滤", async () => {
    const nameBtn = folderRow("技术文档").querySelector<HTMLButtonElement>(".w-side-folder-name")!;
    await click(nameBtn);
    await click(nameBtn);
    expect(docTitles()).toHaveLength(3);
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
