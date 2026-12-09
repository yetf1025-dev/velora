#!/usr/bin/env node
/**
 * 让两个(或多个)agent 通过一篇 Velora 文档轮流对话的驱动器。
 * 协议见 ./protocol.ts;本文件只负责 I/O:REST 读写 + 调用模型命令 + 轮询等待。
 *
 * 用法(先看 README.md):
 *   # 1. 建文档
 *   VELORA_TOKEN=vlt_… npx tsx scripts/agent-dialog/driver.ts --init "选型讨论" --agents A,B
 *   # 2. 每个 agent 起一个进程(各用各的 token)
 *   VELORA_TOKEN=vlt_A… npx tsx scripts/agent-dialog/driver.ts \
 *     --doc 42 --agents A,B --agent A --reply-cmd 'my-llm-cli --stdin-only'
 *
 * reply-cmd 从 stdin 收 prompt(文档全文 + 规则),stdout 输出本轮发言正文。
 * 结束条件:任一 agent 在正文末行写 [END]、人类把状态改成「结束」、或达到 --max-rounds。
 */
import { spawn } from "node:child_process";
import { applyReply, checkTurn, needsTurnRepair, parseState, renderPrompt, renderTemplate } from "./protocol";

type Flags = Record<string, string | true>;

function parseArgs(argv: string[]): Flags {
  const out: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`不认识的参数:${a}`);
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const num = (v: string | true | undefined, dflt: number): number => {
  if (typeof v !== "string") return dflt;
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
};

