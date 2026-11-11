/**
 * Velora 云端文档 Web 端。
 * 布局:顶栏(品牌 / 搜索 / 同步状态 / 用户)+ 左侧栏(目录与文档)+ 主区(所见即所得)。
 * 未登录 → 登录页。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { LoginPage } from "./pages/Login";
import { DocListPanel } from "./pages/DocListPanel";
import { DocPage } from "./pages/DocPage";
import { ErrorPage } from "./pages/ErrorPage";
import { HelpPage } from "./pages/Help";
import { TokenPanel } from "./components/TokenPanel";
import { ToastHost } from "./components/Toast";
import "./components/toast.css";
import "./web.css";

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

  useEffect(() => {
    const saved = localStorage.getItem("velora-sidebar-w");
    if (saved && !localStorage.getItem("velora-sidebar-collapsed")) {
      document.documentElement.style.setProperty("--sidebar-w", `${Number(saved)}px`);
    }
    const savedW = localStorage.getItem("velora-content-w");
    if (savedW) document.documentElement.style.setProperty("--content-w", `${savedW}px`);
  }, []);

  useEffect(() => {
    api.me()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setProbed(true));
  }, []);

  // ⌘K / Ctrl+K 聚焦搜索
  useEffect(() => {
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
  }, []);

  const navigate = useCallback((to: string): void => {
    window.location.hash = to;
    setRoute(to);
    document.querySelector(".w-doc-scroll, .w-scroll")?.scrollTo(0, 0);
  }, []);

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

  const routeDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;
  const shownSync = routeDocId != null ? sync : DEFAULT_SYNC;

  let page: React.ReactNode;
  if (routeDocId == null) {
    if (route === "/docs") {
      page = (
        <div className="w-welcome">
          <div className="w-welcome-hero">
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

        <div className="w-search">
          <span className="icon">⌕</span>
          <input
            ref={searchRef}
            placeholder="搜索文档、文件夹…"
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
        {/* 收起态由 DocListPanel 自渲染窄图标条(点击入口即展开) */}
        <DocListPanel route={route} query={query} navigate={navigate} />
        <main className="w-main">
          {routeDocId != null ? (
            <DocPage docId={routeDocId} navigate={navigate} meId={me.id} onSync={setSync} />
          ) : (
            <div className="w-scroll">
              <div className="w-main-inner">{page}</div>
            </div>
          )}
        </main>
      </div>

      {tokenOpen ? <TokenPanel onClose={() => setTokenOpen(false)} /> : null}
      <ToastHost />
    </div>
  );
}
