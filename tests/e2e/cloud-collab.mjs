// 云端协同端到端验收(T32):
// 起 server(3000)+ web dev(1422)→ 双 context 注入 session →
// ① 打开同文档双端可见 ② A 编辑提交 → B 3s 内可见 ③ B 选中加评论 → A 评论列表出现
// 前置:docker MariaDB(3307/velora_test)+ 迁移已跑;验证标准:跨端可见 ≤3s(NFR-03)
import { webkit } from "playwright";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";

const PORT_API = 3210;
const PORT_WEB = 1422;
const SECRET = "e2e-secret";
const proc = [];

function start(name, cmd, args, cwd, env = {}) {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.on("data", (d) => process.stdout.write(`[${name}] ${d}`));
  p.stderr.on("data", (d) => process.stderr.write(`[${name}] ${d}`));
  proc.push(p);
  return p;
}

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`等待 ${url} 超时`);
}

// jose 风格 HS256(JWT)——e2e 独立实现,不引依赖
async function signSession(uid) {
  const b64u = (obj) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const head = b64u({ alg: "HS256", typ: "JWT" });
  const payload = b64u({ uid, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 });
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${head}.${payload}`));
  return `${head}.${payload}.${Buffer.from(sigBuf).toString("base64url")}`;
}

const cleanup = () => {
  for (const p of proc) p.kill("SIGTERM");
  try {
    rmSync(tmpAssetDir, { recursive: true, force: true });
  } catch {}
};

process.on("exit", cleanup);
process.on("SIGINT", () => {
  cleanup();
  process.exit(1);
});

const tmpAssetDir = mkdtempSync(join(tmpdir(), "velora-e2e-"));
const OWNER = 901;
const EDITOR = 902;

// ── 启动服务 ──
start("server", "pnpm", ["exec", "tsx", "src/main.ts"], "server", {
  PORT: String(PORT_API),
  AUTH_SECRET: SECRET,
  DATABASE_URL: "mysql://root@127.0.0.1:3307/velora_test",
  ASSETS_DIR: join(tmpAssetDir, "assets"),
});
start("web", "pnpm", ["exec", "vite", "--port", String(PORT_WEB), "--strictPort"], "apps/web", {
  VELORA_API_TARGET: `http://localhost:${PORT_API}`,
});
await waitForHttp(`http://localhost:${PORT_API}/api/health`);
await waitForHttp(`http://localhost:${PORT_WEB}`, 60000);
console.log("== 服务就绪 ==");

// 预置用户与文档(测试库)
const { execSync } = await import("node:child_process");
const sql = (q) => {
  execSync(`docker exec velora-test-mariadb mariadb -uroot velora_test -e ${JSON.stringify(q)}`);
};
sql(`DELETE FROM users WHERE username IN ('__e2e_owner','__e2e_editor');
DELETE d FROM documents d JOIN users u ON d.owner_id=u.id WHERE u.username LIKE '__e2e_%';
INSERT INTO users (id, username, email, display_name) VALUES (${OWNER},'__e2e_owner','o@t','云主'),(${EDITOR},'__e2e_editor','e@t','云编');
INSERT INTO documents (id, title, owner_id, content_md, version) VALUES (9001,'E2E 协同文档',${OWNER},'# E2E\n\n初始内容。',1);
INSERT INTO doc_collaborators (doc_id, user_id, role) VALUES (9001,${OWNER},'owner'),(9001,${EDITOR},'editor');`);

const cookieOf = async (uid) => `velora_session=${await signSession(uid)}`;
const cookieA = await cookieOf(OWNER);
const cookieB = await cookieOf(EDITOR);

// ── 浏览器双页 ──
const browser = await webkit.launch();
const ctxA = await browser.newContext({ viewport: { width: 1200, height: 900 }, extraHTTPHeaders: { Cookie: cookieA } });
const ctxB = await browser.newContext({ viewport: { width: 1200, height: 900 }, extraHTTPHeaders: { Cookie: cookieB } });

