import { describe, it } from "vitest";

/**
 * 大文档编辑性能基线
 *
 * 注: 这些测试需要在真实编辑器环境中运行
 * TODO: 集成到 e2e 测试或实际应用性能监控中
 *
 * 性能卡点参考值:
 * - 初始加载 10k 行 < 1000ms
 * - 插入段落 < 100ms
 * - 删除段落 < 100ms
 * - 序列化 Markdown < 400ms
 */
describe("大文档编辑性能", () => {
  it.todo("应在 1000ms 内加载 10k 行文档");
  it.todo("应在 100ms 内插入段落");
  it.todo("应在 100ms 内删除段落");
  it.todo("应在 400ms 内序列化为 Markdown");
  it.todo("应跟踪内存占用 < 50MB");
});
