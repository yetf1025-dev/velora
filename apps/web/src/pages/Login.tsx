/**
 * 登录页:LDAP 表单 + 飞书扫码跳转。
 */
import { useState } from "react";
import { api } from "../lib/api";

export function LoginPage({
  onLogin,
}: {
  onLogin: (me: { id: number; displayName: string; feishuBound: boolean }) => void;
}): React.ReactNode {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (): void => {
    if (!username || !password || busy) return;
    setBusy(true);
    setError(null);
    api.loginLdap(username, password)
      .then(() => api.me())
      .then(onLogin)
      .catch((err) => setError(err.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className="w-login-wrap">
      <div className="w-login-card">
        <h2>登录 Velora 云端</h2>
        <div className="sub">用公司域账号访问团队文档</div>
        <div className="field">
          <label>域账号</label>
          <input
            className="w-input"
            placeholder="sAMAccountName,如 zhangsan"
            value={username}
            autoFocus
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
        <div className="field">
          <label>密码</label>
          <input
            className="w-input"
            type="password"
            placeholder="域密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
        {error ? <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{error}</div> : null}
        <button className="w-btn primary" style={{ width: "100%", justifyContent: "center" }} disabled={!username || !password || busy} onClick={submit}>
          {busy ? "登录中…" : "登录"}
        </button>
        <div className="divider">或</div>
        <a className="w-btn" style={{ width: "100%", justifyContent: "center" }} href="/api/auth/feishu/login">
          飞书扫码登录
        </a>
      </div>
    </div>
  );
}