const log = (agent: string, msg: string): void => {
  console.log(`[${agent}] ${new Date().toISOString().slice(11, 19)} ${msg}`);
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Doc = {
  id: number;
  title: string;
  contentMd: string;
  version: number;
  canEdit: boolean;
};
type PutResult = {
  version: number;
  merged?: boolean;
  contentMd?: string;
  conflicts?: { base?: string; ours?: string; theirs?: string }[];
};

async function request<T>(base: string, path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // 非 JSON(网关错误页之类):原样带进错误信息
  }
  if (!res.ok) {
    const e = body as { error?: { code?: string; message?: string } } | null;
    const err = new Error(
      `HTTP ${res.status} ${e?.error?.code ?? ""} ${e?.error?.message ?? (text || res.statusText)}`.trim(),
    ) as Error & { status?: number; body?: unknown };
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body as T;
}

function runReplyCmd(cmd: string, prompt: string, timeoutSec: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { shell: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`reply-cmd 超过 ${timeoutSec}s 未结束,已杀掉`));
    }, timeoutSec * 1000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`reply-cmd 退出码 ${code}:${err.trim().slice(-500) || "(无 stderr)"}`));
    });
    child.stdin.end(prompt);
  });
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const base = (typeof args.url === "string" ? args.url : process.env.VELORA_URL) ?? "http://127.0.0.1:3000";
  const token = (typeof args.token === "string" ? args.token : process.env.VELORA_TOKEN) ?? "";
  if (!token) throw new Error("缺少 token:设 VELORA_TOKEN 或传 --token");

  const agents = String(args.agents ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (agents.length < 2) throw new Error("--agents 需要至少两个参与方,如 --agents A,B");

  // ---- 建文档 ----
  if (typeof args.init === "string") {
    const topic = args.init;
    const doc = await request<{ id: number; version: number }>(base, "/api/docs", token, {
      method: "POST",
      body: JSON.stringify({ title: topic, contentMd: renderTemplate(topic, agents) }),
    });
    console.log(`已创建讨论文档 id=${doc.id} v${doc.version} 「${topic}」(参与方:${agents.join(", ")})`);

    // 把其他参与方加成 editor(传名字;自己会跳过,避免把 owner 降级)
    const wanted = String(args.collaborators ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (wanted.length > 0) {
      const me = await request<{ id: number; displayName: string }>(base, "/api/me", token);
      for (const q of wanted) {
        const found = await request<{ users: { id: number; username: string; displayName: string }[] }>(
          base,
          `/api/users/search?q=${encodeURIComponent(q)}`,
          token,
        );
        const hit =
          found.users.find((u) => u.displayName === q || u.username === q) ??
          (found.users.length === 1 ? found.users[0] : null);
        if (!hit) {
          throw new Error(`找不到协作者「${q}」;可用 --collaborators 传显示名或用户名(多个用逗号分隔)`);
        }
        if (hit.id === me.id) {
          console.log(`跳过「${hit.displayName}」:文档所有者本身就是你,不能改成 editor`);
          continue;
        }
        await request(base, `/api/docs/${doc.id}/collaborators`, token, {
          method: "POST",
          body: JSON.stringify({ userId: hit.id, role: "editor" }),
        });
        console.log(`已添加协作者「${hit.displayName}」(editor)`);
      }
    }

    console.log(`下一步:在网页端补全「议题与结论」,然后每个 agent 各跑一个 driver。`);
    return 0;
  }

  // ---- 轮询/对话 ----
  const agent = typeof args.agent === "string" ? args.agent : "";
  if (!agent) throw new Error("缺少 --agent(本进程代表谁)");
  if (!agents.includes(agent)) throw new Error(`--agent「${agent}」不在 --agents [${agents.join(", ")}] 里`);
  const docId = num(args.doc, NaN);
  if (!Number.isInteger(docId) || docId <= 0) throw new Error("缺少 --doc(文档 id,可由 --init 输出)");

  const replyCmd = typeof args["reply-cmd"] === "string" ? args["reply-cmd"] : "";
  const interval = num(args.interval, 3) * 1000;
  const maxRounds = num(args["max-rounds"], 6);
  const maxWait = num(args["max-wait"], 900) * 1000;
  const replyTimeout = num(args["reply-timeout"], 300);
  const once = args.once === true;
  const dryRun = args["dry-run"] === true;

  log(agent, `连接 ${base},文档 ${docId},参与方 ${agents.join("/")}`);
  let lastProgress = Date.now();
  let staleRetries = 0;

  while (true) {
    const doc = await request<Doc>(base, `/api/docs/${docId}`, token);
    if (!doc.canEdit) throw new Error(`当前身份对文档 ${docId} 没有编辑权限(canEdit=false)`);

    const state = parseState(doc.contentMd);
    if (state.status === "结束") {
      log(agent, `讨论已结束(v${doc.version},共 ${state.maxRound} 条发言)`);
      return 0;
    }
    if (state.maxRound >= maxRounds) {
      log(agent, `已到 --max-rounds=${maxRounds}(当前 ${state.maxRound} 条),停止`);
      return 0;
    }
    if (state.turn !== agent) {
      if (Date.now() - lastProgress > maxWait) {
        throw new Error(`等待 ${state.turn ?? "(缺少回合行)"} 超过 ${Math.round(maxWait / 1000)}s,退出`);
      }
      log(agent, `等待 ${state.turn ?? "?"}(v${doc.version},已 ${state.maxRound} 条)`);
      await sleep(interval);
      continue;
    }

    const chk = checkTurn(doc.contentMd, agent);
    if (!chk.canWrite) {
      // 回合行指向自己但结构不完整:重读也修不好,直接报错,别空转
      throw new Error(`轮到 ${agent} 但无法写入:${chk.reason}`);
    }
    // 两种「轮到我了」:
    // ① 合并残留 —— 正文已进云端,只剩回合行没翻,不需要再调模型;
    // ② 正常一轮 —— 调模型生成发言,连同回合行一起提交。
    let applied: ReturnType<typeof applyReply>;
    if (needsTurnRepair(state, agent)) {
      applied = applyReply(doc.contentMd, { agent, agents, reply: "" });
      log(agent, `R${applied.round} 正文已在云端(上次只丢了回合行),本轮只补翻回合 → ${applied.turn}`);
    } else {
      if (!replyCmd) throw new Error(`轮到 ${agent} 了,但没有 --reply-cmd(拿什么生成发言?)`);
      log(agent, `轮到我(v${doc.version},R${state.maxRound + 1}),生成发言…`);
      const reply = await runReplyCmd(replyCmd, renderPrompt(doc.contentMd, agent, agents), replyTimeout);
      applied = applyReply(doc.contentMd, { agent, agents, reply });
      if (dryRun) {
        console.log(applied.md);
        log(agent, `--dry-run:未提交(R${applied.round},下一个 ${applied.turn})`);
        return 0;
      }
    }

    try {
      const res = await request<PutResult>(base, `/api/docs/${docId}/content`, token, {
        method: "PUT",
        body: JSON.stringify({ baseVersion: doc.version, contentMd: applied.md }),
      });
      staleRetries = 0;
      lastProgress = Date.now();
      const mergedNote = res.merged ? "(服务端做了三方合并)" : "";
      log(agent, `已提交 R${applied.round} → v${res.version}${mergedNote};下一个:${applied.turn}`);
      if (res.conflicts && res.conflicts.length > 0) {
        log(agent, `注意:${res.conflicts.length} 处冲突,服务端保留了云端版,建议重读复核`);
      }
      if (applied.ended) {
        log(agent, "已写入 [END],讨论结束");
        return 0;
      }
      if (once) {
        log(agent, "--once:本进程只写一轮,退出");
        return 0;
      }
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status !== 409) throw e;
      staleRetries++;
      if (staleRetries > 3) throw new Error(`连续 4 次版本冲突,放弃:${(e as Error).message}`);
      log(agent, `版本冲突(${(e as Error).message}),重读后重试`);
      await sleep(interval);
    }
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(`[driver] ${(e as Error).message}`);
    process.exitCode = 1;
  });
