/**
 * 标题栏右侧云端区:登录状态 / 同步上云按钮 / 上次同步时间。
 * - 未登录:显示「登录云端」按钮(打开设置并聚焦云端 tab)
 * - 已登录:显示「⟳ 同步上云」+ 相对时间;同步中转圈文案
 * 需要:已打开本地文档(未保存提示先保存)。
 */
import { useEffect, useState } from "react";
import { useAppStore } from "../state/appStore";
import { useCloudStore } from "../state/cloudStore";
import { CloudHistoryDialog } from "./cloud/CloudHistoryDialog";

function relativeTime(ts: number | null): string {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(ts).toLocaleDateString();
}

export function CloudTitleBarActions() {
  const status = useCloudStore((s) => s.status);
  const me = useCloudStore((s) => s.me);
  const uploading = useCloudStore((s) => s.uploading);
  const uploadMessage = useCloudStore((s) => s.uploadMessage);
  const lastSyncAt = useCloudStore((s) => s.lastSyncAt);
  const cloudDoc = useCloudStore((s) => s.cloudDoc);
  const uploadCurrentDoc = useCloudStore((s) => s.uploadCurrentDoc);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const dirty = useAppStore((s) => s.dirty);
  const [, tick] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);

  // 相对时间每分钟刷新
  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const openCloudSettings = (): void => {
    useCloudStore.setState({ wantsCloudTab: true });
    useAppStore.getState().setSettingsOpen(true);
  };

  const doUpload = async (): Promise<void> => {
    const { getEditor, getCleanMarkdownForAi } = await import("../editor/editorController");
    const editor = getEditor();
    if (!editor || !currentFilePath) return;
    const r = await uploadCurrentDoc({
      md: getCleanMarkdownForAi(),
      json: editor.getJSON(),
      filePath: currentFilePath,
    });
    if ("error" in r) useCloudStore.setState({ uploadMessage: r.error });
  };

  return (
    <div
      className="flex items-center gap-2 px-3"
      style={{
        // @ts-expect-error Electron/Tauri 拖拽区域取反,让按钮可点
        WebkitAppRegion: "no-drag",
      }}
    >
      {status !== "authed" ? (
        <button
          className="vl-btn"
          style={{ fontSize: 11, padding: "2px 10px" }}
          onClick={openCloudSettings}
          title="打开设置连接云端服务器并登录"
        >
          登录云端
        </button>
      ) : (
        <>
          {uploading ? (
            <span style={{ fontSize: 11, color: "var(--vl-text-muted)" }}>{uploadMessage ?? "同步中…"}</span>
          ) : cloudDoc ? (
            <>
              <button
                className="vl-btn"
                style={{ fontSize: 11, padding: "2px 10px" }}
                title="云端版本历史:查看/回滚到任意已保存版本"
                onClick={() => setHistoryOpen(true)}
              >
                ⟲ 历史
              </button>
              {dirty ? (
                <button
                  className="vl-btn"
                  style={{ fontSize: 11, padding: "2px 10px" }}
                  title="把本地修改推送到云端"
                  onClick={() => void doUpload()}
                >
                  ↑ 推送到云端
                </button>
              ) : (
                <span style={{ fontSize: 11, color: "var(--ok)" }} title="本地与云端一致">
                  ✓ 已同步{lastSyncAt ? ` · ${relativeTime(lastSyncAt)}` : ""}
                </span>
              )}
            </>
          ) : (
            <button
              className="vl-btn"
              style={{ fontSize: 11, padding: "2px 10px" }}
              disabled={!currentFilePath}
              title={currentFilePath ? "把当前文档(含图片资产)上传到云端" : "请先保存文档到本地"}
              onClick={() => void doUpload()}
            >
              ☁ 同步上云
            </button>
          )}
          {!cloudDoc && uploadMessage ? (
            <span style={{ fontSize: 11, color: "var(--vl-danger)" }} title={uploadMessage}>
              {uploadMessage.slice(0, 24)}
            </span>
          ) : null}
        </>
      )}
      {status === "authed" && me ? (
        <span
          className="vl-btn"
          style={{ fontSize: 11, padding: "2px 8px", cursor: "pointer" }}
          title={`${me.displayName}(${me.username})— 点击打开云端设置`}
          onClick={openCloudSettings}
        >
          {me.displayName}
        </span>
      ) : null}

      {cloudDoc ? (
        <CloudHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} docId={cloudDoc.docId} />
      ) : null}
    </div>
  );
}
