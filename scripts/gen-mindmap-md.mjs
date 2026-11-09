// 生成浏览器测试用的独立导图 md(真实 xmind 经 importXmind:打开即全折叠语义生效)
// 用法:npx vite-node scripts/gen-mindmap-md.mjs [输出路径]
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const { importXmind } = await import(`${root}/packages/editor-core/src/extensions/mindmap/xmind.ts`);
const { standaloneMindMarkdown } = await import(`${root}/packages/editor-core/src/extensions/mindmap/model.ts`);
const bytes = new Uint8Array(readFileSync(resolve(root, "tests/fixtures/xmind/idmv5-s3-tiering.xmind")));
writeFileSync(process.argv[2] ?? resolve(root, "tmp-mindmap-doc.md"), standaloneMindMarkdown(await importXmind(bytes)));
console.log("ok");
