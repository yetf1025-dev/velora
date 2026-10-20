/**
 * 登录页:左侧品牌区 + 右侧 LDAP 表单(飞书扫码入口)。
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
      <div className="w-login-brand">
        <span className="logo">V</span>
        <h1>Velora 云端文档</h1>
        <p>AI-Native 工程文档编辑器的云端侧——桌面端写,任意设备读,协同评。</p>
        <ul>
          <li>与桌面端同一排版引擎,打开即编辑,所见即所得</li>
          <li>Mermaid / SVG / 数学公式原生渲染</li>
          <li>乐观锁版本管理,多人协作不丢修改</li>
        </ul>
      </div>
      <div className="w-login-card">
        <h2>登录</h2>
        <div className="sub">用公司域账号访问团队文档</div>
        <div className="field">
          <label>域账号</label>
          <input
            className="w-input"
            placeholder="如 zhangsan(邮箱亦可)"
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
        <div className="w-login-foot">Velora · 内部协作文档平台</div>
      </div>
    </div>
  );
}
