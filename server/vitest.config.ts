import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 15000,
    // 集成测试共享外部 MariaDB,并行文件会触发 InnoDB 死锁/清理竞争(服务端已有死锁重试,此处顺序执行兜底)
    fileParallelism: false,
    server: {
      deps: { inline: ["@velora/editor-core"] },
    },
  },
});
