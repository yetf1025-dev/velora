# Velora server(api):node 24 + tsx 运行 TS 源码(内部工具,免构建产物)
FROM node:24-alpine
WORKDIR /app

# pnpm workspace:复制 workspace 清单与包源码
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY server/package.json ./server/
COPY packages/editor-core/package.json ./packages/editor-core/

RUN pnpm install --frozen-lockfile --filter server... --filter @velora/editor-core

COPY packages/editor-core ./packages/editor-core
COPY server ./server

WORKDIR /app/server
EXPOSE 3000
CMD ["pnpm", "exec", "tsx", "src/main.ts"]
