/**
 * Velora 云端文档 Web 端。
 * 布局:左侧文档列表侧栏 + 右侧内容(阅读/编辑)。未登录 → 登录页。
 */
import { useEffect, useState } from "react";
import { api } from "./lib/api";
import { LoginPage } from "./pages/Login";
import { DocListPanel } from "./pages/DocListPanel";
import { DocReadPage } from "./pages/DocRead";
import { DocEditPage } from "./pages/DocEdit";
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
    page = route.endsWith("/edit")
      ? <DocEditPage docId={routeDocId} navigate={navigate} />
      : <DocReadPage docId={routeDocId} navigate={navigate} />;
  } else if (route === "/docs") {
    page = (
      <div className="w-page">
        <h2 style={{ margin: "0 0 16px", fontSize: 20 }}>欢迎使用 Velora 云端文档</h2>
        <p className="meta">从左侧选择一篇文档开始阅读;桌面端写好的文档「同步上云」后会出现在列表里。</p>
      </div>
    );
  } else {
    page = <ErrorPage code={404} message="页面不存在" navigate={navigate} />;
  }

  return (
    <div className="w-shell">
      <DocListPanel route={route} me={me} navigate={navigate} />
      <main className="w-main">{page}</main>
    </div>
  );
}
