/**
 * Velora 文档对话协议 —— 纯函数,不做任何 I/O。
 *
 * 为什么需要协议:云端提交是「整篇 Markdown + baseVersion」,服务端做**块级三方合并**,
 * 冲突时保留云端版。两个 agent 同时改同一处(比如都往文末追加)会落进同一个冲突块,
 * 后提交者的内容被静默吞掉。所以约定两个结构性规则:
 *
 * 1. 分槽:每个 agent 只重写「## {名字} 的发言」这一节,其余字节原样带回。
 *    两方的修改永远落在不相交的块上,合并是精确的。
 * 2. 轮次令牌:只有 `> 回合：{自己}` 时才能写,并且在同一笔提交里翻给下一位。
 *    任一时刻只有一个写入者,从根上消除并发。
 *
 * 文档形状(人类可读,机器可解析,不依赖 HTML 注释 —— md 往返会把注释丢掉):
 *
 *   # 议题：……
 *   > 回合：A ｜ 状态：进行中
 *   ## 议题与结论（人类定稿区）
 *   ## A 的发言
 *   ### R1
 *   ## B 的发言
 *   ### R2
 */

export type Section = {
  /** `## ` 之后的标题文本 */
  heading: string;
  /** 标题行末尾到下一个 `## ` 之间的原文(含首尾换行,便于原样带回) */
  raw: string;
  /** 该节在全文中的绝对起止偏移(含标题行) */
  start: number;
  end: number;
  /** 属于哪个 agent 的槽位(标题形如「A 的发言」时) */
  agent: string | null;
};

export type DialogMessage = { round: number; agent: string };

export type DialogState = {
  /** 当前该谁写;协议缺行时为 null */
  turn: string | null;
  status: "进行中" | "结束";
  sections: Section[];
  messages: DialogMessage[];
  /** 全文最大轮次,0 表示还没有发言 */
  maxRound: number;
};

export class DialogProtocolError extends Error {
  code: "NO_TURN_LINE" | "NOT_MY_TURN" | "NO_SLOT" | "ENDED" | "EMPTY_REPLY" | "UNKNOWN_AGENT";
  constructor(
    code: DialogProtocolError["code"],
    message: string,
  ) {
    super(message);
    this.name = "DialogProtocolError";
    this.code = code;
  }
}

const TURN_RE = /^>\s*回合[：:]\s*(\S+)/;
const STATUS_FIELD_RE = /状态[：:]\s*(\S+)/;
const H2_RE = /^##\s+/;
const ROUND_RE = /^###\s*R(\d+)(?:\s|$)/;
const SLOT_RE = /^(.+?)\s*的发言$/;
const FENCE_RE = /^\s*(```|~~~)/;

type Scan = {
  lines: string[];
  lineStarts: number[];
  /** 与 lines 等长:该行是否位于围栏代码块内(围栏行本身算内) */
  inFence: boolean[];
};

/** 逐行扫描并标记围栏:代码块里的 `## ` / `### R1` 不能当成结构 */
function scan(md: string): Scan {
  const lines = md.split("\n");
  const lineStarts: number[] = [];
  const inFence: boolean[] = [];
  let offset = 0;
  let fence = false;
  for (const line of lines) {
    lineStarts.push(offset);
    if (FENCE_RE.test(line)) {
      inFence.push(true);
      fence = !fence;
    } else {
      inFence.push(fence);
    }
    offset += line.length + 1; // + "\n"
  }
  return { lines, lineStarts, inFence };
}

/** 解析文档状态(回合、状态、槽位、轮次) */
export function parseState(md: string): DialogState {
  const { lines, lineStarts, inFence } = scan(md);
  const sections: Section[] = [];
  const messages: DialogMessage[] = [];

  let turn: string | null = null;
  let status: "进行中" | "结束" = "进行中";

  // 先收集 `## ` 切点
  const h2: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (inFence[i]) continue;
    if (H2_RE.test(lines[i])) h2.push(i);
    if (turn === null) {
      const m = lines[i].match(TURN_RE);
      if (m) turn = m[1];
    }
    if (lines[i].startsWith(">")) {
      const st = lines[i].match(STATUS_FIELD_RE);
      if (st && st[1] === "结束") status = "结束";
    }
  }

  for (let k = 0; k < h2.length; k++) {
    const idx = h2[k];
    const start = lineStarts[idx];
    const end = k + 1 < h2.length ? lineStarts[h2[k + 1]] : md.length;
    const heading = lines[idx].replace(H2_RE, "").trim();
    const slot = heading.match(SLOT_RE);
    const section: Section = {
      heading,
      raw: md.slice(start + lines[idx].length, end),
      start,
      end,
      agent: slot ? slot[1] : null,
    };
    sections.push(section);
    if (!section.agent) continue;
    // 本节内的轮次标题
    for (let i = idx + 1; i < lines.length && lineStarts[i] < end; i++) {
      if (inFence[i]) continue;
      const r = lines[i].match(ROUND_RE);
      if (r) messages.push({ round: Number(r[1]), agent: section.agent });
    }
  }

  const maxRound = messages.reduce((m, x) => Math.max(m, x.round), 0);
  // 按轮次排序 = 时间顺序(文档里按槽位分节,读取顺序本身不是时间顺序)
  messages.sort((a, b) => a.round - b.round);
  return { turn, status, sections, messages, maxRound };
}

