/**
 * 云端同步桌面桥(Task 23):编辑器 ↔ 云端文档的双向同步管道。
 * - startCloudSync:组装 CloudWsClient(提交走 cloudService;远端改动写盘+编辑器刷新;冲突置状态)
 * - scheduleLocalPush:本地变更 2s 防抖推送(VeloraEditor onUpdate 调)
 * - 回声:by.userId===me 的 docUpdated 不回写;写盘前 notifySelfWriteStart 吸文件监听回声
 */
import { applyRemoteDocument, CloudWsClient } from "@velora/editor-core";
import type { CloudService } from "./cloudService";
import type { Editor } from "@tiptap/core";
import { useAppStore } from "../state/appStore";
import { useCloudStore } from "../state/cloudStore";
import { getCleanMarkdownForAi } from "../editor/editorController";
import { writeTextFile } from "./fileService";
import { notifySelfWriteStart } from "./fileWatcher";

let client: CloudWsClient | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;

function wsUrl(serverUrl: string, docId: number): string {
  const token = useCloudStore.getState().token ?? "";
  return `${serverUrl.replace(/^http/, "ws").replace(/\/+$/, "")}/api/ws?docId=${docId}&token=${encodeURIComponent(token)}`;
}

function applyRemoteToEditor(contentMd: string): void {
  const editor = useAppStore.getState().cloudSyncTargetEditor;
  if (editor) applyRemoteDocument(editor, contentMd);
}

async function writeRemoteToDisk(contentMd: string): Promise<void> {
  const filePath = useAppStore.getState().currentFilePath;
  if (!filePath) return;
  // 本地有未推送修改时不被远端覆盖(用户手动处理冲突)
  if (useAppStore.getState().dirty) {
    console.warn("[cloudSync] 本地有未推送修改,跳过远端写盘(待冲突处理)");
    return;
  }
  notifySelfWriteStart();
  try {
    await writeTextFile(filePath, contentMd);
  } catch {
    // 写盘失败不中断同步(下次拉取再对齐)
  }
}

/** 启动某云端文档的同步(打开上云文档时调用) */
export function startCloudSync(opts: { docId: number; serverUrl: string; version: number; svc: CloudService }): void {
  stopCloudSync();
  cancelled = false;
  const { svc, me } = useCloudStore.getState();
  if (!me) return;
  useCloudStore.getState().setCloudDoc({ docId: opts.docId, version: opts.version });

  client = new CloudWsClient({
    url: wsUrl(opts.serverUrl, opts.docId),
    submit: async (baseVersion, contentMd) => {
      const r = await svc.updateContent(opts.docId, baseVersion, contentMd);
      useCloudStore.getState().bumpVersion(r.version);
      useCloudStore.setState({ lastSyncAt: Date.now() });
      return r.version;
    },
    getLocalMd: getCleanMarkdownForAi,
    getLocalVersion: () => useCloudStore.getState().cloudDoc?.version ?? opts.version,
    onDocUpdated: (contentMd, version) => {
      // 版本闸:自己提交的回声(version 不超前)直接忽略;同账号其他端
      // (Web/另一台桌面)的更新 version 会超前,照常应用——双端同步不再互盲
      const known = useCloudStore.getState().cloudDoc?.version ?? 0;
      if (version <= known) return;
      useCloudStore.getState().bumpVersion(version);
      applyRemoteToEditor(contentMd);
      void writeRemoteToDisk(contentMd);
    },
    onCommentAdded: (comment) => {
      useCloudStore.getState().addCommentLocal(
        comment as unknown as import("../platform/commentBridge").CommentItem,
      );
    },
    onCommentsInvalidated: () => {
      // 锚点失效广播 → 重拉评论(mismatch 标记在服务端已更新)
      const { docId } = useCloudStore.getState().cloudDoc ?? {};
      if (!docId) return;
      void useCloudStore
        .getState()
        .svc.request<{ comments: import("../platform/commentBridge").CommentItem[] }>(
          `/api/docs/${docId}/comments`,
        )
        .then((r) => useCloudStore.getState().setComments(r.comments))
        .catch(() => {});
    },
    onLockResult: (blockId, ok) => {
      const editor = useAppStore.getState().cloudSyncTargetEditor;
      if (!editor) return;
      if (ok) editor.commands.markMyHold(blockId);
    },
    onLockState: (locks) => {
      const editor = useAppStore.getState().cloudSyncTargetEditor;
      editor?.commands.setCollabLockState(locks);
    },
    onStatus: (status) => {
      useAppStore.setState({ cloudSyncStatus: status });
    },
  });
  client.connect();

  // 打开即对比版本:落后于云端 → 立刻拉取(WPS 式;dirty 时走冲突)
  void (async () => {
    try {
      const d = await opts.svc.getDoc(opts.docId);
      if (cancelled || d.version <= opts.version) return;
      useCloudStore.getState().bumpVersion(d.version);
      if (useAppStore.getState().dirty) {
        useCloudStore.setState({
          conflict: { docId: opts.docId, cloudVersion: d.version, cloudMd: d.contentMd },
        });
        return;
      }
      applyRemoteToEditor(d.contentMd);
      await writeRemoteToDisk(d.contentMd);
      useCloudStore.setState({ lastSyncAt: Date.now() });
    } catch {
      // 拉取失败:ws 已在,后续提交/广播会再对齐
    }
  })();

}

