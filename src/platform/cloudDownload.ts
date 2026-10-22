/**
 * 打开云端文档到本地(设置 → 云端 tab「打开到本地」):
 * 1. 取文档正文与资产清单,把云端资产 URL(/api/assets/…)还原为本地相对路径
 * 2. 另存对话框选位置 → 写 md + 逐个下载资产写盘(binary base64)
 * 3. 建立绑定 {docId, version, contentHash} → 立即打开文件并启动双向同步
 */
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { useCloudStore, contentHash } from "../state/cloudStore";
import { writeTextFile } from "./fileService";
import { startCloudSync } from "./cloudSyncBridge";

type CloudAsset = { assetId: string; filename: string; srcPath: string | null; mime: string };

function toB64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * 下载云端文档到本地并建立同步绑定。
 * 返回本地路径(成功)/ null(用户取消)/ 错误信息。
 */
export async function openCloudDocToLocal(
  docId: number,
): Promise<{ ok: true; path: string } | { ok: false; error: string } | { ok: "cancel" }> {
  const { svc, serverUrl } = useCloudStore.getState();
  try {
    const doc = await svc.getDoc(docId);
    const { assets } = await svc.request<{ assets: CloudAsset[] }>(`/api/docs/${docId}/assets`);

    // 云端 URL → 原相对路径
    let md = doc.contentMd;
    for (const a of assets) {
      const cloudUrl = `/api/assets/${a.assetId}/${a.filename}`;
      md = md.split(cloudUrl).join(a.srcPath ?? cloudUrl);
    }

    const safeName = (doc.title || `doc-${docId}`).replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || `doc-${docId}`;
    const path = await save({
      defaultPath: `${safeName}.md`,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (!path) return { ok: "cancel" };

    await writeTextFile(path, md);

    // 资产写到 md 同级的原相对路径
    let dirPrefix: string = "";
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    dirPrefix = slash > 0 ? path.slice(0, slash + 1) : "";
    await Promise.all(
      assets.map(async (a) => {
        if (!a.srcPath) return;
        try {
          const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/assets/${a.assetId}/${a.filename}`, {
            headers: { Authorization: `Bearer ${useCloudStore.getState().token ?? ""}` },
          });
          if (!res.ok) return;
          const bytes = new Uint8Array(await res.arrayBuffer());
          await invoke("write_binary_file", { path: `${dirPrefix}${a.srcPath}`, dataB64: toB64(bytes) });
        } catch {
          // 单个资产失败不阻塞(正文引用仍在,可手动补)
        }
      }),
    );

    // 建立绑定并持久化(路径 → docId/version/指纹)——后续打开即自动同步
    useCloudStore.getState().updateBinding(path, {
      docId,
      version: doc.version,
      contentHash: contentHash(md),
    });
    useCloudStore.setState({ lastSyncAt: Date.now() });

    // 立即打开并启动双向同步(editorController 的打开会走绑定恢复,这里显式启动更直接)
    const { openFilePath } = await import("../editor/editorController");
    await openFilePath(path);
    startCloudSync({ docId, serverUrl, version: doc.version, svc });
    return { ok: true, path };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
