/**
 * 思维导图块 NodeView(Web/桌面共用):
 * - 文档内:标题条 + 进入视口才加载的只读缩略图(引擎 ~600KB 按需加载)
 * - 点击打开全屏编辑层(portal 到 body,PM 失焦:避免 Backspace 等键落到文档删掉整块)
 * - 协作:打开即取段落锁并定期续期,他人持锁时只读;关闭释放并立即落盘
 * - 编辑去抖写回 attrs.source,随 markdown 序列化走既有保存/同步链路
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { collabLockKey } from "../../plugins/collabLock";
import { countNodes, parseMindSource, plainText, serializeMindDoc, type MindDoc } from "./model";
import { MindMapCanvas, type SaveFileFn } from "./MindMapCanvas";

const COMMIT_DEBOUNCE_MS = 600;
const LOCK_RENEW_MS = 15_000;

type LockOptions = { onLockRequest?: (id: string) => void; onUnlockRequest?: (id: string) => void };

let host: HTMLDivElement | null = null;
function overlayHost(): HTMLDivElement {
  if (!host || !host.isConnected) {
    host = document.createElement("div");
    host.className = "vl-mm-host";
    document.body.appendChild(host);
  }
  return host;
}

export interface MindmapNodeOptions {
  saveFile?: SaveFileFn;
}

export function MindmapView({ node, editor, getPos, updateAttributes, selected, extension }: NodeViewProps) {
  const source = String(node.attrs.source ?? "");
  const blockId = (node.attrs.blockId as string | null) ?? null;
  const parsed = useMemo(() => parseMindSource(source), [source]);
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const saveFile = (extension.options as MindmapNodeOptions).saveFile;

  // 锁状态是插件 state(纯 meta 事务),订阅事务刷新只读判定
  useEffect(() => {
    const bump = (): void => setTick((t) => t + 1);
    editor.on("transaction", bump);
    return () => {
      editor.off("transaction", bump);
    };
  }, [editor]);
  const lockedBy = blockId ? (collabLockKey.getState(editor.state)?.locks.get(blockId)?.displayName ?? null) : null;
  const readonly = !editor.isEditable || !!lockedBy;

  const lockOpts = (): LockOptions =>
    (editor.extensionManager.extensions.find((e) => e.name === "collabLock")?.options as LockOptions | undefined) ?? {};

  // 去抖写回:编辑层关闭/卸载时 flush
  const pendingRef = useRef<MindDoc | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const doc = pendingRef.current;
    pendingRef.current = null;
    if (!doc) return;
    try {
      updateAttributes({ source: serializeMindDoc(doc) });
    } catch {
      // 节点已被远端替换/删除:编辑随之作废
    }
  }, [updateAttributes]);
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);

  const onChange = useCallback(
    (doc: MindDoc) => {
      pendingRef.current = doc;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, COMMIT_DEBOUNCE_MS);
    },
    [flush],
  );

  // 编辑期持锁:打开即取、定期续期(服务端 TTL 30s),关闭/卸载释放
  const editing = open && editor.isEditable;
  useEffect(() => {
    if (!editing || !blockId) return;
    const { onLockRequest, onUnlockRequest } = lockOpts();
    if (!onLockRequest) return;
    onLockRequest(blockId);
    const timer = setInterval(() => onLockRequest(blockId), LOCK_RENEW_MS);
    return () => {
      clearInterval(timer);
      onUnlockRequest?.(blockId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, blockId]);

  const openEditor = (): void => {
    if (!parsed) return;
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos === "number") editor.commands.setNodeSelection(pos);
    editor.commands.blur();
    (document.activeElement as HTMLElement | null)?.blur?.();
    setOpen(true);
  };

  const close = (): void => {
    flush();
    setOpen(false);
  };

  // 缩略图进视口才挂载引擎
  const [visible, setVisible] = useState(false);
  const [previewEl, setPreviewEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!previewEl || visible) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: "200px" },
    );
    io.observe(previewEl);
    return () => io.disconnect();
  }, [previewEl, visible]);

  const title = parsed ? plainText(parsed.root.data.text) || "思维导图" : "思维导图";

  return (
    <NodeViewWrapper className="vl-mm" data-selected={selected || undefined} draggable={false}>
      <div className="vl-mm-head" data-drag-handle>
        <span className="vl-mm-badge">导图</span>
        <span className="vl-mm-title">{title}</span>
        {parsed ? <span className="vl-mm-count">{countNodes(parsed.root)} 个主题</span> : null}
        <span className="vl-mm-grow" />
        {lockedBy ? <span className="vl-mm-lock">{lockedBy} 编辑中</span> : null}
        {parsed ? (
          <button type="button" className="vl-mm-btn" onClick={openEditor}>
            {readonly ? "查看" : "编辑"}
          </button>
        ) : null}
      </div>
      {parsed ? (
        <div className="vl-mm-preview" ref={setPreviewEl} onClick={openEditor} title={readonly ? "点击查看" : "点击编辑"}>
          {visible && !open ? <MindMapCanvas doc={parsed} readonly preview /> : null}
        </div>
      ) : (
        <div className="vl-mm-error">
          <div>导图数据无法解析(可在源码模式修正):</div>
          <pre>{source.slice(0, 2000)}</pre>
        </div>
      )}
      {open && parsed
        ? createPortal(
            <div className="vl-mm-overlay" role="dialog" aria-label={title}>
              <MindMapCanvas
                doc={parsed}
                readonly={readonly}
                lockedBy={lockedBy}
                onChange={onChange}
                onClose={close}
                saveFile={saveFile}
                title={title}
              />
            </div>,
            overlayHost(),
          )
        : null}
    </NodeViewWrapper>
  );
}
