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

interface CloudState {
  /** 服务器地址(persist;空 = 未配置) */
  serverUrl: string;
  setServerUrl: (url: string) => void;

  status: CloudStatus;
  me: CloudMe | null;
  error: string | null;
  /** 绑定引导(飞书登录未关联时由路由给出 ticket) */
  bindTicket: string | null;
  setBindTicket: (t: string | null) => void;

  myDocs: CloudDocSummary[];
  sharedDocs: CloudDocSummary[];

  svc: CloudService;

  /** 探测登录态(启动/切换服务器后调用) */
  probe: () => Promise<void>;
  loginLdap: (username: string, password: string) => Promise<void>;
  logoutLocal: () => void;
  refreshLists: () => Promise<void>;
}

export const useCloudStore = create<CloudState>()(
  persist(
    (set, get) => {
      const svcFor = (url: string): CloudService => createCloudService(url);
      return {
        serverUrl: "",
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
          await svc.loginLdap(username, password);
          await get().probe();
        },

        logoutLocal: () => set({ status: "unauthed", me: null, myDocs: [], sharedDocs: [] }),

        refreshLists: async () => {
          const svc = get().svc;
          try {
            const [mine, shared] = await Promise.all([svc.listDocs(), svc.listShared()]);
            set({ myDocs: mine.docs, sharedDocs: shared.docs });
          } catch {
            // 列表刷新失败不改变登录态(下次操作重试)
          }
        },
      };
    },
    {
      name: "velora-cloud",
      partialize: (s) => ({ serverUrl: s.serverUrl }),
    },
  ),
);
