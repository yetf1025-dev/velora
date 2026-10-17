/**
 * 平台薄适配层(ADR-003):前端不直接感知 Tauri 命令细节。
 * 未来若出 Web 版,只需替换本文件实现。
 */
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

const MD_FILTERS = [{ name: "Markdown", extensions: ["md", "markdown"] }];

/** 弹出打开对话框并读取文件内容;用户取消时返回 null */
export async function openMarkdownFile(): Promise<{
  path: string;
  content: string;
} | null> {
  const path = await open({ filters: MD_FILTERS, multiple: false });
  if (!path || typeof path !== "string") return null;
  const content = await invoke<string>("read_file", { path });
  return { path, content };
}

/** 保存到已关联路径;无路径时弹出另存对话框。返回最终保存路径(取消返回 null) */
export async function saveMarkdownFile(
  currentPath: string | null,
  content: string,
): Promise<string | null> {
  let path = currentPath;
  if (!path) {
    const picked = await save({ filters: MD_FILTERS, defaultPath: "untitled.md" });
    if (!picked) return null;
    path = picked;
  }
  // 欢迎内容守卫:不允许把应用欢迎页覆盖到用户文档(历史事故:编辑器内容被意外重置后自动保存覆盖文件)。
  // 若目标文件本身就是欢迎文档则放行。
  const isWelcome = content.includes("title: Velora 之旅") && content.includes("# 欢迎使用 Velora");
  if (isWelcome) {
    const existing = await readTextFile(path).catch(() => "");
    if (!(existing.includes("title: Velora 之旅") && existing.includes("# 欢迎使用 Velora"))) {
      return null; // 静默拒写(调用方 dirty 状态保留,用户可感知)
    }
  }
  // 写盘前备份旧内容(<path>.bak):任何写入 bug 都可从 .bak 恢复
  await invoke("backup_file", { path }).catch(() => {});
  await invoke("write_file", { path, content });
  return path;
}

/** 读取任意文本文件(SVG 等资源用) */
export async function readTextFile(path: string): Promise<string> {
  return invoke<string>("read_file", { path });
}

/** 读二进制文件(上云资产:png/jpg 等)。Rust 侧 Vec<u8> 以 number[] 序列化 */
export async function readBinaryFile(path: string): Promise<Uint8Array> {
  const arr = await invoke<number[]>("read_file_binary", { path });
  return new Uint8Array(arr);
}

/** 写入任意文本文件 */
export async function writeTextFile(path: string, content: string): Promise<void> {
  await invoke("write_file", { path, content });
}

/** 导出任意文本文件(如 SVG / HTML),弹另存对话框 */
export async function exportTextFile(
  defaultName: string,
  content: string,
): Promise<string | null> {
  const path = await save({ defaultPath: defaultName });
  if (!path) return null;
  await invoke("write_file", { path, content });
  return path;
}
