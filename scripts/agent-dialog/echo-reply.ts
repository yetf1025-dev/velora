#!/usr/bin/env node
/**
 * 冒烟用的假 agent:从 stdin 读 driver 给的 prompt,吐一句固定格式的回复。
 * 不接任何模型,用来验证「两个进程轮流通过文档对话」这条链路本身是通的。
 *
 *   ECHO_NAME=A npx tsx scripts/agent-dialog/driver.ts --doc 42 --agents A,B --agent A \
 *     --reply-cmd 'ECHO_NAME=A npx tsx scripts/agent-dialog/echo-reply.ts'
 */
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d: string) => (input += d));
process.stdin.on("end", () => {
  const name = process.env.ECHO_NAME ?? "echo";
  const rounds = (input.match(/^### R\d+/gm) ?? []).length;
  console.log(`我是 ${name},这是第 ${rounds + 1} 条发言。`);
  console.log("");
  console.log(`我同意把讨论限制在各自的「## ${name} 的发言」小节里,这样合并不会互相覆盖。`);
  console.log(`若这是最后一条,检查一下回合行是否已经翻给对方。`);
});
