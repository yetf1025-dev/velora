/**
 * 云端协同状态(zustand):服务器地址、登录态、云端文档列表。
 * 状态机:idle → checking → authed / error;401 → unauthed。
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  CloudAuthError,
  createCloudService,
  type CloudDocSummary,
  type CloudMe,
  type CloudService,
} from "../platform/cloudService";

export type CloudStatus = "unconfigured" | "checking" | "authed" | "unauthed" | "error";

/** 内容指纹(FNV-1a 32位,同步无依赖):绑定里记"上次同步时本地内容长什么样",
 *  重启后据此分辨「本地有未推送修改」与「本地与云端一致」。 */
export function contentHash(md: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < md.length; i++) {
    h ^= md.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

interface CloudState {
  /** 服务器地址(persist;空 = 未配置) */
  serverUrl: string;
  setServerUrl: (url: string) => void;

  /** 会话 token(桌面端 Bearer;persist)*/
  token: string | null;

  status: CloudStatus;
  me: CloudMe | null;
  error: string | null;
  /** 绑定引导(飞书登录未关联时由路由给出 ticket) */
  bindTicket: string | null;
  setBindTicket: (t: string | null) => void;

  myDocs: CloudDocSummary[];
  sharedDocs: CloudDocSummary[];

  /** 上云进行中提示 */
  uploading: boolean;
  uploadMessage: string | null;
  /** 上次同步时间(上云或推送成功;persist) */
  lastSyncAt: number | null;

  /** 当前编辑中的云端文档(上云后绑定) */
  cloudDoc: { docId: number; version: number } | null;
  setCloudDoc: (v: { docId: number; version: number } | null) => void;
  bumpVersion: (v: number) => void;
  /** 本地路径 → 云端文档绑定(持久化;打开文件时恢复同步)。
   *  contentHash = 上次同步成功时的本地内容指纹(离线修改对账依据)。 */
  bindings: Record<string, { docId: number; version: number; contentHash?: string }>;
  /** 更新某路径的绑定(合并旧值;docId 不变时可省) */
  updateBinding: (filePath: string, v: { docId?: number; version: number; contentHash?: string }) => void;

  /** 版本冲突待处理(ConflictDialog 消费) */
  conflict: { docId: number; cloudVersion: number; cloudMd: string } | null;

  /** 当前云端文档的评论列表 */
  comments: import("../platform/commentBridge").CommentItem[];
  setComments: (list: import("../platform/commentBridge").CommentItem[]) => void;
  addCommentLocal: (c: import("../platform/commentBridge").CommentItem) => void;
  /** 添加评论对话框(菜单触发,编辑器实例携带) */
  addCommentOpen: boolean;
  addCommentEditor: import("@tiptap/core").Editor | null;
  /** 标题栏「登录云端」→ 打开设置并定位云端 tab */
  wantsCloudTab: boolean;

  svc: CloudService;

  /** 探测登录态(启动/切换服务器后调用) */
  probe: () => Promise<void>;
  loginLdap: (username: string, password: string) => Promise<void>;
  logoutLocal: () => void;
  refreshLists: () => Promise<void>;
  /** 一键上云当前文档(编辑器实例由调用方注入,避免 state←editor 循环) */
  uploadCurrentDoc: (doc: { md: string; json: import("@tiptap/core").JSONContent; filePath: string | null }) => Promise<
    { id: number } | { error: string }
  >;
}

export const useCloudStore = create<CloudState>()(
  persist(
    (set, get) => {
      const svcFor = (url: string): CloudService =>
        createCloudService(url, fetch, () => get().token);
      return {
        serverUrl: "",
        token: null,
        setServerUrl: (url) => {
          set({ serverUrl: url, status: "unconfigured", me: null, myDocs: [], sharedDocs: [] });
          void get().probe();
        },

        status: "unconfigured",
        me: null,
        error: null,
        bindTicket: null,
        setBindTicket: (t) => set({ bindTicket: t }),

        myDocs: [],
        sharedDocs: [],
        uploading: false,
        uploadMessage: null,
        lastSyncAt: null,
        cloudDoc: null,
        setCloudDoc: (v) => set({ cloudDoc: v }),
        bumpVersion: (v) => {
          const cd = get().cloudDoc;
          if (cd && v > cd.version) set({ cloudDoc: { docId: cd.docId, version: v } });
        },
        bindings: {},
        updateBinding: (filePath, v) => {
          const old = get().bindings[filePath];
          if (!old && v.docId == null) return;
          set({
            bindings: {
              ...get().bindings,
              [filePath]: { docId: v.docId ?? old?.docId ?? 0, version: v.version, contentHash: v.contentHash ?? old?.contentHash },
            },
          });
        },
        conflict: null,
        comments: [],
        setComments: (list) => set({ comments: list }),
        addCommentLocal: (c) => set({ comments: [...get().comments, c] }),
        addCommentOpen: false,
        addCommentEditor: null,
        wantsCloudTab: false,

        svc: svcFor(""),

        probe: async () => {
          const url = get().serverUrl;
          if (!url) {
            set({ status: "unconfigured", me: null });
            return;
          }
          set({ status: "checking", error: null });
          const svc = svcFor(url);
          set({ svc });
          try {
            const me = await svc.me();
            set({ status: "authed", me });
            await get().refreshLists();
          } catch (e) {
            if (e instanceof CloudAuthError) {
              set({ status: "unauthed", me: null });
            } else {
              set({ status: "error", error: e instanceof Error ? e.message : String(e), me: null });
            }
          }
        },

        loginLdap: async (username, password) => {
          const svc = get().svc;
          const r = await svc.loginLdap(username, password);
          if (r.token) set({ token: r.token });
          await get().probe();
        },

        logoutLocal: () => set({ status: "unauthed", me: null, myDocs: [], sharedDocs: [], token: null }),

        refreshLists: async () => {
          const svc = get().svc;
          try {
            const [mine, shared] = await Promise.all([svc.listDocs(), svc.listShared()]);
            set({ myDocs: mine.docs, sharedDocs: shared.docs });
          } catch {
            // 列表刷新失败不改变登录态(下次操作重试)
          }
        },

        uploadCurrentDoc: async ({ md, json, filePath }) => {
          if (get().status !== "authed") return { error: "未登录云端" };
          if (!filePath) return { error: "文档尚未保存到本地,请先保存再上云" };
          // 欢迎文档(应用默认页)不允许上云,避免误传
          if (md.includes("title: Velora 之旅") && md.includes("# 欢迎使用 Velora")) {
            return { error: "这是欢迎文档,请先打开你自己的文档再上云" };
          }
          set({ uploading: true, uploadMessage: "收集资产…" });
          try {
            const { collectLocalAssets, buildUploadForm } = await import("../platform/cloudSync");
            const { files, skipped } = await collectLocalAssets(json, filePath);
            set({ uploadMessage: files.length > 0 ? `上传 ${files.length} 个资产…` : "上传文档…" });
            const form = buildUploadForm(md, files);
            const created = await get().svc.uploadDoc(form);
            // 绑定本地路径 → 云端文档,持久化并立即启动双向同步
            get().updateBinding(filePath, { docId: created.id, version: created.version, contentHash: contentHash(md) });
            set({
              cloudDoc: { docId: created.id, version: created.version },
              uploading: false,
              uploadMessage: null,
              lastSyncAt: Date.now(),
            });
            const { startCloudSync } = await import("../platform/cloudSyncBridge");
            startCloudSync({
              docId: created.id,
              serverUrl: get().serverUrl,
              version: created.version,
              svc: get().svc,
            });
            void get().refreshLists();
            if (skipped.length > 0) {
              set({ uploadMessage: `已上云,但 ${skipped.length} 个资产读取失败未上传` });
            }
            return { id: created.id };
          } catch (e) {
            set({ uploading: false, uploadMessage: e instanceof Error ? e.message : String(e) });
            return { error: e instanceof Error ? e.message : String(e) };
          }
        },
      };
    },
    {
      name: "velora-cloud",
      partialize: (s) => ({
        serverUrl: s.serverUrl,
        token: s.token,
        lastSyncAt: s.lastSyncAt,
        bindings: s.bindings,
      }),
    },
  ),
);
