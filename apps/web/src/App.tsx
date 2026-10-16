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
  };

  if (!probed) return <div style={{ padding: 24 }}>加载中…</div>;

  // 路由守卫:未登录一律到登录页
  if (!me) {
    return (
      <LoginPage
        onLogin={(m) => {
          setMe(m);
          navigate("/docs");
        }}
      />
    );
  }

  let page: React.ReactNode;
  if (route.startsWith("/doc/")) {
    const id = Number(route.split("/")[2]);
    const editing = route.endsWith("/edit");
    const common = { docId: id, navigate };
    page = editing ? <DocEditPage {...common} /> : <DocReadPage {...common} />;
  } else if (route === "/docs") {
    page = <DocListPage navigate={navigate} />;
  } else {
    page = <ErrorPage code={404} message="页面不存在" navigate={navigate} />;
  }

  return (
    <div style={{ maxWidth: 960, margin: "0 auto", padding: 24, fontFamily: "system-ui" }}>
      <header className="web-header" style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
        <strong>Velora 云端文档</strong>
        <span style={{ fontSize: 13 }}>
          {me.displayName}
          {me.feishuBound ? "" : "(飞书未绑定)"}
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
      </header>
      {page}
    </div>
  );
}
