/**
 * Velora 云端文档 Web 端。
 * 布局:顶栏(品牌 / 搜索 / 同步状态 / 用户)+ 左侧栏(目录与文档)+ 主区(所见即所得)。
 * 未登录 → 登录页。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { applyContentPreset, readContentPreset } from "./lib/contentPreset";
import { LoginPage } from "./pages/Login";
import { DocListPanel } from "./pages/DocListPanel";
import { DocPage } from "./pages/DocPage";
import { KbListPage } from "./pages/KbList";
import { KbHomePage } from "./pages/KbHome";
import { KbSidebar } from "./components/kb/KbSidebar";
import { ErrorPage } from "./pages/ErrorPage";
import { HelpPage } from "./pages/Help";
import { TokenPanel } from "./components/TokenPanel";
import { ToastHost } from "./components/Toast";
import { Tour } from "./components/Tour";
import { WhatsNewCard } from "./components/WhatsNewCard";
import { TOUR_STEPS, WHATS_NEW_ITEMS, WHATS_NEW_VERSION } from "./lib/whatsNew";
import {
  markTourDone,
  markWhatsNewRead,
  pickPending,
  readWhatsNewVersion,
  shouldShowTour,
} from "./lib/guideState";
import "./components/toast.css";
import "./web.css";
import "./kb.css";

type Me = { id: number; displayName: string; feishuBound: boolean };

/** 顶栏与侧栏共用的同步状态(打开文档时由 DocPage 实时上报) */
export type SyncInfo = { text: string; tone: "ok" | "warn" | "idle" };
export const DEFAULT_SYNC: SyncInfo = { text: "已连接云端", tone: "ok" };

