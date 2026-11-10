/**
 * API Token 管理面板(侧栏用户区入口):
 * - 列表(名称/前缀/创建与最近使用时间) + 撤销
 * - 创建:命名 → 明文 vlt_… 仅此一次展示,附复制按钮与用法示例
 * 供 AI 工具/脚本调用:Authorization: Bearer vlt_…(权限=你的账号)
 */
import { useEffect, useState } from "react";
import { api, type ApiToken } from "../lib/api";
import { copyText } from "../lib/clipboard";

export function TokenPanel({ onClose }: { onClose: () => void }): React.ReactNode {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listTokens().then((r) => setTokens(r.tokens)).catch((e) => setError(e.message));
  }, []);

  const create = (): void => {
    if (busy) return;
    setBusy(true);
    setError(null);
    api.createToken(name.trim() || "API Token")
      .then((r) => {
        setCreated(r.token);
        setCopied(false);
        setName("");
        return api.listTokens();
      })
      .then((r) => setTokens(r.tokens))
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const revoke = (id: number): void => {
    void api.deleteToken(id)
      .then(() => api.listTokens())
      .then((r) => setTokens(r.tokens))
      .catch((e) => setError(e.message));
  };

  return (
    <div className="w-rev-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-token-panel">
        <div className="w-rev-head">
          <h3>API Token</h3>
          <span className="meta">供 AI 工具/脚本以你的身份调用接口(如上传文档)</span>
          <button className="w-noperm-close" title="关闭" onClick={onClose}>✕</button>
        </div>

        <div className="w-token-create">
          <input
            className="w-input"
            style={{ flex: 1 }}
            placeholder="Token 名称,如「Claude」「同步脚本」"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && create()}
          />
          <button className="w-btn primary" disabled={busy} onClick={create}>
            {busy ? "创建中…" : "创建 Token"}
          </button>
        </div>

        {created ? (
          <div className="w-token-once">
            <div className="meta">Token 已创建——<strong>仅此一次展示</strong>,请立即复制保存:</div>
            <div className="w-token-secret">
              <code>{created}</code>
              <button
                className="w-btn sm"
                onClick={() => {
                  void copyText(created);
                  setCopied(true);
                }}
              >
                {copied ? "已复制" : "复制"}
              </button>
            </div>
            <div className="meta">用法:请求头 <code>Authorization: Bearer {created.slice(0, 12)}…</code></div>
          </div>
        ) : null}

        {error ? <div className="meta" style={{ color: "var(--danger)", padding: "8px 16px" }}>{error}</div> : null}

        <div className="w-token-list">
          {tokens.map((t) => (
            <div key={t.id} className="w-token-item">
              <div className="info">
                <strong>{t.name}</strong>
                <span className="meta">{t.prefix}… · 创建于 {new Date(t.createdAt).toLocaleString()}</span>
                <span className="meta">{t.lastUsedAt ? `最近使用 ${new Date(t.lastUsedAt).toLocaleString()}` : "从未使用"}</span>
              </div>
              <button className="w-btn sm" onClick={() => revoke(t.id)}>撤销</button>
            </div>
          ))}
          {tokens.length === 0 && !created ? (
            <div className="w-empty" style={{ padding: 24 }}>还没有 Token</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