/** 槽位标题(协议规定的唯一写法) */
export function slotHeading(agent: string): string {
  return `${agent} 的发言`;
}

/** 找某个 agent 的槽位 */
export function sectionOf(state: DialogState, agent: string): Section | null {
  return state.sections.find((s) => s.agent === agent) ?? null;
}

/** 某 agent 最后一条发言的轮次;没发过返回 0 */
export function myLastRound(state: DialogState, agent: string): number {
  return state.messages.reduce((m, x) => (x.agent === agent ? Math.max(m, x.round) : m), 0);
}

/** 全文最后一条是我说的:说明正文已进云端,只剩回合行没翻(合并残留) */
export function needsTurnRepair(state: DialogState, agent: string): boolean {
  const mine = myLastRound(state, agent);
  return mine > 0 && mine === state.maxRound;
}

/** 现在能不能写:不能写时带上给人看的原因 */
export function checkTurn(
  md: string,
  agent: string,
): { canWrite: boolean; reason?: string; state: DialogState } {
  const state = parseState(md);
  if (state.status === "结束") return { canWrite: false, reason: "讨论状态为「结束」", state };
  if (state.turn === null) return { canWrite: false, reason: "文档缺少 `> 回合：…` 行", state };
  if (state.turn !== agent) return { canWrite: false, reason: `当前回合是 ${state.turn}`, state };
  if (!sectionOf(state, agent)) {
    return { canWrite: false, reason: `缺少「## ${slotHeading(agent)}」槽位`, state };
  }
  return { canWrite: true, state };
}

export type ApplyReplyOptions = {
  agent: string;
  /** 参与方顺序,用于把回合翻给下一位(>=2) */
  agents: string[];
  reply: string;
  /** 收敛标记:回复末行单独写它 → 状态置「结束」 */
  endMarker?: string;
};

export type ApplyReplyResult = {
  md: string;
  round: number;
  /** 翻给谁;结束时为「结束」 */
  turn: string;
  ended: boolean;
  /** true = 追加了新发言;false = 只修复了回合行(见 repaired) */
  appended: boolean;
  /** 自己的发言已在云端(上次提交只丢了回合行),这次只把回合翻给下一位 */
  repaired: boolean;
};

/**
 * 把一条回复写进自己那一节,并在同一次输出里翻回合。
 * 只改动 [槽位起点, 槽位终点) 与回合行两处,其余字节逐字保留。
 */
