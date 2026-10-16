/**
 * Web 轻编辑页:同一 editor-core 内核(段落锁 + 乐观锁提交)。
 * 锁:选区进入块时 ws 取锁;他人锁高亮由 CollabLock 装饰。
 */
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { veloraBaseExtensions, CollabLock, CloudWsClient, applyRemoteDocument } from "@velora/editor-core";
import { api, CloudAuthError } from "../lib/api";
import { ErrorPage } from "./ErrorPage";

export function DocEditPage({ docId, navigate }: { docId: number; navigate: (to: string) => void }): React.ReactNode {
  const [doc, setDoc] = useState<Awaited<ReturnType<typeof api.getDoc>> | null>(null);
  const [err, setErr] = useState<{ code: number; message: string } | null>(null);
  const [savedVersion, setSavedVersion] = useState(0);
  const [saveState, setSaveState] = useState<string>("");
  const clientRef = useRef<CloudWsClient | null>(null);
  // useEditor v3 首渲染可能返回 null:effect 闭包须经 ref 取最新实例
  const editorRef = useRef<Editor | null>(null);

  const editor = useEditor({
    extensions: [
      ...veloraBaseExtensions(),
      CollabLock.configure({ meUserId: undefined }),
    ],
    content: "",
    contentType: "markdown",
    editable: false,
  });

  useEffect(() => {
    api.getDoc(docId)
      .then((d) => {
        setDoc(d);
        setSavedVersion(d.version);
        const ed = editorRef.current ?? editor;
        ed?.commands.setContent(d.contentMd, { contentType: "markdown" });
        ed?.setEditable(d.canEdit);
      })
      .catch((e) => {
        if (e instanceof CloudAuthError) return navigate("/");
        setErr({ code: (e as { status?: number }).status ?? 500, message: e.message });
      });
  }, [docId, navigate, editor]);

  // 挂最新 editor 实例(供 getDoc 回调使用)
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // ws 协同:锁 + docUpdated(整篇替换,应用远端)
  useEffect(() => {
    if (!doc || !editor || !doc.canEdit) return;
    const client = new CloudWsClient({
      url: `${location.protocol.replace("http", "ws")}//${location.host}/api/ws?docId=${docId}`,
      submit: async (baseVersion, contentMd) => {
        const r = await api.updateContent(docId, baseVersion, contentMd);
        setSavedVersion(r.version);
        setSaveState(`已保存 v${r.version}`);
        return r.version;
      },
      getLocalMd: () => editor.getMarkdown(),
      getLocalVersion: () => savedVersion,
      onDocUpdated: (contentMd, version) => {
        setSavedVersion(version);
        applyRemoteDocument(editor, contentMd);
        setSaveState(`已同步 v${version}`);
      },
      onLockState: (locks) => editor.commands.setCollabLockState(locks),
      onLockResult: (blockId, ok) => {
        if (ok) editor.commands.markMyHold(blockId);
      },
      onStatus: (s) => setSaveState(s === "open" ? "" : s === "connecting" ? "连接中…" : "离线(自动重连)"),
    });
    clientRef.current = client;
    client.connect();
    return () => {
      client.close();
      clientRef.current = null;
    };
  }, [doc, editor, savedVersion]);

  if (err) return <ErrorPage code={err.code} message={err.message} navigate={navigate} />;
  if (!doc || !editor) return <div className="w-page narrow">加载中…</div>;

  return (
    <div>
      <h1 style={{ fontSize: 22, margin: "0 0 12px" }}>{doc.title}</h1>
      <div className="w-editbar">
        <span className={`status ${saveState.includes("保存") ? "synced" : saveState.includes("连接中") || saveState.includes("离线") ? "offline" : "saving"}`}>
          {saveState || "编辑即自动保存(2s 防抖)"}
        </span>
        <span style={{ display: "flex", gap: 8 }}>
          <button
            className="w-btn sm"
            onClick={() => {
              void clientRef.current?.submitCurrent().catch((e: unknown) => {
                const errE = e as { code?: string; payload?: { current?: { version: number; contentMd: string } } };
                if (errE?.code === "VERSION_CONFLICT" && errE.payload?.current) {
                  setSavedVersion(errE.payload.current.version);
                  applyRemoteDocument(editor, errE.payload.current.contentMd);
                  setSaveState("冲突:已载入云端最新版,请重试保存");
                }
              });
            }}
          >
            立即保存
          </button>
          <a
            className="w-btn sm"
            href={`#/doc/${docId}/read`}
            onClick={(ev) => { ev.preventDefault(); navigate(`/doc/${docId}/read`); }}
          >
            返回阅读
          </a>
        </span>
      </div>
      <div className="w-editor-shell">
        <EditorContent editor={editor} style={{ lineHeight: 1.7 }} />
      </div>
    </div>
  );
}
