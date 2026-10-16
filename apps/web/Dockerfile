# Velora web:构建静态产物(由 nginx 托管,不独立起容器)
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/
COPY packages/editor-core/package.json ./packages/editor-core/
RUN pnpm install --frozen-lockfile --filter @velora/web... --filter @velora/editor-core

COPY packages/editor-core ./packages/editor-core
COPY apps/web ./apps/web
RUN pnpm --filter @velora/web exec tsc --noEmit && pnpm --filter @velora/web build

FROM alpine:3.20
COPY --from=build /app/apps/web/dist /web-dist
