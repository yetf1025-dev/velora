import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@velora/editor-core": fileURLToPath(new URL("../../packages/editor-core/src", import.meta.url)),
    },
  },
  server: {
    port: 1422,
    proxy: {
      "/api/ws": { target: process.env.VELORA_API_TARGET ?? "http://localhost:3000", ws: true },
      "/api": process.env.VELORA_API_TARGET ?? "http://localhost:3000",
      "/assets": process.env.VELORA_API_TARGET ?? "http://localhost:3000",
    },
  },
  test: { environment: "happy-dom", include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"] },
});
