/**
 * 云端同步桌面桥(Task 23):编辑器 ↔ 云端文档的双向同步管道。
 * - startCloudSync:组装 CloudWsClient(提交走 cloudService;远端改动写盘+编辑器刷新)
 * - 打开即对账(三方):绑定指纹 vs 本地文件 vs 云端 head —— 本地离线修改自动合并推送,
 *   云端领先且本地未动则快进拉取,不再互相盲推(方案B)
 * - scheduleLocalPush:本地变更 2s 防抖推送;服务端 baseVersion 落后时走三方合并
 * - 打字期间(dirty)远端更新只排队不回灌;空闲后采纳,输入永不丢
 * - 退出冲刷:window 关闭时 best-effort 同步提交(fetch keepalive)
 */
import { applyRemoteDocument, CloudWsClient } from "@velora/editor-core";
import type { CloudService } from "./cloudService";
import type { Editor } from "@tiptap/core";
import { useAppStore } from "../state/appStore";
import { contentHash, useCloudStore } from "../state/cloudStore";
import { getCleanMarkdownForAi } from "../editor/editorController";
import { writeTextFile } from "./fileService";
import { notifySelfWriteStart } from "./fileWatcher";

let client: CloudWsClient | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let cancelled = false;
/** 打字期间到达的远端更新(空闲补采纳) */
let pendingRemote: { version: number; contentMd: string } | null = null;
/** 退出冲刷监听器(同步安装一次) */
let quitFlushInstalled = false;

/** 他人光标累积表 + 节流刷新(与 Web 端同策略:逐条 dispatch 会重排 widget) */
const remoteCursors = new Map<string, { connId: string; userId: number; displayName: string; color: string; pos: number }>();
let cursorFlushTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleCursorFlush(): void {
  if (cursorFlushTimer) return;
  cursorFlushTimer = setTimeout(() => {
    cursorFlushTimer = null;
    const editor = useAppStore.getState().cloudSyncTargetEditor;
    editor?.commands.setRemoteCursors([...remoteCursors.values()]);
  }, 80);
}

function wsUrl(serverUrl: string, docId: number): string {
  const token = useCloudStore.getState().token ?? "";
  return `${serverUrl.replace(/^http/, "ws").replace(/\/+$/, "")}/api/ws?docId=${docId}&token=${encodeURIComponent(token)}`;
}

function applyRemoteToEditor(contentMd: string): void {
  const editor = useAppStore.getState().cloudSyncTargetEditor;
  if (editor) applyRemoteDocument(editor, contentMd);
}

async function writeRemoteToDisk(contentMd: string, force = false): Promise<void> {
  const filePath = useAppStore.getState().currentFilePath;
  if (!filePath) return;
  // 本地有未推送修改时不被远端覆盖(排队等合并);显式回滚例外
  if (!force && useAppStore.getState().dirty) return;
  notifySelfWriteStart();
  try {
    await writeTextFile(filePath, contentMd);
  } catch {
    // 写盘失败不中断同步(下次拉取再对齐)
  }
}

/** 提交成功后的统一收尾:空闲则采纳合并/排队远端,推进绑定指纹 */
async function afterSubmit(localMd: string, version: number, mergedMd?: string): Promise<void> {
  const st = useAppStore.getState();
  const filePath = st.currentFilePath;
  const nowLocal = st.cloudSyncTargetEditor ? getCleanMarkdownForAi() : localMd;
  const idle = !st.dirty && nowLocal === localMd;
  if (idle) {
    const finalMd = mergedMd ?? localMd;
    if (mergedMd && mergedMd !== localMd) {
      applyRemoteToEditor(mergedMd);
      await writeRemoteToDisk(mergedMd);
    }
    useCloudStore.getState().bumpVersion(version);
    if (filePath) {
      useCloudStore.getState().updateBinding(filePath, { version, contentHash: contentHash(finalMd) });
    }
    useCloudStore.setState({ lastSyncAt: Date.now() });
    // 空闲了:补采纳打字期间排队的远端更新
    if (pendingRemote && pendingRemote.version > version) {
      const rem = pendingRemote;
      pendingRemote = null;
      useCloudStore.getState().bumpVersion(rem.version);
      applyRemoteToEditor(rem.contentMd);
      await writeRemoteToDisk(rem.contentMd);
      if (filePath) {
        useCloudStore.getState().updateBinding(filePath, { version: rem.version, contentHash: contentHash(rem.contentMd) });
      }
    }
  } else {
    // 忙(打字中):不回灌不推进,下一轮防抖提交会带最新状态再合并(幂等)
    if (mergedMd) pendingRemote = { version, contentMd: mergedMd };
  }
}