export function applyReply(md: string, opts: ApplyReplyOptions): ApplyReplyResult {
  const { agent, agents, reply } = opts;
  const endMarker = opts.endMarker ?? "[END]";

  if (!agents.includes(agent)) {
    throw new DialogProtocolError("UNKNOWN_AGENT", `agent「${agent}」不在参与方 [${agents.join(", ")}] 里`);
  }
  const state = parseState(md);
  if (state.status === "结束") {
    throw new DialogProtocolError("ENDED", "讨论已结束,不再接受发言");
  }
  if (state.turn === null) {
    throw new DialogProtocolError("NO_TURN_LINE", "文档缺少 `> 回合：…` 行,无法确定轮次");
  }
  if (state.turn !== agent) {
    throw new DialogProtocolError("NOT_MY_TURN", `当前回合是「${state.turn}」,不是「${agent}」`);
  }
  const slot = sectionOf(state, agent);
  if (!slot) {
    throw new DialogProtocolError(
      "NO_SLOT",
      `找不到槽位「## ${slotHeading(agent)}」;文档结构必须固定,不能自己新增小节`,
    );
  }

  // 恢复:全文最后一条发言就是我 → 上次提交的正文进了云端,但回合行被合并保成了旧值
  // (两个 agent 同改回合行时的典型残留)。只翻回合,不再重复发言。
  if (needsTurnRepair(state, agent)) {
    const myLast = myLastRound(state, agent);
    const turnTo = nextAgent(agents, agent, false);
    return {
      md: setTurnLine(md, turnTo, false),
      round: myLast,
      turn: turnTo,
      ended: false,
      appended: false,
      repaired: true,
    };
  }

  const round = state.maxRound + 1;

  // 剥掉收敛标记,空回复视为协议错误(避免空转)
  const lines = reply.replace(/\r\n/g, "\n").trimEnd().split("\n");
  let ended = false;
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length > 0 && lines[lines.length - 1].trim() === endMarker) {
    lines.pop();
    ended = true;
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  }
  const text = lines.join("\n").trim();
  if (!text) {
    throw new DialogProtocolError("EMPTY_REPLY", "回复正文为空(收敛时也至少要写一句结论)");
  }

  const body = slot.raw.trim();
  const newSlot =
    `## ${slot.heading}` +
    (body ? `\n\n${body}` : "") +
    `\n\n### R${round}\n\n${text}\n\n`;
  let out = md.slice(0, slot.start) + newSlot + md.slice(slot.end);

  const turnTo = nextAgent(agents, agent, ended);
  out = setTurnLine(out, turnTo, ended);

  return { md: out, round, turn: turnTo, ended, appended: true, repaired: false };
}

/** 轮次翻给谁;结束时返回「结束」 */
function nextAgent(agents: string[], agent: string, ended: boolean): string {
  if (ended) return "结束";
  const i = agents.indexOf(agent);
  return agents[(i + 1) % agents.length];
}

/** 只改回合行:回合值、以及(结束时)状态值;行内其他标注原样保留 */
function setTurnLine(md: string, turnTo: string, ended: boolean): string {
  const { lines, lineStarts, inFence } = scan(md);
  for (let i = 0; i < lines.length; i++) {
    if (inFence[i]) continue;
    if (!TURN_RE.test(lines[i])) continue;
    let line = lines[i].replace(/(回合[：:]\s*)(\S+)/, (_m, p1: string) => p1 + turnTo);
    if (ended) {
      if (/状态[：:]\s*\S+/.test(line)) {
        line = line.replace(/(状态[：:]\s*)\S+/, (_m, p1: string) => p1 + "结束");
      } else {
        line = `${line.trimEnd()} ｜ 状态：结束`;
      }
    }
    const start = lineStarts[i];
    return md.slice(0, start) + line + md.slice(start + lines[i].length);
  }
  throw new DialogProtocolError("NO_TURN_LINE", "文档缺少 `> 回合：…` 行");
}

/** 生成初始文档(人类发议题时用,--init 与测试共用) */
export function renderTemplate(topic: string, agents: string[]): string {
  if (agents.length < 2) throw new Error("至少需要两个参与方");
  const parts = [
    `# 议题：${topic}`,
    `> 回合：${agents[0]} ｜ 状态：进行中`,
    "## 议题与结论（人类定稿区）",
    `- 议题：${topic}\n- 结论：（讨论收敛后由人类在此定稿）`,
    ...agents.map((a) => `## ${slotHeading(a)}`),
  ];
  return parts.join("\n\n") + "\n";
}

/** 给 reply 命令的 prompt:全文是唯一事实来源,不缓存 */
export function renderPrompt(md: string, agent: string, agents: string[]): string {
  const others = agents.filter((a) => a !== agent);
  return [
    `你是「${agent}」,正在与 ${others.map((a) => `「${a}」`).join("、")} 通过一篇 Velora 文档讨论问题。`,
    "",
    "规则:",
    "1. 只回应对方最新的发言,不要重复对方已说过的内容。",
    "2. 只输出你这一轮的发言正文(Markdown),不要输出标题、回合行、`## … 的发言` 这类文档结构。",
    "3. 如果认为讨论已经收敛,正文最后单独一行写 [END]。",
    "",
    "当前文档全文:",
    "---",
    md.trimEnd(),
    "---",
  ].join("\n");
}
