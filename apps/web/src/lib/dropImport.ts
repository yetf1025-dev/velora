/**
 * 拖拽导入(浏览器端):把 DataTransfer 里的文件规划成「云端文档 + 资产」上传任务。
 *
 * - 递归 webkitGetAsEntry 保留相对路径(文件夹拖入时 md 里 `![](images/a.png)`
 *   的引用能对上);散拖文件 path = 文件名
 * - .md/.markdown/.txt → 各建一篇文档;.xmind → importXmind 转独立导图文档;
 *   其余文件 → 资产候选(part 名 = 相对路径;服务端只收正文引用到的)
 * - 上传走 multipart(POST /api/docs):每篇 md 附全部资产,服务端按引用过滤
 */

export interface DroppedFile {
  /** 相对路径(文件夹拖入含目录;散拖 = 文件名) */
  path: string;
  file: File;
}

export type ImportDoc = { kind: "md" | "xmind"; title: string; file: DroppedFile };

export type ImportPlan = {
  docs: ImportDoc[];
  assets: DroppedFile[];
  skipped: DroppedFile[];
};

const MD_RE = /\.(md|markdown|txt)$/i;

/** 从标题文件名去掉扩展 */
export function titleOf(path: string): string {
  return path.replace(/\.(md|markdown|txt|xmind)$/i, "") || "未命名";
}

/** 规划:md/xmind 各成文档;图片等其余为资产;不可识别的也归资产(服务端按引用收) */
export function planImports(files: DroppedFile[]): ImportPlan {
  const docs: ImportDoc[] = [];
  const assets: DroppedFile[] = [];
  const skipped: DroppedFile[] = [];
  for (const f of files) {
    if (/\.(macosx|ds_store)$/i.test(f.path) || /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/i.test(f.path)) {
      skipped.push(f);
      continue;
    }
    if (MD_RE.test(f.path)) docs.push({ kind: "md", title: titleOf(f.path), file: f });
    else if (/\.xmind$/i.test(f.path)) docs.push({ kind: "xmind", title: titleOf(f.path), file: f });
    else assets.push(f);
  }
  return { docs, assets, skipped };
}

/** DataTransfer → 扁平文件列表(entry 递归;不支持 entry 的浏览器退化为 items) */
export async function readDroppedFiles(dt: DataTransfer): Promise<DroppedFile[]> {
  const out: DroppedFile[] = [];
  const items = Array.from(dt.items ?? []);
  const entries = items
    .map((it) => (typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => e != null);
  if (entries.length > 0) {
    await Promise.all(entries.map((e) => walkEntry(e, "", out)));
    return out;
  }
  for (const f of Array.from(dt.files ?? [])) out.push({ path: f.name, file: f });
  return out;
}

/** entry.path 规整:去开头斜杠、去 Windows 盘符冒号 */
function cleanPath(prefix: string, name: string): string {
  const p = `${prefix}${name}`.replace(/^\/+/, "").replace(/^[A-Za-z]:\//, "");
  return p;
}

async function walkEntry(entry: FileSystemEntry, prefix: string, out: DroppedFile[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) =>
      (entry as FileSystemFileEntry).file(resolve, () => resolve(null)),
    );
    if (file) out.push({ path: cleanPath(prefix, entry.name), file });
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries 每次最多 100 条,循环读到空为止
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) =>
        reader.readEntries(resolve, () => resolve([])),
      );
      if (batch.length === 0) break;
      await Promise.all(batch.map((e) => walkEntry(e, `${prefix}${entry.name}/`, out)));
    }
  }
}

/** 组装一篇 md 的 multipart 表单(资产全附,服务端按正文引用过滤)。
 *  资产 part 名附两种形式:拖拽全路径 + 相对 md 所在目录的形式
 *  (文件夹拖入时 md 里常写 `![](assets/x.png)` 相对自身目录),命中哪种算哪种。 */
export function buildDocForm(
  doc: ImportDoc,
  contentMd: string,
  assets: DroppedFile[],
  folderId: number | null,
): FormData {
  const fd = new FormData();
  fd.append("contentMd", contentMd);
  fd.append("title", doc.title);
  if (folderId != null) fd.append("folderId", String(folderId));
  const slash = doc.file.path.lastIndexOf("/");
  const mdDir = slash >= 0 ? doc.file.path.slice(0, slash) : "";
  for (const a of assets) {
    fd.append(a.path, a.file, a.file.name);
    if (mdDir && a.path.startsWith(`${mdDir}/`)) {
      const rel = a.path.slice(mdDir.length + 1);
      if (rel !== a.path) fd.append(rel, a.file, a.file.name);
    }
  }
  return fd;
}

/** 汇总提示文案 */
export function importSummary(ok: number, failures: string[], skippedN: number): string {
  const parts = [`导入完成:${ok} 篇`];
  if (failures.length) parts.push(`失败 ${failures.length}:${failures.slice(0, 3).join("、")}${failures.length > 3 ? "…" : ""}`);
  if (skippedN) parts.push(`忽略 ${skippedN} 个无关文件`);
  return parts.join(";");
}
