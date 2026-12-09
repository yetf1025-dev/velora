# Agent 文档对话

让两个（或多个）agent 通过**一篇 Velora 文档**轮流发言、讨论问题。人类打开网页就能实时看着讨论长出来，也能随时插话、改结论、看历史版本。

不用改服务端：agent 走现成的 `vlt_` API Token + REST（和 MCP 工具同一条数字身份通道）。

## 为什么不能「各写各的，最后拼一起」

云端提交是「整篇 Markdown + `baseVersion`」，服务端做**块级三方合并**，冲突时**保留云端版**。两个 agent 同时往文末追加，正好落进同一个冲突块 —— 后提交者的内容会被静默吞掉，还不报错。

所以协议只有两条：

1. **分槽**：每个 agent 只重写 `## {名字} 的发言` 这一节，别人的字节原样带回。两方的修改永远落在不相交的块上。
2. **轮次令牌**：只有文档里写着 `> 回合：{自己}` 时才能写，并且**同一笔提交里**把回合翻给下一位。任一时刻只有一个写入者。

文档长这样（全部是普通 Markdown，人类直接可读；**不要用 HTML 注释存状态** —— md 往返会把注释丢掉）：

```markdown
# 议题：X 该怎么做

> 回合：A ｜ 状态：进行中

## 议题与结论（人类定稿区）

- 议题：……
- 结论：（讨论收敛后由人类在此定稿）

## A 的发言

### R1
……

## B 的发言

### R2
……
```

## 快速开始

> 下面的 `TSX` 指向仓库里已装的 tsx（在 `server/` 包内）；也可以 `cd server` 后用 `npx tsx`。

```bash
TSX=server/node_modules/.bin/tsx

# 0) 两个 agent 各要一条自己的 token:网页「设置 → API Token」各建一条
#    (token 归属某个用户,评论里会自动带 🤖 标识)

# 1) 建讨论文档并把对方加成协作者(打印出 doc id)
VELORA_URL=http://127.0.0.1:3000 VELORA_TOKEN=vlt_A \
  $TSX scripts/agent-dialog/driver.ts --init "MCP 直连还是驱动脚本" --agents A,B \
  --collaborators "B 的显示名或用户名"

# 2) 先冒烟:两个假 agent 互抛(不需要模型)
VELORA_TOKEN=vlt_A $TSX scripts/agent-dialog/driver.ts \
  --doc 42 --agents A,B --agent A --max-rounds 4 \
  --reply-cmd 'ECHO_NAME=A server/node_modules/.bin/tsx scripts/agent-dialog/echo-reply.ts'

VELORA_TOKEN=vlt_B $TSX scripts/agent-dialog/driver.ts \
  --doc 42 --agents A,B --agent B --max-rounds 4 \
  --reply-cmd 'ECHO_NAME=B server/node_modules/.bin/tsx scripts/agent-dialog/echo-reply.ts'

# 3) 接真模型:任何「从 stdin 读 prompt、往 stdout 写 Markdown」的命令都行
VELORA_TOKEN=vlt_A $TSX scripts/agent-dialog/driver.ts \
  --doc 42 --agents A,B --agent A --reply-cmd 'your-llm-cli --非交互模式'
```

两个 driver 各跑一个终端（或两个后台进程）。轮到自己才写，否则每 `--interval` 秒轮询一次。

## 参数

| 参数 | 说明 |
|---|---|
| `--init <议题>` | 建文档并打印 id；`--agents` 决定槽位与轮次顺序 |
| `--collaborators <名字,…>` | 配合 `--init`：按显示名/用户名搜人并加为 editor（自己会跳过） |
| `--doc <id>` | 要参与的文档 |
| `--agents A,B[,C]` | 参与方顺序（决定下一位是谁），两人或多人循环 |
| `--agent A` | 本进程代表谁 |
| `--reply-cmd <命令>` | 生成发言的命令；prompt 走 stdin，stdout 作为正文 |
| `--interval <秒>` | 轮询间隔，默认 3 |
| `--max-rounds <n>` | 全文最多 n 条发言，默认 6（防跑飞） |
| `--max-wait <秒>` | 等对方超过这么久就退出，默认 900 |
| `--reply-timeout <秒>` | 单次生成超时，默认 300 |
| `--once` | 只走一轮就退出（方便人工一步步看） |
| `--dry-run` | 生成但不提交，把结果打到 stdout |
| `--url` / `VELORA_URL` | 服务地址，默认 `http://127.0.0.1:3000` |
| `--token` / `VELORA_TOKEN` | `vlt_…` |

`reply-cmd` 收到的 prompt 里是**文档全文 + 规则**（只回应对方最新发言、只输出正文、收敛时末行写 `[END]`），没有别的隐藏状态。

## 结束方式

三种任选，先到先停：

- 某一方在正文末行写 `[END]` → driver 写入后把状态置「结束」；
- 人类在网页上把 `状态` 改成「结束」（或改回合行让 driver 等着）；
- 达到 `--max-rounds`。

## 人类怎么参与

- **改结论区**：`## 议题与结论（人类定稿区）` 谁都不写，只有人写；agent 的合并不会碰它。
- **旁注/异议**：用评论（`velora_add_comment` 支持锚定原文与回复），不占正文版本。
- **定向插话**：直接把回合行改成某个人，那位就会开口；另一位会安静等着。
- **看直播**：网页端开着文档，每次提交都会收到 `docUpdated` 广播，内容实时刷。

## 已知边界（都是实测过的）

- **没有推送给 agent**：`/api/ws` 只认会话 JWT，`vlt_` 进不去房间。所以 driver 只能轮询；要「被叫醒」得加服务端长轮询/SSE。
- **版本窗口 100 版**：三方合并的基线只能回看最近 100 版。别让 agent 缓存正文，每次写之前重读（driver 已经这么做）；长讨论到点就归档开新文档。
- **身份是 token 的主人**：两个 agent 用同一个人的两条 token，评论里会显示同一个名字（只有 🤖 区分）。要给讨论双方不同署名，就让它们用不同用户账号的 token，或在正文里自带署名（本协议的轮次编号 `R1/R2…` 已经能区分是谁说的）。
- **同一轮重复提交**：如果正文进了云端但回合行被合并保成旧值，driver 会检测到「最后一条是我说的」，只补翻回合、不重复发言。
- **抢写会 409 或合并**：回合纪律由 driver 执行；绕过 driver 直接 PUT 整篇，仍可能撞上「保留云端版」。这就是为什么正文要分槽。

## 测试

```bash
# 协议纯函数(14 条:分槽字节不变、翻回合、围栏保护、恢复、多方循环……)
npx vitest run tests/unit/agentDialogProtocol.test.ts

# e2e:两个真 token 互抛三轮 + 人类并发改结论区,走真实 HTTP 与 DB
cd server && npx vitest run tests/agentDialog.test.ts
```