let cancelled = false;
export function stopCloudSync(): void {
  cancelled = true;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  client?.close();
  client = null;
  useCloudStore.getState().setCloudDoc(null);
  useAppStore.setState({ cloudSyncStatus: null });
}

let lastRequestedBlock: string | null = null;

/** 选区进入新块时请求段落锁(幂等:同一块只发一次) */
export function requestLockForCurrentBlock(editor: Editor): void {
  if (!client) return;
  const { state } = editor;
  const from = state.selection.from;
  let blockId: string | null = null;
  state.doc.forEach((node, offset: number) => {
    if (blockId === null && from > offset && from <= offset + node.nodeSize) {
      blockId = (node.attrs.blockId as string | null) ?? null;
    }
  });
  if (!blockId || blockId === lastRequestedBlock) return;
  lastRequestedBlock = blockId;
  client.lock(blockId);
}

/** 手动请求某块锁(设置面板等) */
export function requestLockForBlock(blockId: string): void {
  client?.lock(blockId);
}

/** 本地变更 → 2s 防抖推送(VeloraEditor onUpdate 非 programmatic 且已上云时调用) */
export function scheduleLocalPush(delayMs = 2000): void {
  if (!client) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    void client?.submitCurrent().catch((e: unknown) => {
      const err = e as { code?: string; payload?: { current?: { version: number; contentMd: string } } };
      if (err?.code === "VERSION_CONFLICT" && err.payload?.current) {
        const current = err.payload.current;
        useCloudStore.setState({
          conflict: {
            docId: useCloudStore.getState().cloudDoc?.docId ?? 0,
            cloudVersion: current.version,
            cloudMd: current.contentMd,
          },
        });
      }
      // 其他失败:pending 已由 wsClient 管理,重连自动重试
    });
  }, delayMs);
}

/** 冲突解决:以某一方为准并恢复同步 */
export async function resolveConflict(keep: "cloud" | "local"): Promise<void> {
  const conflict = useCloudStore.getState().conflict;
  if (!conflict) return;
  useCloudStore.setState({ conflict: null });
  if (keep === "cloud") {
    useCloudStore.getState().bumpVersion(conflict.cloudVersion);
    applyRemoteToEditor(conflict.cloudMd);
    await writeRemoteToDisk(conflict.cloudMd);
    return;
  }
  // 以本地为准:用云端最新 version 作基线强推一次;仍冲突则重开对话框
  try {
    const r = await useCloudStore.getState().svc.updateContent(conflict.docId, conflict.cloudVersion, getCleanMarkdownForAi());
    useCloudStore.getState().bumpVersion(r.version);
  } catch {
    const doc = await useCloudStore.getState().svc.getDoc(conflict.docId);
    useCloudStore.setState({ conflict: { docId: conflict.docId, cloudVersion: doc.version, cloudMd: doc.contentMd } });
  }
}
