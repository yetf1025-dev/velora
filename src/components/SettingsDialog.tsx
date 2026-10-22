import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { X } from "lucide-react";
import { complete } from "../ai/aiService";
import { useAiStore } from "../ai/aiStore";
import { getProvider, PROVIDERS } from "../ai/providers";
import { useAppStore } from "../state/appStore";
import { useCloudStore } from "../state/cloudStore";
import { usePrefsStore, EDITOR_WIDTH_MIN, EDITOR_WIDTH_MAX, EDITOR_WIDTH_DEFAULT } from "../settings/prefsStore";
import { useRecentStore } from "../settings/recentStore";
import {
  comboFromEvent,
  SHORTCUT_LABELS,
  useShortcutStore,
  type ShortcutAction,
} from "../settings/shortcutService";

/**
 * 设置对话框(选项卡结构:通用 / AI / 快捷键)。
 * 新增设置类别时加一个 Tabs.Content 即可。
 */
export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const wantsCloudTab = useCloudStore((st) => st.wantsCloudTab);
  const [generalTab, setGeneralTab] = useState("general");
  // 关闭设置时清除「直达云端 tab」请求
  useEffect(() => {
    if (!open) useCloudStore.setState({ wantsCloudTab: false });
  }, [open]);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="vl-dialog-overlay" />
        <Dialog.Content
          className="vl-dialog"
          style={{ width: 460 }}
          aria-describedby={undefined}
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-sm font-semibold">设置</Dialog.Title>
            <Dialog.Close className="vl-dialog-close">
              <X size={14} />
            </Dialog.Close>
          </div>

          <Tabs.Root
              value={wantsCloudTab ? "cloud" : generalTab}
              onValueChange={(v) => {
                setGeneralTab(v);
                useCloudStore.setState({ wantsCloudTab: false });
              }}
              className="mt-3"
            >
            <Tabs.List className="vl-settings-tabs">
              <Tabs.Trigger value="general" className="vl-settings-tab">
                通用
              </Tabs.Trigger>
              <Tabs.Trigger value="ai" className="vl-settings-tab">
                AI
              </Tabs.Trigger>
              <Tabs.Trigger value="shortcuts" className="vl-settings-tab">
                快捷键
              </Tabs.Trigger>
              <Tabs.Trigger value="cloud" className="vl-settings-tab">
                云端
              </Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="general">
              <GeneralTab />
            </Tabs.Content>
            <Tabs.Content value="cloud">
              <CloudTab />
            </Tabs.Content>
            <Tabs.Content value="ai">
              <AiTab />
            </Tabs.Content>
            <Tabs.Content value="shortcuts">
              <ShortcutsTab />
            </Tabs.Content>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ── 通用 ──────────────────────────────────────────────────

function GeneralTab() {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const autoSave = usePrefsStore((s) => s.autoSave);
  const setAutoSave = usePrefsStore((s) => s.setAutoSave);
  const autoSaveDelay = usePrefsStore((s) => s.autoSaveDelay);
  const setAutoSaveDelay = usePrefsStore((s) => s.setAutoSaveDelay);
  const restoreOnLaunch = useRecentStore((s) => s.restoreOnLaunch);
  const setRestoreOnLaunch = useRecentStore((s) => s.setRestoreOnLaunch);

  return (
    <div className="vl-settings-body">
      <div className="vl-settings-label">主题</div>
      <div className="flex gap-2">
        {(["light", "dark"] as const).map((t) => (
          <button
            key={t}
            type="button"
            className="rounded-md border px-3 py-1.5 text-xs transition-colors"
            style={{
              borderColor: theme === t ? "var(--vl-accent)" : "var(--vl-border)",
              background: theme === t ? "var(--vl-accent-soft)" : "transparent",
              color: "var(--vl-text)",
            }}
            onClick={() => setTheme(t)}
          >
            {t === "light" ? "亮色" : "暗色"}
          </button>
        ))}
      </div>

      <div className="vl-settings-label mt-4">保存</div>
      <label
        className="flex cursor-pointer items-center gap-2 text-xs"
        style={{ color: "var(--vl-text)" }}
      >
        <input
          type="checkbox"
          checked={autoSave}
          onChange={(e) => setAutoSave(e.target.checked)}
          style={{ accentColor: "var(--vl-accent)" }}
        />
        自动保存(停止输入后写入文件)
      </label>
      {autoSave && (
        <label
          className="mt-2 flex items-center gap-2 text-xs"
          style={{ color: "var(--vl-text-muted)" }}
        >
          停顿
          <select
            className="rounded border px-1.5 py-1 text-xs"
            style={{
              borderColor: "var(--vl-border)",
              background: "var(--vl-bg)",
              color: "var(--vl-text)",
            }}
            value={autoSaveDelay}
            onChange={(e) => setAutoSaveDelay(Number(e.target.value))}
          >
            <option value={500}>0.5 秒</option>
            <option value={800}>0.8 秒</option>
            <option value={1500}>1.5 秒</option>
            <option value={3000}>3 秒</option>
          </select>
          后自动保存
        </label>
      )}
      <label
        className="mt-3 flex cursor-pointer items-center gap-2 text-xs"
        style={{ color: "var(--vl-text)" }}
      >
        <input
          type="checkbox"
          checked={restoreOnLaunch}
          onChange={(e) => setRestoreOnLaunch(e.target.checked)}
          style={{ accentColor: "var(--vl-accent)" }}
        />
        启动时打开上次关闭的文档
      </label>
      <p className="mt-2 text-[11px]" style={{ color: "var(--vl-text-faint)" }}>
        自动保存只对已经保存过的文件生效;新文档请先 ⌘S 选择保存位置。
      </p>

      <div className="vl-settings-label mt-4">编辑器宽度</div>
      <EditorWidthControl />
    </div>
  );
}

