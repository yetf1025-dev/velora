/**
 * 一键上云编排(Task 22):
 * 取当前文档 md → 收集正文引用的本地资产(相对路径)→ multipart 一步上云 →
 * 本地标记 cloud 元数据。失败可重试;服务端事务保证云端不出现半篇。
 */
import type { JSONContent } from "@tiptap/core";
import { isLocalRef } from "./cloudAssetUtil";
import { readBinaryFile, readTextFile } from "./fileService";
import { resolveRelative } from "./assetPath";

export type AssetCollectResult = {
  files: { srcPath: string; bytes: Uint8Array; mime: string }[];
  skipped: { srcPath: string; reason: string }[];
};

function extMime(src: string): string {
  const ext = src.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
  };
  return map[ext] ?? "application/octet-stream";
}

/** 递归收集文档树中的 image 节点 src(块级 image;svgBlock 原文内嵌 md 不外链) */
export function collectImageSrcs(node: JSONContent | undefined): string[] {
  const out: string[] = [];
  const walk = (n: JSONContent | undefined): void => {
    if (!n) return;
    if (n.type === "image" && typeof n.attrs?.src === "string") out.push(n.attrs.src);
    for (const child of n.content ?? []) walk(child);
  };
  walk(node);
  return [...new Set(out)];
}

/**
 * 收集正文引用的本地资产并读取内容。
 * @param docJson 编辑器文档 JSON
 * @param currentFilePath 当前文档绝对路径(解析相对引用的基准)
 */
export async function collectLocalAssets(docJson: JSONContent, currentFilePath: string): Promise<AssetCollectResult> {
  const srcs = [...new Set(collectImageSrcs(docJson))];
  const files: AssetCollectResult["files"] = [];
  const skipped: AssetCollectResult["skipped"] = [];
  for (const src of srcs) {
    if (!isLocalRef(src)) continue; // 外链/绝对/data: 由服务端保留原样
    const abs = resolveRelative(currentFilePath, src);
    const mime = extMime(src);
    try {
      if (mime === "image/svg+xml") {
        const text = await readTextFile(abs);
        files.push({ srcPath: src, bytes: new TextEncoder().encode(text), mime });
      } else {
        const bytes = await readBinaryFile(abs);
        files.push({ srcPath: src, bytes, mime });
      }
    } catch (e) {
      skipped.push({ srcPath: src, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { files, skipped };
}

/** 组装上云 multipart(FormData):contentMd + 资产文件(part 名=原引用路径) */
export function buildUploadForm(contentMd: string, files: AssetCollectResult["files"]): FormData {
  const form = new FormData();
  form.set("contentMd", contentMd);
  for (const f of files) form.set(f.srcPath, new File([f.bytes as BlobPart], f.srcPath, { type: f.mime }));
  return form;
}
