/**
 * 评论侧栏与添加对话框(桌面端,云端文档编辑时可用)。
 * 列表:cloudStore.comments(ws commentAdded 实时并入;打开时拉全量)。
 */
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useCloudStore } from "../../state/cloudStore";
import { extractAnchor, type CommentItem } from "../../platform/commentBridge";

/** 添加评论对话框(由 EditorContextMenu 触发,传入编辑器实例) */
export function AddCommentDialog(): React.ReactElement {
  const open = useCloudStore((s) => s.addCommentOpen);
  const editor = useCloudStore((s) => s.addCommentEditor);
  const docId = useCloudStore((s) => s.cloudDoc?.docId);
  const svc = useCloudStore((s) => s.svc);
  const addCommentLocal = useCloudStore((s) => s.addCommentLocal);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const anchor = open && editor ? extractAnchor(editor) : null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        setBody("");
        setError(null);
        useCloudStore.setState({ addCommentOpen: o });
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="vl-dialog-overlay" />
        <Dialog.Content className="vl-dialog" style={{ width: 360 }} aria-describedby={undefined}>
          <Dialog.Title className="text-sm font-semibold">添加评论</Dialog.Title>
          {anchor ? (
            <p className="mt-2 text-xs vl-settings-hint">评:「{anchor.quote.slice(0, 40)}…」</p>
          ) : (
            <p className="mt-2 text-xs text-red-500">请先选中一段文字</p>
          )}
          <textarea
            className="vl-input mt-2 w-full"
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="写下你的意见…"
          />
          {error ? <div className="mt-1 text-xs text-red-500">{error}</div> : null}
          <div className="mt-3 flex justify-end gap-2 text-xs">
            <button
              className="vl-btn"
              onClick={() => useCloudStore.setState({ addCommentOpen: false })}
            >
              取消
            </button>
            <button
              className="vl-btn"
              disabled={!anchor || !body.trim() || busy}
              onClick={async () => {
                if (!anchor || !docId) return;
                setBusy(true);
                setError(null);
                try {
                  const r = await svc.request<{ comment: import("../../platform/commentBridge").CommentItem }>(
                    `/api/docs/${docId}/comments`,
                    {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ body, anchor }),
                    },
                  );
                  addCommentLocal(r.comment);
                  useCloudStore.setState({ addCommentOpen: false });
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "提交中…" : "提交评论"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** 评论侧栏(云端文档同步中显示) */
export function CommentSidebar(): React.ReactElement {
  const comments = useCloudStore((s) => s.comments);
  const docId = useCloudStore((s) => s.cloudDoc?.docId);
  const svc = useCloudStore((s) => s.svc);
  const setComments = useCloudStore((s) => s.setComments);

  useEffect(() => {
    if (!docId) return;
    void svc
      .request<{ comments: CommentItem[] }>(`/api/docs/${docId}/comments`)
      .then((r) => setComments(r.comments))
      .catch(() => {});
  }, [docId, svc, setComments]);

  return (
    <div className="vl-comments flex flex-col gap-2 p-2 text-xs">
      <div className="font-medium">评论({comments.length})</div>
      {comments.length === 0 ? <div className="vl-settings-hint">选中文字即可添加评论</div> : null}
      {comments.map((c) => (
        <div key={c.id} className={`vl-comment p-2 ${c.mismatch ? "opacity-60" : ""}`}>
          <div className="flex justify-between">
            <span className="font-medium">
              {c.displayName}
              {c.viaAi ? <span className="ml-1 rounded-full border border-violet-200 bg-violet-50 px-1.5 py-px text-[10px] font-semibold text-violet-700" title="经 MCP 由 AI 提交">🤖 AI</span> : null}
            </span>
            <span className="vl-settings-hint">{new Date(c.createdAt).toLocaleString()}</span>
          </div>
          <div className="mt-1">{c.body}</div>
          <div className="mt-1 vl-settings-hint">「{(c.anchor?.quote ?? "").slice(0, 30)}」</div>
          {c.mismatch ? <div className="mt-1 text-amber-500">锚点已失效(文字已被修改)</div> : null}
        </div>
      ))}
    </div>
  );
}