/** 退出冲刷:窗口关闭时 best-effort 同步推送未保存修改 */
function installQuitFlush(): void {
  if (quitFlushInstalled || typeof window === "undefined") return;
  quitFlushInstalled = true;
  window.addEventListener("beforeunload", () => {
    const c = client;
    if (!c || !c.pendingEdit) return;
    const { serverUrl, token } = useCloudStore.getState();
    const cd = useCloudStore.getState().cloudDoc;
    if (!cd) return;
    const body = JSON.stringify({ baseVersion: cd.version, contentMd: c.pendingEdit.contentMd });
    void fetch(`${serverUrl.replace(/\/+$/, "")}/api/docs/${cd.docId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
      body,
      keepalive: true,
    }).catch(() => {});
  });
}

/** 启动某云端文档的同步(打开上云文档时调用) */
export function startCloudSync(opts: { docId: number; serverUrl: string; version: number; svc: CloudService }): void {
  stopCloudSync();
  cancelled = false;
  const { svc, me } = useCloudStore.getState();
  if (!me) return;
  useCloudStore.getState().setCloudDoc({ docId: opts.docId, version: opts.version });
  installQuitFlush();

  client = new CloudWsClient({
    url: wsUrl(opts.serverUrl, opts.docId),
    submit: async (baseVersion, contentMd) => {
      const r = await svc.updateContent(opts.docId, baseVersion, contentMd);
      await afterSubmit(contentMd, r.version, r.merged ? r.contentMd : undefined);
      return r.version;
    },
    getLocalMd: getCleanMarkdownForAi,
    getLocalVersion: () => useCloudStore.getState().cloudDoc?.version ?? opts.version,
    onDocUpdated: (contentMd, version) => {
      // 版本闸:自己提交的回声 version 不超前,直接忽略
      const known = useCloudStore.getState().cloudDoc?.version ?? 0;
      if (version <= known) return;
      if (useAppStore.getState().dirty) {
        // 打字中:排队,绝不回灌(未提交输入不丢);下一轮提交合并后空闲时采纳
        pendingRemote = { version, contentMd };
        return;
      }
      useCloudStore.getState().bumpVersion(version);
      applyRemoteToEditor(contentMd);
      void writeRemoteToDisk(contentMd);
      const filePath = useAppStore.getState().currentFilePath;
      if (filePath) {
        useCloudStore.getState().updateBinding(filePath, { version, contentHash: contentHash(contentMd) });
      }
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
    onCursorMoved: (c) => {
      remoteCursors.set(c.connId, c);
      scheduleCursorFlush();
    },
    onCursorLeft: (connId) => {
      remoteCursors.delete(connId);
      scheduleCursorFlush();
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

  // 打开即对账(三方):绑定指纹(上次同步的本地内容) vs 本地文件 vs 云端 head
  void (async () => {
    try {
      const d = await opts.svc.getDoc(opts.docId);
      if (cancelled) return;
      const filePath = useAppStore.getState().currentFilePath;
      const binding = filePath ? useCloudStore.getState().bindings[filePath] : undefined;
      const localMd = getCleanMarkdownForAi();
      const localHash = contentHash(localMd);
      const headHash = contentHash(d.contentMd);
      const baseHash = binding?.contentHash ?? null;

      // ① 本地 == 云端:对齐
      if (localHash === headHash) {
        useCloudStore.getState().bumpVersion(d.version);
        if (filePath) useCloudStore.getState().updateBinding(filePath, { version: d.version, contentHash: localHash });
        return;
      }
      // ② 本地未动(还是上次同步的样子),云端领先:快进拉取
      if (localHash === baseHash && d.version > opts.version) {
        useCloudStore.getState().bumpVersion(d.version);
        if (!useAppStore.getState().dirty) {
          applyRemoteToEditor(d.contentMd);
          await writeRemoteToDisk(d.contentMd);
          useCloudStore.setState({ lastSyncAt: Date.now() });
        } else {
          pendingRemote = { version: d.version, contentMd: d.contentMd };
        }
        if (filePath) useCloudStore.getState().updateBinding(filePath, { version: d.version, contentHash: headHash });
        return;
      }
      // ③ 本地有修改(离线编辑过):提交,服务端三方合并(云端也动过)或直接落库(云端没动)
      const r = await opts.svc.updateContent(opts.docId, opts.version, localMd);
      await afterSubmit(localMd, r.version, r.merged ? r.contentMd : undefined);
    } catch {
      // 拉取失败:ws 已在,后续提交/广播会再对齐
    }
  })();
}

export function stopCloudSync(): void {
  cancelled = true;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  if (cursorFlushTimer) {
    clearTimeout(cursorFlushTimer);
    cursorFlushTimer = null;
  }
  remoteCursors.clear();
  // 关闭文档:主动交还当前锁,对方立刻看到虚线框消失
  if (lastRequestedBlock && client) client.unlock(lastRequestedBlock);
  lastRequestedBlock = null;
  pendingRemote = null;
  client?.close();
  client = null;
  useCloudStore.getState().setCloudDoc(null);
  useAppStore.setState({ cloudSyncStatus: null });
}

/** 自己当前持有锁的块(任意时刻最多一个,随光标转移) */
let lastRequestedBlock: string | null = null;

/**
 * 选区进入新块 → 转移段落锁:取新块 + 立刻释放旧块。
 * 只取不放会让别人看到「这个人走过的每一块都在编辑中」——心跳会给该连接的
 * 全部锁续期,旧锁不会自然过期。
 */
export function requestLockForCurrentBlock(editor: Editor): void {
  if (!client) return;
  const { state } = editor;
  const from = state.selection.from;
  let blockId: string | null = null;
  state.doc.forEach((node, offset) => {
    if (blockId !== null) return;
    if (from > offset && from <= offset + node.nodeSize) {
      blockId = (node.attrs.blockId as string | null) ?? null;
    }
  });
  const prev = lastRequestedBlock;
  if (prev === blockId) return;
  lastRequestedBlock = blockId;
  if (prev) client.unlock(prev);
  if (blockId) client.lock(blockId);
}

/** 上报自己的光标位置(协作感知);client 内部做 100ms 节流 */
export function reportCursor(pos: number): void {
  client?.cursor(pos);
}

/** 手动请求某块锁(设置面板等) */
export function requestLockForBlock(blockId: string): void {
  client?.lock(blockId);
}

export function releaseLockForBlock(blockId: string): void {
  client?.unlock(blockId);
}

/** 回滚到云端历史版本(历史对话框调用):
 *  服务端以该版内容新建版本 → 本地采纳(编辑器+磁盘+绑定指纹)。
 *  回滚后其他端经 docUpdated 广播自动对齐。 */
export async function rollbackCloudVersion(
  docId: number,
  version: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const svc = useCloudStore.getState().svc;
    const r = await svc.request<{ version: number; contentMd: string; rolledBackTo: number }>(
      `/api/docs/${docId}/rollback`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version }) },
    );
    useCloudStore.getState().bumpVersion(r.version);
    applyRemoteToEditor(r.contentMd);
    await writeRemoteToDisk(r.contentMd, true);
    const filePath = useAppStore.getState().currentFilePath;
    if (filePath) {
      useCloudStore.getState().updateBinding(filePath, { version: r.version, contentHash: contentHash(r.contentMd) });
    }
    useCloudStore.setState({ lastSyncAt: Date.now() });
    useAppStore.setState({ dirty: false });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 本地变更 → 停止输入 10s 后推送(太短连续编辑会产生大量云端版本,与 web 端 SAVE_DEBOUNCE_MS 一致) */
export function scheduleLocalPush(delayMs = 10_000): void {
  if (!client) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    void client?.submitCurrent().catch((e: unknown) => {
      const err = e as { code?: string; payload?: { current?: { version: number; contentMd: string } } };
      if (
        (err?.code === "VERSION_CONFLICT" || err?.code === "BASE_TOO_OLD") &&
        err.payload?.current
      ) {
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

/** 冲突解决:以某一方为准并恢复同步(整篇二选一兜底;常规冲突已由三方合并消解) */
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
    await afterSubmit(getCleanMarkdownForAi(), r.version, r.merged ? r.contentMd : undefined);
  } catch {
    const doc = await useCloudStore.getState().svc.getDoc(conflict.docId);
    useCloudStore.setState({ conflict: { docId: conflict.docId, cloudVersion: doc.version, cloudMd: doc.contentMd } });
  }
}