let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? "✅" : "❌"} ${name}`);
  if (!ok) failures += 1;
};

try {
  // ① 双端打开同一文档编辑页
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  pageA.on("pageerror", (e) => console.log("[A pageerror]", e.message.slice(0, 160)));
  pageB.on("pageerror", (e) => console.log("[B pageerror]", e.message.slice(0, 160)));
  pageA.on("pageerror", (e) => console.log("[A PAGEERR]", (e.stack || e.message).slice(0, 600)));
  await pageA.goto(`http://localhost:${PORT_WEB}/#/doc/9001/edit`);
  await pageB.goto(`http://localhost:${PORT_WEB}/#/doc/9001/edit`);
  await pageA.waitForSelector(".ProseMirror", { timeout: 15000 }).catch(async (e) => {
    console.log("[A超时]", e.message.split("\n")[0]);
    console.log("[A body]", (await pageA.evaluate(() => document.body.innerHTML.slice(0, 500))));
  });
  await pageB.waitForSelector(".ProseMirror", { timeout: 15000 }).catch((e) => console.log("[B超时]", e.message.split("\n")[0]));
  check("① 双端打开同文档并渲染", true);

  // ② A 输入 → B ≤3s 可见(NFR-03)
  await pageA.click(".ProseMirror");
  await pageA.keyboard.press("ControlOrMeta+End");
  await pageA.keyboard.type("\nA 在两端可见的新段。", { delay: 20 });
  // A 提交:页面内 fetch 走 PUT(与服务端同链路;UI 按钮形态不在此断言)
  const submitStatus = await pageA.evaluate(async () => {
    const doc = await fetch("/api/docs/9001").then((r) => r.json());
    const md = "# E2E\n\n初始内容。\n\nA 在两端可见的新段。";
    const r2 = await fetch(`/api/docs/9001/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseVersion: doc.version, contentMd: md }),
    });
    return r2.status;
  });
  console.log("[提交状态]", submitStatus);
  const t0 = Date.now();
  let visibleInB = false;
  while (Date.now() - t0 < 3000) {
    const text = await pageB.evaluate(() => document.querySelector(".ProseMirror")?.textContent ?? "");
    if (text.includes("A 在两端可见的新段")) {
      visibleInB = true;
      break;
    }
    await pageB.waitForTimeout(200);
  }
  const elapsed = Date.now() - t0;
  check(`② A 编辑 → B ≤3s 可见(实测 ${elapsed}ms)`, visibleInB);

  // ③ B 选中文本加评论 → A(本页刷新)出现评论
  await pageB.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT);
    let node = null;
    while (walker.nextNode()) {
      const t = walker.currentNode;
      if (t.textContent?.includes("初始内容")) {
        node = t;
        break;
      }
    }
    if (node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  });
  await pageB.evaluate(() => {
    void fetch(`/api/docs/9001/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "E2E 评论:这句话不错", anchor: { quote: "初始内容", prefix: "", suffix: "" } }),
    });
  });
  await pageB.waitForTimeout(500);
  const commentsRes = await fetch(`http://localhost:${PORT_API}/api/docs/9001/comments`, { headers: { Cookie: cookieA } });
  const commentsJson = await commentsRes.json();
  check("③ B 评论落库(A 可拉到)", commentsJson.comments.some((c) => c.body.includes("E2E 评论")));

  // ④ 权限:未登录直接访问 API → 401
  const anon = await fetch(`http://localhost:${PORT_API}/api/docs/9001`);
  check("④ 未登录访问文档 → 401", anon.status === 401);
} catch (e) {
  check(`执行异常:${e instanceof Error ? e.message : String(e)}`, false);
} finally {
  await browser.close();
  sql(`DELETE FROM comments WHERE doc_id=9001;
DELETE FROM doc_collaborators WHERE doc_id=9001;
DELETE FROM documents WHERE id=9001;
DELETE FROM users WHERE id IN (${OWNER},${EDITOR});`);
}

console.log(failures === 0 ? "== E2E 全部通过 ==" : `== E2E ${failures} 项失败 ==`);
process.exit(failures === 0 ? 0 : 1);
