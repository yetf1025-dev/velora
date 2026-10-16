/**
 * 登录页:LDAP 表单 + 飞书扫码跳转。
 */
import { useState } from "react";
import { api } from "../lib/api";

export function LoginPage({ onLogin }: { onLogin: (me: { id: number; displayName: string; feishuBound: boolean }) => void }): React.ReactNode {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div style={{ maxWidth: 320, margin: "80px auto" }}>
      <h2>登录 Velora 云端</h2>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <input placeholder="LDAP 用户名" value={username} onChange={(e) => setUsername(e.target.value)} />
        <input
          placeholder="密码"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && username && password && !busy) {
              setBusy(true);
              api.loginLdap(username, password).then(() => api.me()).then(onLogin).catch((err) => setError(err.message)).finally(() => setBusy(false));
            }
          }}
        />
        {error ? <div style={{ color: "crimson", fontSize: 13 }}>{error}</div> : null}
        <button
          disabled={!username || !password || busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            api.loginLdap(username, password)
              .then(() => api.me())
              .then(onLogin)
              .catch((err) => setError(err.message))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "登录中…" : "LDAP 登录"}
        </button>
        <a href="/api/auth/feishu/login" style={{ fontSize: 13 }}>
          使用飞书扫码登录
        </a>
      </div>
    </div>
  );
}
