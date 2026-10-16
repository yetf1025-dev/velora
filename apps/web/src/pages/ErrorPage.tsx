/**
 * 错误页:401 跳登录 / 403 无权限提示 / 404 不存在(FR-04-04)。
 */
export function ErrorPage({ code, message, navigate }: { code: number; message: string; navigate: (to: string) => void }): React.ReactNode {
  return (
    <div className="w-err">
      <div className="code">{code}</div>
      <p>{message}{code === 403 ? "(你没有该文档的访问权限)" : ""}</p>
      <button className="w-btn primary"
        onClick={() => {
          if (code === 401) {
            window.location.reload();
          } else {
            navigate("/docs");
          }
        }}
      >
        {code === 401 ? "去登录" : "返回文档列表"}
      </button>
    </div>
  );
}
