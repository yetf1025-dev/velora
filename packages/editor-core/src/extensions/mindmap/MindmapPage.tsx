/**
 * 独立导图文档(全文仅一个 mindmap 块)的整页画布(Web/桌面共用)。
 * 画布渲染在编辑器 DOM 之外(编辑器隐藏仍挂载):按键不会落到 PM 删掉整块;
 * 编辑经事务写回块 attrs,沿用文档既有的保存/同步/冲突链路。
 * 协作锁按需:首次改动才取锁,空闲一段时间自动释放,免得只是打开就把别人挡成只读。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { collabLockKey } from "../../plugins/collabLock";
import { parseMindSource, plainText, serializeMindDoc, type MindDoc } from "./model";
import { MindMapCanvas, type SaveFileFn } from "./MindMapCanvas";

const COMMIT_DEBOUNCE_MS = 600;
const LOCK_RENEW_MS = 15_000;
const LOCK_IDLE_MS = 30_000;

type LockOptions = { onLockRequest?: (id: string) => void; onUnlockRequest?: (id: string) => void };

/** 首块是 mindmap 且其后只有空段落(TrailingNode 会补一个) → 该节点 */
export function standaloneMindNode(doc: PMNode): PMNode | null {
  const first = doc.firstChild;
  if (!first || first.type.name !== "mindmap") return null;
  for (let i = 1; i < doc.childCount; i++) {
    const c = doc.child(i);
    if (c.type.name !== "paragraph" || c.content.size > 0) return null;
  }
  return first;
}

/** 订阅事务,返回当前文档是否为独立导图 */
export function useIsStandaloneMindmap(editor: Editor | null): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const check = (): void => setOn(standaloneMindNode(editor.state.doc) != null);
    check();
    editor.on("transaction", check);
    return () => {
      editor.off("transaction", check);
    };
  }, [editor]);
  return on;
}

export interface MindmapPageProps {
  editor: Editor;
  saveFile?: SaveFileFn;
  /** 导出文件名(缺省取中心主题) */
  title?: string;
  extraActions?: React.ReactNode;
  /** 节点评论:透传画布(见 MindMapCanvasProps) */
  badges?: Record<string, number>;
  focusUid?: string | null;
  onNodeComment?: (n: { uid: string; text: string }) => void;
  onBadgeClick?: (uid: string) => void;
  apiRef?: { current: { currentDoc(): unknown; commitUids(): void } | null };
}

export function MindmapPage({ editor, saveFile, title, extraActions, badges, focusUid, onNodeComment, onBadgeClick, apiRef }: MindmapPageProps): React.ReactNode {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = (): void => setTick((t) => t + 1);
    editor.on("transaction", bump);
    return () => {
      editor.off("transaction", bump);
    };
  }, [editor]);

  const node = standaloneMindNode(editor.state.doc);
  const source = String(node?.attrs.source ?? "");
  const blockId = (node?.attrs.blockId as string | null) ?? null;
  const parsed = useMemo(() => parseMindSource(source), [source]);
  const lockedBy = blockId ? (collabLockKey.getState(editor.state)?.locks.get(blockId)?.displayName ?? null) : null;
  const readonly = !editor.isEditable || !!lockedBy;

  const pendingRef = useRef<MindDoc | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const doc = pendingRef.current;
    pendingRef.current = null;
    const cur = doc ? standaloneMindNode(editor.state.doc) : null;
    if (!doc || !cur || editor.isDestroyed) return;
    const next = serializeMindDoc(doc);
    if (next === cur.attrs.source) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, { ...cur.attrs, source: next }));
  }, [editor]);
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);

  const [active, setActive] = useState(false);
  const idleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChange = useCallback(
    (doc: MindDoc) => {
      pendingRef.current = doc;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, COMMIT_DEBOUNCE_MS);
      setActive(true);
      if (idleRef.current) clearTimeout(idleRef.current);
      idleRef.current = setTimeout(() => setActive(false), LOCK_IDLE_MS);
    },
    [flush],
  );
  useEffect(() => () => {
    if (idleRef.current) clearTimeout(idleRef.current);
  }, []);

  const editing = active && editor.isEditable;
  useEffect(() => {
    if (!editing || !blockId) return;
    const opts = (editor.extensionManager.extensions.find((e) => e.name === "collabLock")?.options ?? {}) as LockOptions;
    if (!opts.onLockRequest) return;
    opts.onLockRequest(blockId);
    const timer = setInterval(() => opts.onLockRequest?.(blockId), LOCK_RENEW_MS);
    return () => {
      clearInterval(timer);
      flushRef.current();
      opts.onUnlockRequest?.(blockId);
    };
  }, [editing, blockId, editor]);

  if (!node) return null;
  if (!parsed) {
    return (
      <div className="vl-mm-page vl-mm-error">
        <div>导图数据无法解析:</div>
        <pre>{source.slice(0, 2000)}</pre>
      </div>
    );
  }
  return (
    <div className="vl-mm-page">
      <MindMapCanvas
        doc={parsed}
        readonly={readonly}
        lockedBy={lockedBy}
        onChange={onChange}
        saveFile={saveFile}
        title={title ?? (plainText(parsed.root.data.text) || "思维导图")}
        extraActions={extraActions}
        badges={badges}
        focusUid={focusUid}
        onNodeComment={onNodeComment}
        onBadgeClick={onBadgeClick}
        apiRef={apiRef}
      />
    </div>
  );
}
