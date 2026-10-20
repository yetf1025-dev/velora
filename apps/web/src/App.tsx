/**
 * Velora 云端文档 Web 端。
 * 布局:左侧文档列表侧栏 + 右侧内容(所见即所得编辑/阅读)。未登录 → 登录页。
 */
import { useEffect, useState } from "react";
import { api } from "./lib/api";
import { LoginPage } from "./pages/Login";
import { DocListPanel } from "./pages/DocListPanel";
import { DocPage } from "./pages/DocPage";
import { ErrorPage } from "./pages/ErrorPage";
import "./web.css";

type Me = { id: number; displayName: string; feishuBound: boolean };

function currentRoute(): string {
  return window.location.hash.replace(/^#/, "") || "/docs";
}

export function App() {
  const [route, setRoute] = useState(currentRoute());
  const [me, setMe] = useState<Me | null>(null);
  const [probed, setProbed] = useState(false);

  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("velora-sidebar-w");
    if (saved) document.documentElement.style.setProperty("--sidebar-w", `${saved}px`);
    const savedW = localStorage.getItem("velora-content-w");
    if (savedW) document.documentElement.style.setProperty("--content-w", `${savedW}px`);
  }, []);

  useEffect(() => {
    api.me()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setProbed(true));
  }, []);

  const navigate = (to: string): void => {
    window.location.hash = to;
    setRoute(to);
    document.querySelector(".w-main")?.scrollTo(0, 0);
  };

  if (!probed) return <div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div>;

  if (!me) {
    return <LoginPage onLogin={(m) => { setMe(m); navigate("/docs"); }} />;
  }

  let page: React.ReactNode;
  const routeDocId = route.startsWith("/doc/") ? Number(route.split("/")[2]) : null;
  if (routeDocId != null) {
    page = <DocPage docId={routeDocId} navigate={navigate} meId={me.id} />;
  } else if (route === "/docs") {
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
          </div>
        </div>
      </div>
    );
  } else {
    page = <ErrorPage code={404} message="页面不存在" navigate={navigate} />;
  }

  return (
    <div className="w-shell">
      <DocListPanel route={route} me={me} navigate={navigate} />
      <main className="w-main">
        <div className="w-main-inner">{page}</div>
      </main>
    </div>
  );
}