/** 编辑器正文列宽上限滑块;实际列宽还会随窗口/两侧面板自动收缩(不溢出) */
function EditorWidthControl() {
  const editorMaxWidth = usePrefsStore((s) => s.editorMaxWidth);
  const setEditorMaxWidth = usePrefsStore((s) => s.setEditorMaxWidth);
  const customized = editorMaxWidth !== EDITOR_WIDTH_DEFAULT;

  return (
    <div className="flex items-center gap-3 text-xs" style={{ color: "var(--vl-text)" }}>
      <input
        type="range"
        min={EDITOR_WIDTH_MIN}
        max={EDITOR_WIDTH_MAX}
        step={20}
        value={editorMaxWidth}
        onChange={(e) => setEditorMaxWidth(Number(e.target.value))}
        className="w-44"
        style={{ accentColor: "var(--vl-accent)" }}
        aria-label="编辑器正文列宽上限"
      />
      <span className="tabular-nums" style={{ color: "var(--vl-text-muted)", minWidth: 56 }}>
        {editorMaxWidth} px
      </span>
      {customized && (
        <button
          type="button"
          className="rounded border px-2 py-0.5 text-[11px]"
          style={{
            borderColor: "var(--vl-border)",
            color: "var(--vl-text-muted)",
          }}
          onClick={() => setEditorMaxWidth(EDITOR_WIDTH_DEFAULT)}
        >
          重置
        </button>
      )}
    </div>
  );
}

// ── AI ────────────────────────────────────────────────────

