/**
 * 资产存储与引用改写(AD-04):
 * - 磁盘:server/data/assets/{assetId}/{filename}
 * - 表:docAssets(assetId 随机不可猜测;srcPath 记录原相对路径供导出还原)
 * - 本地引用判定:非 http(s)/data:/绝对路径 的 image src
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { nanoid } from "nanoid";

const DATA_ROOT = process.env.ASSETS_DIR ?? path.resolve("data/assets");

export function isLocalRef(src: string): boolean {
  if (!src) return false;
  return !/^(https?:|data:|\/)/i.test(src) && !src.startsWith("#");
}

export type SavedAsset = {
  assetId: string;
  filename: string;
  srcPath: string;
  url: string;
  mime: string;
  bytes: Uint8Array;
};

/** 保存一个资产文件(不落表;调用方在事务中写 docAssets) */
export async function saveAssetFile(srcPath: string, bytes: Uint8Array, mime: string): Promise<SavedAsset> {
  const assetId = nanoid(16);
  const filename = path.basename(srcPath).replace(/[^\w.\-一-龥]/g, "_") || "asset";
  const dir = path.join(DATA_ROOT, assetId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, filename), bytes);
  return {
    assetId,
    filename,
    srcPath,
    url: `/api/assets/${assetId}/${filename}`,
    mime: mime || "application/octet-stream",
    bytes,
  };
}

/** 事务回滚时清理已写盘文件 */
export async function removeAssetFiles(assets: { assetId: string }[]): Promise<void> {
  for (const a of assets) {
    await rm(path.join(DATA_ROOT, a.assetId), { recursive: true, force: true });
  }
}

export async function readAssetFile(assetId: string, filename: string): Promise<Uint8Array | null> {
  // 防 path traversal:两个段都不允许路径分隔符
  if (assetId.includes("/") || assetId.includes("..") || filename.includes("/") || filename.includes("..")) {
    return null;
  }
  try {
    return await readFile(path.join(DATA_ROOT, assetId, filename));
  } catch {
    return null;
  }
}

/** 按映射改写正文中的引用:markdown 链接/图片语法 + 常见 src 属性 */
export function rewriteAssetRefs(md: string, mapping: { srcPath: string; url: string }[]): string {
  let out = md;
  for (const { srcPath, url } of mapping) {
    const esc = srcPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out
      .replace(new RegExp(`\\((${esc})\\)`, "g"), `(${url})`)
      .replace(new RegExp(`(src=")(${esc})(")`, "g"), `$1${url}$3`);
  }
  return out;
}
