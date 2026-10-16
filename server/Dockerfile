# Velora server(api):node slim + pnpm(内网用 npmmirror)
FROM node:22-slim
WORKDIR /app
RUN corepack enable && npm config set registry https://registry.npmmirror.com

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY server/package.json ./server/
COPY packages/editor-core/package.json ./packages/editor-core/

RUN pnpm install --frozen-lockfile --filter server... --filter @velora/editor-core

COPY packages/editor-core ./packages/editor-core
COPY server ./server

WORKDIR /app/server
EXPOSE 3000
CMD ["pnpm", "exec", "tsx", "src/main.ts"]