function AiTab() {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const providerId = useAiStore((s) => s.provider);
  const setProvider = useAiStore((s) => s.setProvider);
  const keys = useAiStore((s) => s.keys);
  const models = useAiStore((s) => s.models);
  const setApiKey = useAiStore((s) => s.setApiKey);
  const setModel = useAiStore((s) => s.setModel);
  const baseUrlOverrides = useAiStore((s) => s.baseUrlOverrides);
  const setBaseUrlOverride = useAiStore((s) => s.setBaseUrlOverride);
  const preset = getProvider(providerId);
  const effectiveBaseUrl = baseUrlOverrides[preset.id] || preset.baseUrl;

  return (
    <div className="vl-settings-body">
      <div className="vl-settings-label">供应商</div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {PROVIDERS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="rounded-md border px-2.5 py-1.5 text-xs transition-colors"
            style={{
              borderColor:
                providerId === p.id ? "var(--vl-accent)" : "var(--vl-border)",
              background:
                providerId === p.id ? "var(--vl-accent-soft)" : "transparent",
              color: "var(--vl-text)",
            }}
            onClick={() => setProvider(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <input
          type="password"
          className="vl-settings-input"
          placeholder={`${preset.label} API Key(${preset.keyHint})`}
          value={keys[preset.id] ?? ""}
          onChange={(e) => setApiKey(e.target.value)}
        />
        <input
          className="vl-settings-input"
          list="vl-ai-models"
          placeholder="模型"
          value={models[preset.id] ?? preset.defaultModel}
          onChange={(e) => setModel(e.target.value)}
        />
        <datalist id="vl-ai-models">
          {preset.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </datalist>
        <div>
          <div className="mb-1 text-[11px]" style={{ color: "var(--vl-text-faint)" }}>
            Base URL
          </div>
          <input
            className="vl-settings-input"
            placeholder={preset.baseUrl || "https://…"}
            value={effectiveBaseUrl}
            onChange={(e) => setBaseUrlOverride(e.target.value)}
          />
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          className="rounded-md border px-2.5 py-1.5 text-xs transition-colors"
          style={{ borderColor: "var(--vl-border)", color: "var(--vl-text)" }}
          disabled={testing}
          onClick={() => {
            setTesting(true);
            setTestResult(null);
            complete("你是连通性测试助手。", "回复:连接正常")
              .then((text) =>
                setTestResult(`✓ 成功:${text.slice(0, 80)}`),
              )
              .catch((e: unknown) =>
                setTestResult(`✗ ${e instanceof Error ? e.message : String(e)}`),
              )
              .finally(() => setTesting(false));
          }}
        >
          {testing ? "测试中…" : "测试连接"}
        </button>
        {testResult && (
          <span
            className="flex-1 text-[11px] leading-snug"
            style={{
              color: testResult.startsWith("✓")
                ? "var(--vl-success)"
                : "var(--vl-danger)",
              wordBreak: "break-all",
            }}
          >
            {testResult}
          </span>
        )}
      </div>
      <p className="mt-2 text-[11px]" style={{ color: "var(--vl-text-faint)" }}>
        每个供应商独立记忆 Key、模型与 Base URL;模型可手填。选中文字后可
        优化/翻译/总结/扩写;⌘L 打开 AI 对话。
      </p>
    </div>
  );
}

// ── 快捷键 ────────────────────────────────────────────────

function ShortcutsTab() {
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const resetShortcuts = useShortcutStore((s) => s.resetShortcuts);

  return (
    <div className="vl-settings-body">
      <div className="flex items-center justify-between">
        <div className="vl-settings-label">全局快捷键</div>
        <button
          type="button"
          className="text-xs"
          style={{ color: "var(--vl-text-muted)" }}
          onClick={resetShortcuts}
        >
          重置默认
        </button>
      </div>
      <div className="flex flex-col gap-2">
        {(Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).map((action) => (
          <div key={action} className="flex items-center justify-between">
            <span className="text-xs" style={{ color: "var(--vl-text)" }}>
              {SHORTCUT_LABELS[action]}
            </span>
            <ShortcutInput action={action} value={shortcuts[action]} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px]" style={{ color: "var(--vl-text-faint)" }}>
        点击右侧按钮后按下新组合键;Esc 取消。编辑器内格式化快捷键(⌘1 标题、
        ⌘⌥C 代码块等)见 段落/格式 菜单。
      </p>
    </div>
  );
}

/** 快捷键捕获输入:点击进入录制,下一次按键成为新组合 */
function ShortcutInput({
  action,
  value,
}: {
  action: ShortcutAction;
  value: string;
}) {
  const setShortcut = useShortcutStore((s) => s.setShortcut);
  const [recording, setRecording] = useState(false);

  return (
    <button
      type="button"
      className="min-w-24 rounded-md border px-2 py-1 text-center font-mono text-xs transition-colors"
      style={{
        borderColor: recording ? "var(--vl-accent)" : "var(--vl-border)",
        background: recording ? "var(--vl-accent-soft)" : "transparent",
        color: recording ? "var(--vl-accent-text)" : "var(--vl-text)",
      }}
      onClick={() => setRecording(true)}
      onBlur={() => setRecording(false)}
      onKeyDown={(e) => {
        if (!recording) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setRecording(false);
          return;
        }
        const combo = comboFromEvent(e);
        if (combo && combo.includes("+")) {
          setShortcut(action, combo);
          setRecording(false);
        }
      }}
    >
      {recording ? "按下快捷键…" : value}
    </button>
  );
}


/** 云端 tab:服务器地址 + 登录态 + LDAP 登录表单(Task 21) */
function CloudTab() {
  const serverUrl = useCloudStore((s) => s.serverUrl);
  const setServerUrl = useCloudStore((s) => s.setServerUrl);
  const status = useCloudStore((s) => s.status);
  const me = useCloudStore((s) => s.me);
  const error = useCloudStore((s) => s.error);
  const loginLdap = useCloudStore((s) => s.loginLdap);
  const [draftUrl, setDraftUrl] = useState(serverUrl);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // 恢复过服务器地址但还没探测过 → 自动连接一次(否则按钮全禁死)
  useEffect(() => {
    if (serverUrl && status === "unconfigured") void useCloudStore.getState().probe();
  }, [serverUrl, status]);

  const dirty = draftUrl.trim() !== serverUrl;
  // 连接:地址有变化,或需要重连(未探测/出错)
  const connectDisabled = !dirty && status !== "unconfigured" && status !== "error";
  const loginReady = serverUrl !== "" && (status === "unauthed" || status === "error") && username && password && !busy;

  return (
    <div className="flex flex-col gap-3 pt-2 text-xs">
      <label className="flex flex-col gap-1">
        <span className="font-medium">服务器地址</span>
        <div className="flex gap-2">
          <input
            className="vl-input flex-1"
            value={draftUrl}
            placeholder="https://velora.example.com"
            onChange={(e) => setDraftUrl(e.target.value)}
          />
          <button
            className="vl-btn"
            disabled={connectDisabled}
            onClick={() => setServerUrl(draftUrl.trim())}
          >
            {status === "checking" ? "连接中…" : "连接"}
          </button>
        </div>
      </label>

      {status === "authed" ? (
        <div className="vl-settings-hint">
          已登录:{me?.displayName}({me?.username})
          {me?.feishuBound ? " · 飞书已绑定" : " · 飞书未绑定"}
        </div>
      ) : status === "checking" ? (
        <div className="vl-settings-hint">连接中…</div>
      ) : status === "error" ? (
        <div className="vl-settings-hint text-red-500">连接失败:{error}</div>
      ) : serverUrl !== "" ? (
        <div className="flex flex-col gap-2">
          <span className="font-medium">LDAP 登录</span>
          <input
            className="vl-input"
            placeholder="用户名"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <input
            className="vl-input"
            type="password"
            placeholder="密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {loginError ? <div className="text-red-500">{loginError}</div> : null}
          <button
            className="vl-btn"
            disabled={!loginReady}
            onClick={async () => {
              setBusy(true);
              setLoginError(null);
              try {
                await loginLdap(username, password);
              } catch (e) {
                setLoginError(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "登录中…" : "登录"}
          </button>
          <div className="vl-settings-hint">也可通过飞书扫码登录(见登录页)。</div>
        </div>
      ) : null}

      {status === "authed" ? <CloudDocList /> : null}
    </div>
  );
}

/** 云端文档列表:「打开到本地」建立本地↔云端映射并启动双向同步 */
function CloudDocList() {
  const myDocs = useCloudStore((s) => s.myDocs);
  const sharedDocs = useCloudStore((s) => s.sharedDocs);
  const bindings = useCloudStore((s) => s.bindings);
  const [opening, setOpening] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const boundDocIds = new Set(Object.values(bindings).map((b) => b.docId));

  const openToLocal = async (docId: number): Promise<void> => {
    if (opening !== null) return;
    setOpening(docId);
    setMessage(null);
    const { openCloudDocToLocal } = await import("../platform/cloudDownload");
    const r = await openCloudDocToLocal(docId);
    setOpening(null);
    if (r.ok === "cancel") return;
    setMessage(r.ok ? `已下载并建立同步:${r.path}` : r.error);
  };

  const row = (d: { id: number; title: string; updatedAt: string; role: string }): React.ReactNode => (
    <div key={d.id} className="flex items-center gap-2 border-b py-1.5 last:border-b-0" style={{ borderColor: "var(--vl-border)" }}>
      <span className="flex-1 truncate" title={d.title}>{d.title}</span>
      {boundDocIds.has(d.id) ? (
        <span className="vl-settings-hint" style={{ padding: 0 }}>已绑定本地</span>
      ) : null}
      <button
        className="vl-btn"
        style={{ fontSize: 11, padding: "2px 10px" }}
        disabled={opening !== null}
        title="下载到本地(含资产)并建立双向同步"
        onClick={() => void openToLocal(d.id)}
      >
        {opening === d.id ? "下载中…" : "打开到本地"}
      </button>
    </div>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium">云端文档(打开到本地即建立同步)</span>
      <div className="max-h-44 overflow-y-auto rounded-md p-1" style={{ background: "var(--vl-panel)" }}>
        {myDocs.map(row)}
        {sharedDocs.length > 0 ? (
          <div className="vl-settings-hint" style={{ padding: "4px 2px" }}>共享给我的:</div>
        ) : null}
        {sharedDocs.map(row)}
        {myDocs.length === 0 && sharedDocs.length === 0 ? (
          <div className="vl-settings-hint">云端暂无文档</div>
        ) : null}
      </div>
      {message ? <div className="vl-settings-hint">{message}</div> : null}
    </div>
  );
}