function currentRoute(): string {
  return window.location.hash.replace(/^#/, "") || "/docs";
}

/** 头像缩写:英文取词首字母(≤2),中文取首字 */
function initials(name: string): string {
  const t = name.trim();
  if (t === "") return "?";
  if (/^[\x20-\x7e]+$/.test(t)) {
    return t.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
  }
  return t.slice(0, 1);
}

export function App() {
  const [route, setRoute] = useState(currentRoute());
  const [me, setMe] = useState<Me | null>(null);
  const [probed, setProbed] = useState(false);
  const [query, setQuery] = useState("");
  const [sync, setSync] = useState<SyncInfo>(DEFAULT_SYNC);
  const [userOpen, setUserOpen] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  /** 当前打开文档的归属(由 DocPage 加载后上报),用于侧栏切成知识库模式 */
  const [docCtx, setDocCtx] = useState<{ docId: number; kbId: number | null } | null>(null);

  const kbRouteId = route.startsWith("/kb/") && Number.isInteger(Number(route.split("/")[2]))
    ? Number(route.split("/")[2])
    : null;
  const routeDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;
  const activeKbId = kbRouteId ?? (docCtx && docCtx.docId === routeDocId ? docCtx.kbId : null);

  /* ── 登录后功能导航:首次引导(Tour)+ 新特性公告(WhatsNew) ──
   * 判定规则见 lib/guideState.ts 与 .ai/web/designs/2026-11-11-login-tour-design.md
   * 两者共用 `me.id` 隔离的 localStorage,内容来自 lib/whatsNew.ts。 */
  const [tourOpen, setTourOpen] = useState(false);
  /** Tour 是否还会出现(决定公告要不要等它先走完) */
  const [tourPending, setTourPending] = useState(false);
  const [whatsNewItems, setWhatsNewItems] = useState<typeof WHATS_NEW_ITEMS>([]);
  const tourChecked = useRef(false);
  const whatsNewChecked = useRef(false);

  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // 侧栏收起(阅读模式):CSS 变量切 0,localStorage 记忆;⌘⇧B / 顶栏按钮切换
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem("velora-sidebar-collapsed") === "1");
  useEffect(() => {
    // 收起 = 窄图标条(52px,logo+入口图标),而非整条消失
    document.documentElement.style.setProperty("--sidebar-w", sidebarCollapsed ? "52px" : `${Number(localStorage.getItem("velora-sidebar-w")) || 238}px`);
    localStorage.setItem("velora-sidebar-collapsed", sidebarCollapsed ? "1" : "0");
    window.dispatchEvent(new Event("velora:sidebar-collapse"));
  }, [sidebarCollapsed]);

  // 知识库模式没有窄图标条:进入时自动展开侧栏
  useEffect(() => {
    if (activeKbId != null && sidebarCollapsed) setSidebarCollapsed(false);
  }, [activeKbId, sidebarCollapsed]);

  useEffect(() => {
    const saved = localStorage.getItem("velora-sidebar-w");
    if (saved && !localStorage.getItem("velora-sidebar-collapsed")) {
      document.documentElement.style.setProperty("--sidebar-w", `${Number(saved)}px`);
    }
    // 正文宽度档位:应用一次就好,之后由 DocPage 在切换时更新。
    // 以前这里是把像素值写成 <html> 的内联样式 —— 内联优先级高于样式表,
    // 挡住了按档位算出来的宽度,而且视口再宽正文也不会变
    applyContentPreset(readContentPreset());
  }, []);

  useEffect(() => {
    api.me()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setProbed(true));
  }, []);

  // ⌘K / Ctrl+K 聚焦搜索
  useEffect(() => {
    // 引导期间屏蔽全局快捷键:⌘⇧B 收起侧栏会直接让锚点消失,⌘K 也会抢走焦点
    if (tourOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tourOpen]);

  const navigate = useCallback((to: string): void => {
    window.location.hash = to;
    setRoute(to);
    document.querySelector(".w-doc-scroll, .w-scroll")?.scrollTo(0, 0);
  }, []);

  /* ── 登录后功能导航:引导与公告的触发逻辑(状态声明在组件顶部) ── */

  // 引导只在 /docs 能跑(锚点都在欢迎页);从深链/分享链接进来先回 /docs
  useEffect(() => {
    if (!probed || !me || tourChecked.current) return;
    // 知识库深链不劫持到 /docs:用户主动去知识库时不启动新手引导
    if (route.startsWith("/kb")) return;
    tourChecked.current = true;
    if (!shouldShowTour(me.id)) return;
    setTourPending(true);
    // 专注模式会把侧栏宽度置 0,锚点不可见;优先恢复侧栏
    document.documentElement.classList.remove("focus-mode", "reading-mode");
    setSidebarCollapsed(false);
    if (route !== "/docs") navigate("/docs");
    // 等侧栏文档树首帧渲染完,锚点才有尺寸
    const timer = setTimeout(() => setTourOpen(true), 600);
    return () => clearTimeout(timer);
  }, [probed, me, route, navigate]);

  // 公告:等 Tour 结束(或确认无 Tour)后再判定,避免两个浮层叠在一起
  useEffect(() => {
    if (!probed || !me || tourPending || whatsNewChecked.current) return;
    whatsNewChecked.current = true;
    const pending = pickPending(WHATS_NEW_ITEMS, readWhatsNewVersion(me.id));
    if (pending.length > 0) setWhatsNewItems(pending);
  }, [probed, me, tourPending]);

  const finishTour = useCallback((): void => {
    if (!me) return;
    markTourDone(me.id);
    // 走完引导 = 已了解能力,把公告一并标为已读,不叠弹
    markWhatsNewRead(me.id, WHATS_NEW_VERSION);
    setTourOpen(false);
    setTourPending(false);
  }, [me]);

  const skipTour = useCallback((): void => {
    if (!me) return;
    // 跳过不等于看过:只记 Tour 已处理;公告留到下次登录再提示
    markTourDone(me.id);
    setTourOpen(false);
    setTourPending(false);
  }, [me]);

  const dismissWhatsNew = useCallback((): void => {
    if (me) markWhatsNewRead(me.id, WHATS_NEW_VERSION);
    setWhatsNewItems([]);
  }, [me]);

  if (!probed) return <div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div>;

  if (!me) {
    // 链接分享的匿名读者:拿到链接可阅读(#/doc/:id 不登录可看);其余路由进登录页
    const guestDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;
    if (guestDocId != null && Number.isInteger(guestDocId)) {
      return (
        <div className="w-app">
          <header className="w-topbar">
            <div className="w-brand"><span className="logo">V</span> Velora</div>
            <div className="w-top-right">
              <span className="w-sync-chip" title="通过分享链接阅读">🔗 链接阅读</span>
              <button type="button" className="w-btn sm primary" onClick={() => navigate("/docs")}>登录</button>
            </div>
          </header>
          <div className="w-body w-body-guest">
            <main className="w-main">
              <DocPage docId={guestDocId} navigate={navigate} meId={0} onSync={setSync} />
            </main>
          </div>
        </div>
      );
    }
    return <LoginPage onLogin={(m) => { setMe(m); navigate("/docs"); }} />;
  }

  const shownSync = routeDocId != null ? sync : DEFAULT_SYNC;

  let page: React.ReactNode = null;
  if (kbRouteId != null) {
    page = <KbHomePage kbId={kbRouteId} navigate={navigate} />;
  } else if (route === "/kb") {
    page = <KbListPage navigate={navigate} query={query} />;
  } else if (routeDocId == null) {
    if (route === "/docs") {
      page = (
        <div className="w-welcome">
          <div className="w-welcome-hero" data-tour="welcome">
            <span className="logo">V</span>
            <h2>Velora 云端文档</h2>
            <p>从左侧选择一篇文档开始——打开即编辑,所见即所得,与桌面端同一排版引擎。</p>
            <div className="w-welcome-keys">
              <span><kbd>⌘1</kbd>~<kbd>⌘6</kbd> 标题</span>
              <span><kbd>⌘B</kbd> / <kbd>⌘I</kbd> 加粗 / 斜体</span>
              <span><kbd>⌘⌥C</kbd> 代码块</span>
              <span><kbd>⌘⌥M</kbd> Mermaid 图</span>
              <span><kbd>⌘S</kbd> 立即保存</span>
              <span><kbd>⌘K</kbd> 搜索文档</span>
            </div>
          </div>
        </div>
      );
    } else if (route === "/help") {
      page = <HelpPage navigate={navigate} />;
    } else {
      page = <ErrorPage code={404} message="页面不存在" navigate={navigate} />;
    }
  }

  return (
    <div className="w-app">
      <header className="w-topbar">
        <div className="w-brand">
          <span className="logo">V</span>
          Velora
        </div>

        <button
          type="button"
          className="w-top-icon w-sidebar-toggle"
          title={sidebarCollapsed ? "展开侧栏(⌘⇧B)" : "收起侧栏,专注阅读(⌘⇧B)"}
          onClick={() => setSidebarCollapsed((v) => !v)}
        >
          {sidebarCollapsed ? "»" : "«"}
        </button>

        <div className="w-search" data-tour="search">
          <span className="icon">⌕</span>
          <input
            ref={searchRef}
            placeholder={route.startsWith("/kb") ? "搜索知识库…" : "搜索文档、文件夹…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
          />
          <kbd>⌘K</kbd>
        </div>

        <div className="w-top-right">
          {/* 空闲(已连接云端)不占位:web 版本身就在云端,只在有实质状态时提示 */}
          {shownSync.tone !== "ok" || shownSync.text !== "已连接云端" ? (
            <span className={`w-sync-chip ${shownSync.tone === "ok" ? "" : shownSync.tone}`} title="云端连接与保存状态">
              <span>☁</span>
              {shownSync.text}
            </span>
          ) : null}
          <button
            type="button"
            data-tour="help"
            className={`w-top-help${route === "/help" ? " active" : ""}`}
            title="使用帮助(MCP 接入、快捷键、常见问题)"
            onClick={() => navigate("/help")}
          >
            <span className="mark">?</span>
            帮助
          </button>
          <div className="w-avatar-wrap" onMouseLeave={() => setUserOpen(false)}>
            <button
              type="button"
              className="w-avatar"
              title={me.displayName}
              onClick={() => setUserOpen((v) => !v)}
            >
              {initials(me.displayName)}
            </button>
            {userOpen ? (
              <div className="w-user-pop">
                <div className="name">{me.displayName}</div>
                <div className="meta">{me.feishuBound ? "飞书已绑定" : "飞书未绑定"}</div>
                <div className="sep" />
                <button type="button" onClick={() => { setTokenOpen(true); setUserOpen(false); }}>
                  API Token
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUserOpen(false);
                    void api.logout().finally(() => {
                      setSync(DEFAULT_SYNC);
                      setMe(null);
                      navigate("/docs");
                    });
                  }}
                >
                  ⏏ 退出登录
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="w-body">
        {/* 收起态由 DocListPanel 自渲染窄图标条;知识库上下文换成共享目录树侧栏 */}
        {activeKbId != null ? (
          <KbSidebar kbId={activeKbId} currentDocId={routeDocId} navigate={navigate} />
        ) : (
          <DocListPanel route={route} query={query} navigate={navigate} kbListMode={route === "/kb"} />
        )}
        <main className="w-main">
          {routeDocId != null ? (
            <DocPage docId={routeDocId} navigate={navigate} meId={me.id} onSync={setSync} onContext={setDocCtx} />
          ) : (
            <div className="w-scroll">
              <div className="w-main-inner">{page}</div>
            </div>
          )}
        </main>
      </div>

      {tokenOpen ? <TokenPanel onClose={() => setTokenOpen(false)} /> : null}
      <ToastHost />

      {/* 首次分步引导:仅欢迎页启动(锚点都在这里) */}
      {tourOpen && route === "/docs" ? (
        <Tour steps={TOUR_STEPS} onFinish={finishTour} onSkip={skipTour} />
      ) : null}

      {/* 新特性公告:与引导互斥,需用户主动确认 */}
      <WhatsNewCard items={whatsNewItems} onRead={dismissWhatsNew} onClose={dismissWhatsNew} />
    </div>
  );
}
