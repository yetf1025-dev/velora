/**
 * Velora 云端文档 Web 端(轻路由:hash)。
 * #/login | #/docs | #/doc/:id/read | #/doc/:id/edit
 */
import { useEffect, useState } from "react";
import { api } from "./lib/api";
import { LoginPage } from "./pages/Login";
import { DocListPage } from "./pages/DocList";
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
    window.scrollTo(0, 0);
  };

  if (!probed) return <div className="w-empty" style={{ paddingTop: 120 }}>加载中…</div>;

  const TopBar = (): React.ReactNode => (
    <div className="w-topbar">
      <span className="brand">
        <span className="logo">V</span> Velora 云端文档
      </span>
      <span className="user">
        <span className="avatar">{me!.displayName.slice(0, 1)}</span>
        {me!.displayName}
        {me!.feishuBound ? "" : " · 飞书未绑定"}
        {" · "}
        <a
          href="#/docs"
          onClick={(ev) => {
            ev.preventDefault();
            navigate("/docs");
          }}
        >
          文档列表
        </a>
      </span>
    </div>
  );

  if (!me) {
    return (
      <>
        <TopBar />
        <LoginPage onLogin={(m) => { setMe(m); navigate("/docs"); }} />
      </>
    );
  }

  let page: React.ReactNode;
  if (route.startsWith("/doc/")) {
    const id = Number(route.split("/")[2]);
    const editing = route.endsWith("/edit");
    page = editing
      ? <DocEditPage docId={id} navigate={navigate} />
      : <DocReadPage docId={id} navigate={navigate} />;
  } else if (route === "/docs") {
    page = <DocListPage navigate={navigate} />;
  } else {
    page = <ErrorPage code={404} message="页面不存在" navigate={navigate} />;
  }

  return (
    <>
      <TopBar />
      {page}
    </>
  );
}
