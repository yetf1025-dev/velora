#!/usr/bin/env bash
# 服务端生产打包:esbuild bundle(纯 JS 零依赖,node:22-slim 直接挂载运行)。
# 产物:deploy/runtime/server-dist/{main.js,migrate.js,package.json}
# 用法:./deploy/build-server.sh && rsync -a deploy/runtime/server-dist/ <server>:/opt/velora/deploy/runtime/server-dist/
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=deploy/runtime/server-dist
mkdir -p "$OUT"
ESBUILD=server/node_modules/.bin/esbuild
[ -x "$ESBUILD" ] || ESBUILD=npx

"$ESBUILD" server/src/main.ts \
  --bundle --platform=node --target=node22 \
  --format=cjs --outfile="$OUT/main.js" \
  --external:fsevents --legal-comments=none

"$ESBUILD" server/src/scripts/migrate.ts \
  --bundle --platform=node --target=node22 \
  --format=cjs --outfile="$OUT/migrate.js" \
  --external:fsevents --legal-comments=none

echo '{"name":"velora-server-dist","version":"0.1.0","private":true}' > "$OUT/package.json"
# 迁移目录随包(migrate.js 从 ./drizzle 按序执行)
rm -rf "$OUT/drizzle"
cp -r server/drizzle "$OUT/drizzle"
echo "built: $OUT (main.js $(du -h "$OUT/main.js" | cut -f1), migrate.js $(du -h "$OUT/migrate.js" | cut -f1))"
