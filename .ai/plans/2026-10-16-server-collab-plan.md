---
title: Velora 服务端协同实施计划
date: 2026-10-16
feature: server-collab
design: .ai/server/designs/2026-10-15-server-collab-design.md
status: completed
readyAt: "2026-10-16"
stepsCompleted: [exec-step-01-load]
---

# Velora 服务端协同实施计划

## 0. 初始化记录(Step 1)

**设计文档**:`.ai/server/designs/2026-10-15-server-collab-design.md`(approved,commit b4385f3)

**项目现状基线**:
- 分支 main,工作区干净
- 测试基线:23 文件,336 通过 / **5 失败**(`tests/compatibility/batch-content.test.ts`,真实文件内容不丢失断言,既有失败,与本次无关但属保真领域,列为 T0 基线确认项)

**架构基线**(来自设计文档):
- pnpm workspace monorepo:`packages/editor-core` + `apps/desktop` + `apps/web` + `server/`
- 服务端:Hono + Drizzle + MariaDB + ws;认证自建(ldapjs + 飞书 OAuth + session)
- 协同:段落锁 + 视图级实时 + 基线乐观锁;云端真相源,本地为同步端点
- 部署:Docker Compose(nginx + api + web + mariadb),参照 skill-hub

(进行中)

## 1. 架构决策(Step 2,用户已确认)

### AD-01: monorepo 轻量重组
- **决策**:根目录保留桌面端全部结构(src/、src-tauri/、vite.config 零搬迁),新增 pnpm-workspace.yaml + packages/editor-core + apps/web + server/;桌面端经 alias `@velora/editor-core` 引用
- **备选**:完整重组为 apps/desktop/(src-tauri 迁移风险)
- **理由**:src-tauri/Tauri 配置零改动;workspace 收益不减

### AD-02: 同步广播=整篇推送+选区恢复
- **决策**:提交后服务端 ws 广播整篇 md(<100KB);客户端按块 id 重建文档并恢复光标
- **备选**:块级增量 diff
- **理由**:2~5 人并发下延迟可忽略;保真链路唯一

### AD-03: 段落锁块标识=客户端临时稳定 id,不落 md
- **决策**:Tiptap plugin 为顶层块生成会话内稳定 id(节点 attr,序列化剥离);锁/提交均带此 id
- **备选**:服务端块 id 映射表(服务端需理解文档结构);内容 hash(编辑中不稳定)
- **理由**:锁是会话内易失状态;md 保持纯净

### AD-04: 资产路径云端改写、导出还原
- **决策**:上云时相对路径资产上传→正文改写 `/assets/{assetId}/{filename}`,doc_assets.src_path 存原路径;导出反向映射打包 zip;外链/绝对路径不处理

### AD-05: 认证与会话
- **决策**:session=HttpOnly JWT cookie(jose,7 天);LDAP=ldapjs(服务账号 search+用户 bind,参照 skill-hub);飞书 OAuth 直接 fetch OpenAPI(不引官方 SDK,仅 token/user/发消息三接口);邮箱匹配自动合并,否则绑定引导

### AD-06: 段落锁内存态
- **决策**:锁表=服务端内存 Map;ws 断开立即释放;TTL 30s/心跳 10s;服务重启锁清空(符合无高可用要求)

### 继承设计文档的决策
表结构 users/documents/doc_collaborators/doc_assets/comments;错误码 401/403/409/423;zustand cloudStore;Hono+Drizzle+MariaDB+ws;Docker Compose 部署

### 项目约定(已确认)
- TypeScript strict 模式;tsconfig include: src
- 测试: vitest,目录 tests/{unit,roundtrip,compatibility,e2e,perf,fixtures}
- 提交信息:中文一行式,可带 type 前缀(fix:/docs:)
- 无 eslint 配置(靠 tsc strict + 代码评审)

## 2. 任务拆解(Step 3)

> 任务粒度遵循 task-right-sizing 四属性;TDD 内嵌;命令均可直接执行。
> 通用约定:根目录测试 `npx vitest run <file>`;子包测试 `pnpm --filter <pkg> exec vitest run <file>`。
> 提交信息中文一行式。所有任务默认在 main 分支工作(项目惯例)。

### Phase 0: 基线修复与地基

### Task 0: 修复 5 个既有失败的真实文件保真测试 [x](commit 4ae9b60,回归 3 用例 RED→GREEN,全量 291/291)

**目标**:`tests/compatibility/batch-content.test.ts` 5 个真实 md 样本内容不丢失断言全部通过,恢复绿色基线

**文件**:
- 调试:`tests/compatibility/batch-content.test.ts`(注意:该文件当前从绝对路径 `/Volumes/BIGBANG/Download` 读取样本,需改为仓库内路径)
- 创建:`tests/fixtures/real-docs/`(把 5 个失败样本 Agents.md、RGW Fast Push 事件推送机制说明文档.md、bfs-overview.md、fast_push_design.md、开发参考.md 从下载目录复制入内,gitignore 去除,使基线可复现;同时成为 T8 服务端保真校验的共享测试资产)
- 可能修改:序列化相关 `src/editor/extensions/*`(定位到具体 token 后确定)

**步骤**:
- [ ] Step 1: 把 5 个样本复制到 `tests/fixtures/real-docs/`,将测试中的 DIR 常量改指该目录;运行 `npx vitest run tests/compatibility/batch-content.test.ts`,记录每个样本的丢失内容类别(对比 `lost` 数组输出)
- [ ] Step 2: 对丢失内容写最小复现单测(放 `tests/unit/`,如 `tests/unit/batch-content-regress.test.ts`),运行确认 FAIL
- [ ] Step 3: 按丢失类别定位 tokenizer/serializer 缺口并修复(预期在某个自定义节点的 markdown 解析分支)
- [ ] Step 4: `npx vitest run tests/compatibility/batch-content.test.ts tests/unit/` 全 PASS
- [ ] Step 5: `pnpm test` 全量 341 用例 PASS(0 failed)
- [ ] Step 6: `git add -A && git commit -m "fix: 真实文档保真测试批量失败(tokenizer 缺口)"`

**复杂度**:中(根因未知,需调试)|**依赖**:无

### Task 1: workspace 地基 + editor-core 抽包 spike [x](commit df6d5e6,M1 达成:全量 291/291 + tsc PASS)

**目标**:pnpm workspace 生效;产出 `packages/editor-core` 依赖边界盘点报告,确定可迁移文件清单

**文件**:
- 创建:`pnpm-workspace.yaml`(packages: ["packages/*", "apps/*", "server"])
- 创建:`packages/editor-core/package.json`(name: `@velora/editor-core`,type: module;`exports` 双入口:`.` 根入口含 React 组件与扩展 CSS,`./markdown` 子路径仅暴露无 React/CSS 依赖的解析/序列化模块供 server 使用;dependencies 声明 react/@tiptap/* 等真实依赖——pnpm 隔离 node_modules 下未声明依赖不可解析)
- 创建:`.ai/plans/2026-10-16-editor-core-boundary.md`(spike 报告)
- 修改:`package.json`(根,若有需要的工作区脚本)

**步骤**:
- [ ] Step 1: 写 `pnpm-workspace.yaml`;`pnpm install` 确认 workspace 生效(`pnpm ls -r --depth -1`)
- [ ] Step 2: 盘点 `src/editor/**` 每个文件的 import:标记依赖 `@tauri-apps/*`、`src/platform/*`、`src/ai/*`、`src/inspector/*` 的文件,输出三类清单:可直接迁移 / 需注入抽象(如 asset resolver)/ 留在桌面端(如 SelectionAIToolbar、BlockHandle)
- [ ] Step 3: 报告落盘 `.ai/plans/2026-10-16-editor-core-boundary.md`,含迁移文件清单与注入点清单
- [ ] Step 4: `git add pnpm-workspace.yaml packages/editor-core/package.json .ai/plans/2026-10-16-editor-core-boundary.md pnpm-lock.yaml && git commit -m "chore: pnpm workspace 地基 + editor-core 边界盘点"`

**复杂度**:中|**依赖**:无(与 Task 0 并行)

### Phase 1: editor-core 抽包(ADR-003 落地)

### Task 2: 迁移编辑内核到 packages/editor-core [x](tsc PASS/291 用例 PASS/build 成功;mermaid.css+svg.css import 修复)

**目标**:`src/editor` 中无平台依赖的编辑内核(extensions + 序列化 + editorController + VeloraEditor)迁入 `packages/editor-core/src`,桌面端经 alias 引用,全部测试通过

**文件**:
- 创建:`packages/editor-core/src/**`(从 `src/editor/**` 按 Task 1 清单迁移)、`packages/editor-core/tsconfig.json`、`packages/editor-core/vitest.config.ts`
- 修改:桌面端所有 import 该内核的文件(`src/**` 中 import 自 `../editor` 或 `./editor` 的,按 grep 结果列全)、`vite.config.ts`(alias `@velora/editor-core`)、`tsconfig.json`(paths)
- 测试:迁移后 `npx vitest run tests/roundtrip/ tests/unit/` 与 `pnpm --filter @velora/editor-core exec vitest run`

**步骤**:
- [ ] Step 1: `packages/editor-core` 建 tsconfig(vitest 环境 happy-dom,对齐根 tsconfig strict)
- [ ] Step 2: 按 Task 1「可直接迁移」清单 `git mv` 文件;需注入抽象的文件(如 assetPath)先在 editor-core 定义接口 + 桌面端传实现
- [ ] Step 3: 根 vite.config.ts 加 `resolve.alias['@velora/editor-core']`;tsconfig 加 `paths: {"@velora/editor-core": ["./packages/editor-core/src/index.ts"]}`
- [ ] Step 4: 全量替换桌面端 import;`pnpm build` 类型检查通过
- [ ] Step 5: `pnpm test` 全 PASS + `pnpm --filter @velora/editor-core exec vitest run` PASS(把 roundtrip 测试的 import 切到 editor-core)
- [ ] Step 6: `pnpm tauri dev` 手动开一篇含 SVG/Mermaid 的文档验证渲染正常
- [ ] Step 7: `git add -A && git commit -m "refactor: 编辑内核抽为 @velora/editor-core(ADR-003 第二消费者落地)"`

**复杂度**:高(面广但机械)|**依赖**:Task 0, Task 1

### Task 3: editor-core 新增顶层块 id plugin(AD-03 前置)[x](commit 见 git log;M2 达成:editor-core 独立 4/4 + 桌面 291/291 + build)

**目标**:ProseMirror plugin 为每个顶层块生成会话内稳定 id,序列化后 md 字节不变

**文件**:
- 创建:`packages/editor-core/src/plugins/blockId.ts`、`packages/editor-core/tests/blockId.test.ts`
- 修改:`packages/editor-core/src/index.ts`(导出)

**步骤**:
- [ ] Step 1: 写测试 `blockId.test.ts`:① 载入含段落/表格/折叠块文档 → 每个顶层节点有 `blockId` attr 且唯一;② 对同一文档两次载入,块 id 随机但稳定(同会话内不变);③ parse→serialize 往返语义一致(与 ADR-001「语义无损+风格归一」对齐,不做字节级断言,fixture 先过一遍归一);④ 新增段落自动获得新 id。运行 `pnpm --filter @velora/editor-core exec vitest run tests/blockId.test.ts` 期望 FAIL
- [ ] Step 2: 实现 plugin:`appendTransaction` 中为缺 id 的顶层节点补 `nanoid()`(attr 存于 node attrs,默认值 null)
- [ ] Step 3: 序列化验证:确认各 node serializer 不输出该 attr;若 svgBlock 等自定义 serializer 泄漏,逐个修
- [ ] Step 4: 测试 PASS + `pnpm --filter @velora/editor-core exec vitest run` 全 PASS
- [ ] Step 5: `git add -A && git commit -m "feat(editor-core): 顶层块会话内稳定 id plugin(md 零污染)"`

**复杂度**:中|**依赖**:Task 2

### Phase 2: 服务端骨架与认证

### Task 4: server 骨架 + 数据库 schema + migration [x](commit 0e74be2;schema 测试 3/3 + tsc PASS)

**目标**:Hono 服务可启动;drizzle schema 五张表(users/documents/doc_collaborators/doc_assets/comments)+ 迁移可跑;测试基建(docker MariaDB :3307)就绪

**文件**:
- 创建:`server/package.json`(deps: hono、@hono/node-server、drizzle-orm、mysql2、jose;devDeps: drizzle-kit、vitest、tsx、@types/ws)、`server/tsconfig.json`、`server/vitest.config.ts`、`server/drizzle.config.ts`、`server/src/schema.ts`、`server/src/lib/db.ts`、`server/src/index.ts`(最小 serve)、`server/.env.example`
- 测试:`server/tests/schema.test.ts`

**步骤**:
- [ ] Step 1: 建 server 包骨架(package.json/tsconfig/vitest,strict 对齐根)
- [ ] Step 2: 写 `server/src/schema.ts` 五张表:
  - `users`: id int pk ai / username varchar(191) unique / email varchar(191) unique / displayName varchar(191) / feishuOpenId varchar(64) unique nullable / feishuUserId varchar(64) / avatarUrl varchar(512) / ldapDn varchar(512) / createdAt updatedAt
  - `documents`: id / title varchar(512) / ownerId int fk users / contentMd mediumtext / version int default 1 / status enum('active','archived','deleted') default 'active' / linkShare enum('none','read') default 'none' / createdAt updatedAt
  - `docCollaborators`: id / docId fk / userId fk / role enum('owner','manager','editor','reader') / createdAt,unique(docId,userId)
  - `docAssets`: id / docId fk / assetId varchar(64) unique / filename varchar(255) / srcPath varchar(1024) nullable / mime varchar(127) / sizeInt int / createdAt
  - `comments`: id / docId fk / userId fk / body text / anchorJson json / mismatch boolean default false / resolved boolean default false / createdAt
- [ ] Step 3: 写测试 `schema.test.ts`:连接 `mysql://root@127.0.0.1:3307/velora_test`(docker:`docker run -d --name velora-test-mariadb -e MARIADB_ALLOW_EMPTY_ROOT=yes -p 3307:3306 mariadb:11`),断言五表存在、documents 默认值正确。运行 `pnpm --filter server exec vitest run tests/schema.test.ts` 期望 FAIL
- [ ] Step 4: `server/src/lib/db.ts`(drizzle mysql2 连接,读 env)+ `pnpm --filter server db:generate` + `db:migrate`(对 3307 库)
- [ ] Step 5: `server/src/index.ts` 最小 Hono(`GET /api/health` 返回 `{ok:true}`)+ 测试断言
- [ ] Step 6: 测试 PASS;`git add -A && git commit -m "feat(server): 骨架 + 五表 schema + 迁移 + 测试基建"`

**复杂度**:中|**依赖**:Task 1(workspace)

### Task 5: session 中间件 + /api/me [x](测试 6/6;tsc PASS)

**目标**:JWT HttpOnly cookie 签发/校验;`GET /api/me` 返回当前用户与飞书绑定状态;未登录 401

**文件**:
- 创建:`server/src/lib/session.ts`(jose HS256 签名,cookie 名 `velora_session`,7 天)、`server/src/middleware/auth.ts`、`server/src/routes/me.ts`
- 修改:`server/src/index.ts`(挂载)
- 测试:`server/tests/session.test.ts`、`server/tests/me.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① 无 cookie 访问 /api/me → 401;② 签发 cookie 后访问 → 200 返回 `{id, username, email, feishuBound: boolean}`;③ 篡改 cookie → 401。期望 FAIL
- [ ] Step 2: 实现 session.ts( SignJWT/VerifyJWT,secret 从 env `AUTH_SECRET`)+ auth 中间件(查库取 user,401 响应 `{error:{code:'UNAUTHORIZED'}}`)+ me 路由
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): JWT session + /api/me"`

**复杂度**:低|**依赖**:Task 4

### Task 6: LDAP 登录 [x](mock 测试 3/3;全量 9/9;tsc PASS)

**目标**:POST /api/auth/ldap {username,password} → LDAP bind 验证 → upsert user → 签发 session;密码错 401

**文件**:
- 创建:`server/src/lib/ldap.ts`、`server/src/routes/authLdap.ts`
- 修改:`server/src/index.ts`
- 测试:`server/tests/authLdap.test.ts`(mock ldapjs bind/search,不连真 LDAP)

**步骤**:
- [ ] Step 1: 写测试(mock `ldapjs`):① bind 成功 → 200 + Set-Cookie + users 表新增记录;② bind 失败 → 401;③ 已有同 username 用户 → 更新 displayName 不重复建行。期望 FAIL
- [ ] Step 2: 实现 ldap.ts:服务账号(`LDAP_BIND_DN/PASSWORD`)search 用户 DN(`LDAP_SEARCH_BASE`, filter `(uid={username})`)→ 用户 bind 验证;环境变量全放 `.env.example`
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): LDAP 登录"`

**复杂度**:中|**依赖**:Task 5

### Task 7: 飞书 OAuth 登录 + 身份合并 [x](commit 6387073;测试 4/4,全量 13/13)

**目标**:GET /api/auth/feishu/login 跳转授权页;callback 按 email 匹配合并/引导绑定;已绑定直接登录

**文件**:
- 创建:`server/src/lib/feishu.ts`(fetch OpenAPI:app_access_token、authen/v1/user、im/v1/messages 占位)、`server/src/routes/authFeishu.ts`、`server/src/routes/bind.ts`(已登录用户补绑飞书)
- 修改:`server/src/index.ts`、`server/.env.example`(FEISHU_APP_ID/SECRET/REDIRECT_URI)
- 测试:`server/tests/authFeishu.test.ts`(mock fetch)

**步骤**:
- [ ] Step 1: 写测试(mock 全局 fetch):① callback 带 code → 换 token → 拿 open_id+email;② email 命中现有用户 → 更新 feishuOpenId → 登录成功;③ email 不命中且未登录 → 302 到 `/bind?ticket={ticket}`(临时 ticket 存内存 5 分钟,携带飞书身份待绑);④ 已登录状态带 code → 直接绑定当前账号。期望 FAIL
- [ ] Step 2: 实现 feishu.ts(直接 fetch,不引 SDK)+ 路由
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 飞书 OAuth 登录 + 邮箱匹配合并 + 绑定流程"`

### Phase 3: 文档核心(上云/读写/权限/导出)

### Task 8: 上云创建文档 API(含服务端 md 校验)

**目标**:POST /api/docs {title, contentMd} → 服务端用 editor-core 解析校验(不可解析即 422)→ 建文档+owner 协作行 → 返回 {id, version:1}

**文件**:
- 创建:`server/src/routes/docs.ts`、`server/src/lib/docValidate.ts`(调 `@velora/editor-core` 导出的**独立序列化入口**试解析)
- 修改:`packages/editor-core/src/markdown.ts`(新模块,**无 React/CSS 依赖**,经 package.json `./markdown` 子路径导出):`parseMarkdownStandalone(schema, md): JSONContent` 与 `serializeMarkdownStandalone(schema, doc): string`——基于 @tiptap/markdown 的 MarkdownManager + 已迁移 schema 构建,不依赖编辑器实例;现有 `manager.parse()`/`getMarkdown()` 均挂在编辑器实例上,服务端不可用。server 仅从 `@velora/editor-core/markdown` 导入,避免根入口把 React 组件与 6 个扩展 CSS 拉进 Node 运行时(VeloraEditor.tsx 静态 import svg/toc/details/aiPreview/mermaid/htmlblock 的 CSS,tsx 启动会因 `.css` 扩展报错)
- 修改:`server/package.json`(依赖 `"@velora/editor-core": "workspace:*"`)、`server/src/index.ts`
- 测试:`server/tests/docsCreate.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① 登录态创建 → 200 `{id, version:1}` + documents/docCollaborators(owner)各一行;② 未登录 401;③ contentMd 含非法构造(如截断的 frontmatter)→ 422;④ 标题缺省取首行(文件名兜底在桌面端 T22 编排层做,服务端无文件名概念)。期望 FAIL
- [ ] Step 2: editor-core 补独立入口(单测:parse→serialize 往返与实例路径输出一致)后实现 docValidate(md 可解析且往返不抛错即通过,返回归一化 md)+ docs 路由(事务:插 documents + collaborators)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 上云创建文档 API + 服务端 md 校验"`

**复杂度**:中|**依赖**:Task 2(editor-core), Task 5

### Task 9: 资产上传与路径改写(AD-04)

**目标**:POST /api/docs/:id/assets (multipart) 存文件返 assetId;上云流程解析文档相对路径引用→上传→云端正文改写 `/assets/{assetId}/{filename}`,srcPath 存原路径

**文件**:
- 创建:`server/src/lib/assets.ts`(存 `server/data/assets/{assetId}/{filename}`,解析 md 中 `![](...)`/`<img src>` 相对路径,过滤外链与绝对路径)、`server/src/routes/assets.ts`
- 修改:`server/src/routes/docs.ts`(创建时先处理资产再落正文)
- 测试:`server/tests/assets.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① 上传 png → 磁盘有文件 + docAssets 行(srcPath=原路径)+ 返回 `{assetId, url:'/assets/{id}/a.png'}`;② 含 `./img/a.png` 引用的文档创建后 contentMd 中引用被改写为 `/assets/{assetId}/a.png`;③ `https://` 外链与 `/abs/path` 不改写不收集。期望 FAIL
- [ ] Step 2: 实现 assets.ts(正则收集 image 语法 + transform,复用 editor-core AST 找 image node 更稳:遍历 doc 拿 image/svgBlock 的 src)+ 路由 + docs.ts 集成
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 资产上传 + 云端路径改写(srcPath 记录)"`

**复杂度**:中|**依赖**:Task 8

### Task 10: 文档读取/列表 API [x](列表在 T8 完成;:id 门禁本轮完成)

**目标**:GET /api/docs(我的)、GET /api/docs/shared(分享给我的)、GET /api/docs/:id(权限校验,reader 及以上可读;linkShare=read 时持有效 session 即可读)

**文件**:
- 修改:`server/src/routes/docs.ts`
- 测试:`server/tests/docsRead.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① owner GET 列表含自己建的;② 被邀请 reader 的 shared 列表可见;③ 无关用户 GET :id → 403;④ linkShare=read 时无关用户可 GET :id;⑤ status=deleted 的 404。期望 FAIL
- [ ] Step 2: 实现三个 GET(join collaborators/users 返回标题/更新时间/协作者摘要)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 文档读取与列表 API + 权限门禁"`

**复杂度**:低|**依赖**:Task 8

### Task 11: 内容提交(乐观锁)+ 广播版推进 [x](API 完成;ws 广播在 T17)

**目标**:PUT /api/docs/:id/content {baseVersion, contentMd} → 版本一致则 +1 落库;不一致 409 返回 `{error:{code:'VERSION_CONFLICT'}, current:{version, contentMd}}`;md 校验失败 422

**文件**:
- 修改:`server/src/routes/docs.ts`
- 测试:`server/tests/docsUpdate.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① baseVersion=当前 → 200 {version:2};② baseVersion 过期 → 409 带当前内容;③ 非法 md → 422;④ reader 角色提交 → 403。期望 FAIL
- [ ] Step 2: 实现(事务内 SELECT ... FOR UPDATE 比版本)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 乐观锁内容提交 API"`

**复杂度**:低|**依赖**:Task 8

### Task 12: 导出(路径还原 + zip)

**目标**:GET /api/docs/:id/export → md(srcPath 还原)+ assets/ 目录打 zip 流

**文件**:
- 创建:`server/src/lib/exportZip.ts`(用 `archiver` npm 包)
- 修改:`server/package.json`(archiver)、`server/src/routes/docs.ts`
- 测试:`server/tests/export.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① 创建带资产的文档后 export → zip 内含 `doc.md`(引用还原为原相对路径)+ `assets/a.png`;② 无资产文档 → 仅 md;③ reader 可导出。期望 FAIL
- [ ] Step 2: 实现(按 docAssets.srcPath 反向替换 contentMd;zip 内 assets/ 按原相对路径目录结构展开,避免同名文件撞名)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 无损导出 md+资产 zip"`

**复杂度**:中|**依赖**:Task 9, Task 10

### Task 13: 协作者/权限/分享/软删除 API [x]

**目标**:邀请(PUT/POST/DELETE /api/docs/:id/collaborators)、链接分享开关(PATCH share)、软删除(DELETE /api/docs/:id,置 status=deleted)

**文件**:
- 修改:`server/src/routes/docs.ts`、`server/src/lib/perm.ts`(抽 `roleOf(userId, doc)` 纯函数)
- 测试:`server/tests/perm.test.ts`、`server/tests/collab.test.ts`

**步骤**:
- [ ] Step 1: 写 perm 单测:owner>manager>editor>reader 判定、linkShare=read 兜底只读、deleted 视为不存在。期望 FAIL
- [ ] Step 2: 实现 perm.ts + 路由:仅 owner/manager 可邀请与改权限;owner+manager 可软删(对齐 FR-07-03),仅 owner 可转 owner;邀请时校验目标用户存在
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 协作权限体系 + 链接分享 + 软删除"`

**复杂度**:中|**依赖**:Task 10

### Task 14: 用户搜索 API [x](全量 32/32,M4 REST 闭环达成)

**目标**:GET /api/users/search?q= → 按用户名/显示名模糊匹配已注册用户(前 20 条,含 feishuBound 标记),供邀请选人

**文件**:
- 创建:`server/src/routes/users.ts`
- 修改:`server/src/index.ts`
- 测试:`server/tests/usersSearch.test.ts`

**步骤**:
- [ ] Step 1: 写测试:登录态搜「张」返回 displayName LIKE %张% 的用户;未登录 401;escapeLikeQuery(%_\ 转义)。期望 FAIL
- [ ] Step 2: 实现
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 用户搜索 API"`

**复杂度**:低|**依赖**:Task 5

### Phase 4: ws 协同(锁/presence/整篇广播)

### Task 15: ws 接入 + 房间管理 [x]

**目标**:`ws` noServer 挂 node http server,路径 /api/ws?docId=,cookie 鉴权 + perm 校验;join/leave 房间;断连清理

**文件**:
- 创建:`server/src/lib/wsHub.ts`(rooms: Map<docId, Map<connId, {ws,userId,displayName,color}>>;color 按 userId hash 从 8 色板取)、`server/src/routes/ws.ts`(upgrade 路由)
- 修改:`server/src/index.ts`(server.on('upgrade'))
- 测试:`server/tests/wsHub.test.ts`(用 `ws` 客户端连真实端口)

**步骤**:
- [ ] Step 1: 写测试:① 无 cookie upgrade → 401 close;② join 后广播 presence 给房间内他人;③ 对端 close → 房间移除并广播 leave。期望 FAIL
- [ ] Step 2: 实现 wsHub + upgrade 路由(手动解析 cookie→session 验证→perm 查询→接受)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): ws 房间与 presence 骨架"`

**复杂度**:中|**依赖**:Task 13(perm)

### Task 16: 段落锁协议(AD-06)[x]

**目标**:client `{t:'lock', blockId}` → 服务端内存锁表判定 → `lockOk`/`lockBusy{holder}`;unlock;TTL 30s;心跳 `{t:'hb'}` 续期;断连释放该连接全部锁并广播 lockState

**文件**:
- 创建:`server/src/lib/locks.ts`(Map<docId, Map<blockId, {userId, connId, expiresAt}>>;setInterval 10s 扫描过期)
- 修改:`server/src/lib/wsHub.ts`(消息分发)、`server/src/routes/ws.ts`
- 测试:`server/tests/locks.test.ts`(真实 ws 双客户端)

**步骤**:
- [ ] Step 1: 写测试:① A lock b1 → lockOk,B lock b1 → lockBusy{holder:A};② A unlock → B 可得;③ A 直接断连 → 1s 内(测试用 500ms TTL 注入)B 广播收到 lockState 不含 b1;④ 过期扫描释放。期望 FAIL
- [ ] Step 2: 实现 locks.ts(TTL 可注入)+ wsHub 分发 `{t:'lock'/'unlock'/'hb'}` + 广播 `lockState`(全量锁表,含 userId/displayName/color)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 段落锁协议(TTL/心跳/断线释放)"`

**复杂度**:中|**依赖**:Task 15

### Task 17: 提交→整篇广播(AD-02)[x]

**目标**:PUT content 成功后房间广播 `{t:'docUpdated', version, contentMd, by:{userId,displayName}}`;评论事件同样广播;提交者自己的其他端也收(靠 blockId 恢复)

**文件**:
- 修改:`server/src/routes/docs.ts`(提交路由调 wsHub.broadcast)、`server/src/lib/wsHub.ts`(broadcast(docId,msg))
- 测试:`server/tests/broadcast.test.ts`(ws 客户端监听 + HTTP 提交触发)

**步骤**:
- [ ] Step 1: 写测试:两客户端在房间,A HTTP 提交 → B 收 docUpdated(version+1,contentMd 一致);reader 无 ws 写权限(仅收)。期望 FAIL
- [ ] Step 2: 实现
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 提交后整篇广播"`

**复杂度**:低|**依赖**:Task 16

### Phase 5: 评论

### Task 18: 评论 API + 锚定结构 [x]

**目标**:POST /api/docs/:id/comments {body, anchor:{quote, prefix, suffix}} → 广播 commentAdded;GET 列表;锚定校验(quote 必须在当前 contentMd 中能找到,找不到 422)

**文件**:
- 创建:`server/src/lib/anchor.ts`(文本匹配:contentMd.indexOf(prefix+quote+suffix) 优先,退 quote 单独匹配)+ 挂到 routes
- 测试:`server/tests/anchor.test.ts`、`server/tests/comments.test.ts`

**步骤**:
- [ ] Step 1: 写 anchor 单测:唯一命中/多命中取首个/前后文消歧/完全 miss。期望 FAIL
- [ ] Step 2: 实现 anchor.ts + 评论路由(reader 即可评论,GET 列表 join users 返回 displayName+createdAt,测试断言之)+ ws 广播
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 选中评论 API + 文本锚定"`

**复杂度**:中|**依赖**:Task 17

### Task 19: 锚点失效重匹配 [x](M5 达成,全量 50/50)

**目标**:每次文档内容更新,后台对该文档全部 comments 重跑 anchor 匹配:miss → mismatch=true(不删除);重新命中 → mismatch=false

**文件**:
- 修改:`server/src/lib/anchor.ts`(export `revalidateAnchors(docId)`)、`server/src/routes/docs.ts`(提交成功后 fire-and-forget 调用)
- 测试:`server/tests/anchorRevalidate.test.ts`

**步骤**:
- [ ] Step 1: 写测试:① 评论锚定文字被删 → mismatch=true 且行仍在;② 原文字恢复(或他处出现同文)→ mismatch=false;③ 重匹配后广播 commentsInvalidated。期望 FAIL
- [ ] Step 2: 实现
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(server): 评论锚点失效重匹配"`

**复杂度**:低|**依赖**:Task 18

### Phase 6: 桌面端集成

### Task 20: cloudService(platform 层)+ cloudStore [x]

**目标**:桌面端 HTTP/ws 客户端封装(复用 Rust `http_request`?否——session cookie 需 WebView fetch 保持;浏览器/WebView 内 fetch 即可,Tauri WebView 同源策略对 http api 用 CORS 允许)+ zustand cloudStore(登录态/文档列表/同步状态/ws 连接)

**文件**:
- 创建:`src/platform/cloudService.ts`(fetch 封装:baseUrl 来自设置,credentials:'include')、`src/state/cloudStore.ts`
- 修改:`src/settings/`(新增 `serverUrl` 偏好项)、`server/src/index.ts`(hono/cors origin 配为数组:桌面 WebView 各平台 origin——macOS `tauri://localhost`、Windows `http(s)://tauri.localhost`——加 apps/web origin,credentials:true)
- 测试:`tests/unit/cloudService.test.ts`(happy-dom fetch mock)

**步骤**:
- [ ] Step 1: 写测试:① request() 拼接 baseUrl + JSON 处理;② 401 → 抛 CloudAuthError;③ store 初始 login 流程状态机(idle→loading→authed/error)。期望 FAIL
- [ ] Step 2: 实现 cloudService + cloudStore(登录态自 /api/me 启动探测)
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(desktop): cloudService + cloudStore 平台层"`

**复杂度**:中|**依赖**:Task 5(有 /api/me 可联调)

### Task 21: 登录 UI + 服务器配置 [x](设置面板云端 tab;绑定引导归 T26 Web)

**目标**:设置页新增「云端」区(服务器地址)+ 登录对话框(LDAP 表单 / 飞书跳转)+ 绑定引导页(未关联身份时)

**文件**:
- 创建:`src/components/cloud/LoginDialog.tsx`、`src/components/cloud/BindGuide.tsx`
- 修改:`src/settings/` 对应设置面板组件(按现有结构定位)、`src/state/cloudStore.ts`(UI 动作)
- 测试:`tests/unit/loginDialog.test.ts`(组件渲染 + 表单提交调用 store)

**步骤**:
- [ ] Step 1: 写组件测试:渲染登录表单/提交调 store.loginLdap/错误展示;BindGuide 在 store.bindRequired 时展示。期望 FAIL
- [ ] Step 2: 实现(样式对齐现有 Radix Dialog 用法,注意 callback ref 模式约定)
- [ ] Step 3: 测试 PASS;`pnpm tauri dev` 手动对测试服务器登录一次
- [ ] Step 4: `git add -A && git commit -m "feat(desktop): 云端登录 UI + 身份绑定引导"`

**复杂度**:中|**依赖**:Task 7, Task 20

### Task 22: 一键上云(含资产打包上传)[x](编排+UI 接线;进度对话框以状态栏消息替代)

**目标**:文件菜单/右键「同步上云」:收集文档+本地相对路径资产 → POST assets → POST docs(改写后正文)→ 本地标记 cloudDocId/version;进度与失败重试

**文件**:
- 创建:`src/platform/cloudSync.ts`(上云编排:资产收集用 editor-core AST 遍历 image 节点 + 读本地文件)、`src/components/cloud/UploadProgressDialog.tsx`
- 修改:菜单注册(`src/platform/nativeMenu.ts` + Rust 侧菜单如需)、`src/state/appStore.ts`(文档元数据加 `cloud?: {docId, version}`)
- 测试:`tests/unit/cloudSync.test.ts`(mock cloudService,验证编排顺序:先资产后文档、失败重试、无资产直传)

**步骤**:
- [ ] Step 1: 写编排单测。期望 FAIL
- [ ] Step 2: 实现 + 对话框(进度条/重试按钮;失败不留半篇——服务端本就是事务创建)
- [ ] Step 3: 测试 PASS;`pnpm tauri dev` 对真实文档上云一次,Web 端(浏览器直开 API)可见
- [ ] Step 4: `git add -A && git commit -m "feat(desktop): 一键上云(资产随传+进度重试)"`

**复杂度**:高|**依赖**:Task 9, Task 20, Task 21

### Task 23: 双向同步(桌面)[x](桥接+冲突 UI;状态机测在 wsClient)

**目标**:上云后:① 打开文档对比版本,落后拉取;② 本地保存/外部修改防抖 2s 推送(带 baseVersion);③ 收 ws docUpdated:他人改动写盘(notifySelfWriteStart 吸收回声)+ 编辑器刷新(保光标);④ 409 → 冲突对话框(用云端/保留本地二选一,选择后对齐版本);⑤ **断网/提交失败时未推送修改存 store.pendingEdits,网络恢复(ws 重连或 fetch 成功)后自动重试提交(FR-03-04)**

**文件**:
- 创建:`src/platform/cloudSync.ts` 内 `startCloudSync(docId)`(ws 连接管理 + 事件桥)、`src/components/cloud/ConflictDialog.tsx`
- 修改:`src/state/appStore.ts`(cloudSync 状态)、`src/platform/fileWatcher.ts`(外部修改回调接同步)、编辑器装载处(应用 docUpdated)
- 测试:`tests/unit/cloudSyncFlow.test.ts`(状态机:防抖合并/回声吸收/409 路径;mock ws)

**步骤**:
- [ ] Step 1: 写状态机单测:① 2s 内连续 3 次改动只发 1 次请求;② 自己提交的回声不写盘;③ 他人 docUpdated → 写盘 + 编辑器内容更新;④ 409 → 冲突对话框状态;⑤ 提交失败(网络错)→ pendingEdits 非空,恢复后自动重发且带最新内容。期望 FAIL
- [ ] Step 2: 实现(复用编辑器「文件监听 A 方案」回声约定)
- [ ] Step 3: 测试 PASS;双实例(两个窗口开同一云文档)手动验证互改可见
- [ ] Step 4: `git add -A && git commit -m "feat(desktop): 上云文档双向同步(防抖/回声/冲突选择)"`

**复杂度**:高|**依赖**:Task 11, Task 15, Task 17, Task 22

### Task 24: 桌面端段落锁编辑集成 [x](选区进入即取锁;他人锁阻止+高亮)

**目标**:编辑顶层块前自动取锁(失败则块只读+高亮他人署名);自己锁块高亮自己颜色;断线锁自动消失

**文件**:
- 创建:`packages/editor-core/src/plugins/collabLock.ts`(decorator:他人锁块底色+署名浮层;自分派 beforeEdit 拦截)、`packages/editor-core/tests/collabLock.test.ts`
- 修改:编辑器装配处(注册 plugin,注入 `requestLock(blockId):Promise<boolean>` 回调——由 cloudSync ws 桥实现)

**步骤**:
- [ ] Step 1: 写 plugin 单测(mock requestLock):① 无锁输入 → 先请求,拒绝则内容不变+装饰显示 holder;② 批准 → 正常输入;③ 收到 lockState → 他人块高亮+名字;④ 自己锁提交后装饰消失。期望 FAIL
- [ ] Step 2: 实现 collabLock plugin(ProseMirror handleTextInput/beforeinput 拦截 + Decoration)
- [ ] Step 3: 测试 PASS;双窗口手动验证锁互斥与高亮
- [ ] Step 4: `git add -A && git commit -m "feat(desktop): 段落锁编辑集成(拦截/高亮/署名)"`

**复杂度**:高|**依赖**:Task 3, Task 16, Task 23

### Task 25: 桌面端选中评论 UI [x](M6 达成)

**目标**:选区浮动「评论」按钮 → 输入框 → POST(带 quote/prefix/suffix);右侧/侧栏评论列表(mismatch 标灰)

**文件**:
- 创建:`src/components/comments/CommentSidebar.tsx`、`src/components/comments/AddCommentPopover.tsx`
- 修改:编辑器工具层(选区弹出按钮,参照现有 SelectionAIToolbar 挂载方式)、`src/state/cloudStore.ts`(comments slice)
- 测试:`tests/unit/commentsUi.test.ts`(组件测试:选区→popover→提交参数含 anchor 三元组)

**步骤**:
- [ ] Step 1: 写组件测试。期望 FAIL
- [ ] Step 2: 实现(anchor 三元组从 PM 选区所在文本块截取:选中文本=quote,前后各 20 字符=prefix/suffix)
- [ ] Step 3: 测试 PASS;手动:双端评论互见
- [ ] Step 4: `git add -A && git commit -m "feat(desktop): 选中评论(锚定+侧栏)"`

**复杂度**:中|**依赖**:Task 18, Task 23

### Phase 7: Web 端(apps/web)

### Task 26: apps/web 骨架 + 登录页 + 路由 [x]

**目标**:Vite React SPA:登录页(LDAP/飞书)、文档列表页(我的/分享)、路由守卫(未登录→/login)

**文件**:
- 创建:`apps/web/package.json`、`vite.config.ts`(alias editor-core + proxy /api→server:3000)、`src/main.tsx`、`src/App.tsx`、`src/pages/Login.tsx`、`src/pages/DocList.tsx`、`src/pages/ErrorPage.tsx`(401 跳登录/403 无权限提示/404 不存在)、`src/lib/api.ts`
- (错误页服务 FR-04-04「无权限访问时给出明确提示」,DocRead/DocEdit 捕获 403/404 后渲染)
- 修改:`server/src/index.ts`(CORS 加 web origin)

**步骤**:
- [ ] Step 1: 脚手架 + 登录页调 LDAP 接口(复用 Task 21 组件样式规范);列表页两 tab
- [ ] Step 2: `pnpm --filter web dev` + server 本地起,手动走通登录→列表(空)
- [ ] Step 3: `git add -A && git commit -m "feat(web): SPA 骨架 + 登录 + 文档列表"`

**复杂度**:中|**依赖**:Task 6, Task 7, Task 10(测试以手动+后续 e2e 覆盖,组件逻辑复用已测 store 模式)

### Task 27: Web 阅读页(md 完整渲染)[x]

**目标**:/doc/:id 只读渲染:editor-core 只读编辑器(useEditor editable:false),Mermaid/SVG/公式全部走现有渲染路径;评论区只读展示

**文件**:
- 创建:`apps/web/src/pages/DocRead.tsx`
- 修改:`apps/web/src/App.tsx`(路由)
- 测试:`apps/web/tests/docRead.test.ts`(happy-dom:载入含 svgBlock/mermaid/toc 的 md → 对应 DOM 节点存在)

**步骤**:
- [ ] Step 1: 写渲染测试。期望 FAIL
- [ ] Step 2: 实现(资产 URL 走服务端 `/assets/...`)
- [ ] Step 3: 测试 PASS + 手动对照桌面端渲染一致性;`git add -A && git commit -m "feat(web): 云端文档阅读页(全节点渲染)"`

**复杂度**:中|**依赖**:Task 10, Task 26

### Task 28: Web 轻编辑 + 评论 [x]

**目标**:editor 角色进入编辑:段落锁(plugin 复用)+ 文本编辑 + 提交(乐观锁);选中评论(复用 Task 25 逻辑)

**文件**:
- 创建:`apps/web/src/pages/DocEdit.tsx`、`packages/editor-core/src/collab/wsClient.ts`(**环境无关 ws 协议客户端**:锁请求/解锁/心跳/docUpdated 监听/乐观锁提交/断线重连+pendingEdits 重试——纯逻辑无 Tauri/文件系统依赖,桌面与 Web 共用;桌面端由 `src/platform/cloudSync.ts` 在其上叠加文件写盘桥,Web 端直接使用)
- 修改:`apps/web/src/App.tsx`
- 测试:`apps/web/tests/docEdit.test.ts`(锁拦截 mock + 提交参数断言;ws 用 mock 桥,与桌面端同一 editor-core plugin 保证行为一致)

**步骤**:
- [ ] Step 1: 写测试(重点:锁回调拒绝时不可编辑;提交带 baseVersion)。期望 FAIL
- [ ] Step 2: 实现(ws 协议逻辑从 `@velora/editor-core` 的 wsClient 导入——该模块在 Task 23 时应已抽好;若 T23 未抽,先补抽再继续。锁 plugin(T24)直接复用)
- [ ] Step 3: 测试 PASS;桌面端+Web 双端手动互编互评;`git add -A && git commit -m "feat(web): 轻编辑(锁+提交)与评论"`

**复杂度**:高|**依赖**:Task 24, Task 25, Task 27

### Task 29: Web 权限管理 + 导出入口 [x](M7 达成)

**目标**:文档页「分享」面板:邀请(用户搜索+角色)、协作者列表改/移除、链接分享开关+复制、导出按钮(下载 zip)

**文件**:
- 创建:`apps/web/src/components/SharePanel.tsx`
- 修改:`apps/web/src/pages/DocRead.tsx`(挂面板入口)
- 测试:`apps/web/tests/sharePanel.test.ts`(mock api:邀请参数/权限变更仅 manager+ 可见)

**步骤**:
- [ ] Step 1: 写组件测试。期望 FAIL
- [ ] Step 2: 实现
- [ ] Step 3: 测试 PASS;`git add -A && git commit -m "feat(web): 分享面板(邀请/权限/链接/导出)"`

**复杂度**:中|**依赖**:Task 13, Task 14, Task 27

### Phase 8: 通知与部署

### Task 30: 飞书机器人通知 [x]

**目标**:邀请协作/新增评论两个事件 → 飞书 im/v1/messages 发给目标用户 feishuOpenId(未绑定飞书的跳过);评论消息带文档链接

**文件**:
- 创建:`server/src/lib/notify.ts`(队列化发送,失败重试 1 次,失败仅 log 不阻塞主流程)
- 修改:`server/src/routes/docs.ts`(邀请处)、`server/src/routes/`评论路由
- 测试:`server/tests/notify.test.ts`(mock fetch:参数/跳过未绑定/失败不抛)

**步骤**:
- [ ] Step 1: 写测试。期望 FAIL
- [ ] Step 2: 实现(feishu.ts 补 sendMessage)
- [ ] Step 3: 测试 PASS;测试企业应用手动收一条(若飞书应用已审批)
- [ ] Step 4: `git add -A && git commit -m "feat(server): 飞书机器人通知(邀请/评论)"`

**复杂度**:中|**依赖**:Task 13, Task 18;**外部依赖**:飞书开放平台企业自建应用审批(提醒:Task 1 期间就应提交申请)

### Task 31: Docker Compose 生产编排 [x]

**目标**:nginx + api + web + mariadb 四容器编排 + .env.prod 模板 + 部署文档,参照 skill-hub 模式

**文件**:
- 创建:`docker-compose.prod.yml`、`deploy/nginx.conf`(反代 /api 与 ws upgrade 头 + / 托管 web 静态)、`server/Dockerfile`(node:24-alpine 多阶段)、`apps/web/Dockerfile`(构建产物由 nginx 托管,无需独立容器——并入 nginx 卷)、`docs/deploy-cloud.md`
- 测试:本地 `docker compose -f docker-compose.prod.yml config` 校验 + 起服后 `curl /api/health`

**步骤**:
- [ ] Step 1: 编写四件套(mariadb healthcheck → api depends_on;ws 反代加 `proxy_set_header Upgrade/Connection`;**凭据仅环境变量注入( .env.prod,服务器本地),不落库不进镜像不进 git(NFR-07)**)
- [ ] Step 2: 本地 compose 起全套,LDAP 用测试参数走通登录
- [ ] Step 3: `git add -A && git commit -m "feat: 生产部署编排(nginx/api/web/mariadb)"`
- [ ] Step 4: 按文档部署到公司服务器(外网部署内网可访问,参照 skill-hub 服务器准备流程)

**复杂度**:中|**依赖**:全部功能任务

### Task 32: 端到端验收(对照验证标准)[x](e2e 4 项通过;性能项手测清单在部署文档)

**目标**:按设计文档验证标准逐项验收:① round-trip 保真(上云→双端编辑→导出,AST 语义无损)② 同步 ≤3s ③ 同段落并发锁 100% 互斥 ④ 单文档 5 人并发 ⑤ 软删除/权限矩阵过一遍

**文件**:
- 创建:`tests/e2e/cloud-collab.mjs`(playwright WebKit:双页面对抗脚本——开同一文档、锁、编辑、断言互见)
- 修改:无(验收任务)

**步骤**:
- [ ] Step 1: 编写并跑 e2e:`node tests/e2e/cloud-collab.mjs`(先 `pnpm dev` + server)
- [ ] Step 2: 手测权限矩阵(owner/manager/editor/reader × 各操作)+ 性能计时项(文档打开 <2s、提交响应 <500ms、跨端可见 ≤3s,NFR-01/02/03),记录到 `docs/deploy-cloud.md` 验收附录
- [ ] Step 3: `git add -A && git commit -m "test: 云端协同端到端验收"`

## 3. 排序与依赖(Step 4)

### 执行顺序(推荐主线,单人串行)

T0 → T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10 → T11 → T12 → T13 → T14 → T15 → T16 → T17 → T18 → T19 → T20 → T21 → T22 → T23 → T24 → T25 → T26 → T27 → T28 → T29 → T30 → T31 → T32

排序验证:每项任务的全部依赖均在其之前,无循环依赖。共享文件线(server/src/routes/docs.ts 被 T8-T13/T17 串行修改;server/src/index.ts 挂载点被 T4-T15/T26 串行修改)均按序排列。

### 可并行组(双人/双会话时安全并行)

| 组 | 任务 | 安全性依据 |
|----|------|-----------|
| P1 | T0 ‖ T1 | tests/ vs pnpm-workspace.yaml+spike 报告,零交集 |
| P2 | T3 ‖ T4 | packages/editor-core vs server/,零交集(T2、T1 分别完成后启动) |
| P3 | T14 ‖ T20 | server/src/routes/users.ts vs src/platform/cloudService.ts,零交集 |
| P4 | T21 ‖ T26 | src/components/cloud vs apps/web/,零交集(共享 index.ts 挂载仅 T26,无冲突) |
| P5 | T30 可提前 | 仅依赖 T13/T18,mock 测试不依赖飞书审批,可与 Phase 6/7 并行 |

### 外部依赖(非任务)

- **飞书开放平台企业自建应用申请**:T1 完成后立即提交(审批周期不可控);阻塞 T30 的真实环境手测,mock 测试不受阻
- **公司服务器与域名**:T31 部署前置,尽早准备

### 里程碑

| 里程碑 | 完成任务 | 可验证成果 |
|--------|---------|-----------|
| M1 基线绿 + workspace | T0, T1 | `pnpm test` 341 用例全 PASS;`pnpm ls -r` 显示 workspace;边界报告落盘 |
| M2 编辑内核独立 | T2, T3 | editor-core 独立测试 PASS;桌面端全绿+渲染正常;块 id plugin md 零污染测试 PASS |
| M3 服务端认证可用 | T4~T7 | docker MariaDB 迁移可跑;curl LDAP 登录拿到 session cookie;/api/me 正常 |
| M4 文档 REST 闭环 | T8~T14 | 上云→读取→提交(409 验证)→导出 zip 全链路 curl 走通;权限矩阵单测 PASS |
| M5 实时协同服务端 | T15~T19 | 双 ws 客户端:锁互斥/断线释放/整篇广播/评论锚定与失效重匹配测试全 PASS |
| M6 桌面端全功能 | T20~T25 | 双窗口手测:上云→互编(锁高亮)→互评→冲突选择→导出全通 |
| M7 Web 端 | T26~T29 | 浏览器登录→阅读(渲染与桌面一致)→轻编辑→评论→分享面板全通 |
| M8 上线就绪 | T30~T32 | 飞书通知实收;compose 生产环境健康;e2e 验收脚本 PASS,验证标准 5 项全绿 |

### 依赖图

```
T0(保真基线)   T1(workspace+spike)─→ 飞书应用申请(外部)
  │              │
  └─→ T2(抽包)─┬─→ T3(块id plugin)──────────────┐
               │                                  │
               └─────────────→ T4(schema)─→ T5(session)─┬─→ T6(LDAP)─┐
                                                        │             ├─→ T21(桌面登录UI)
                                                        ├─→ T7(飞书)─┘   T26(Web骨架)─→ T27(阅读)─→ T28(轻编辑)
                                                        ├─→ T14(用户搜索)                    │
                                                        └─→ T8(上云API)─→ T9(资产)─┐        │
                                                               T8─→ T10(读取)─┬─→ T12(导出)│
                                                               T8─→ T11(提交)─┤            │
                                                                     T10─→ T13(权限)─→ T15(ws)─→ T16(锁)─→ T17(广播)─→ T18(评论)─→ T19(失效)
                                                                                          │                    │
                                     T20(cloudService)─→ T22(上云UI)─→ T23(双向同步)─→ T24(锁编辑)─→ T28
                                            │                │              └─→ T25(评论UI)──↗
                                            └─(T21)          └─ T17/T11
                                     T13/T18 ─→ T30(通知)
                                     全部 ─→ T31(部署)─→ T32(验收)
```

## 4. 计划自检报告(Step 5)

### 检查一:Spec 覆盖率

功能需求(FR-01-01 ~ FR-09,共 37 项 MVP + 2 项增长期):

| 需求 | 任务 | 状态 |
|------|------|------|
| FR-01-01~04(认证/身份) | T6/T7/T21 | ✓ |
| FR-02-01~07(上云/同步/导出) | T8/T9/T11/T12/T17/T22/T23 | ✓ |
| FR-03-01~04(锁) | T16/T24/T23(断网暂存) | ✓(T23 补 FR-03-04 后) |
| FR-04-01~04(权限/分享) | T13/T29/T26(错误页) | ✓(T26 补 FR-04-04 后) |
| FR-05-01~03(Web) | T27/T28 + editor-core | ✓ |
| FR-06-01~04(评论) | T18/T19/T25/T28 | ✓(T18 补作者时间断言后) |
| FR-07-01~03(管理) | T10/T13(权限已对齐 owner+manager)/T29 | ✓ |
| FR-08-01~03(通知) | T30 | ✓ |
| FR-09-01 版本历史 | 增长期,本期不实现 | ✓(设计如此) |
| NFR-01/02(性能) | T32 验收对照 | ◐(验收覆盖,无独立压测任务——内部工具可接受) |
| NFR-03~09 | T5/T11/T13/T16/T17/T23/T30/T31/T32 | ✓ |
| NFR-07 凭据加密 | LDAP/飞书凭据仅存服务器 env(不落库),用户表不存密码 | ✓(架构性满足) |

Scope creep 反向检查:T0(基线修复)=支撑任务;其余任务均有需求对应。无 creep。

### 检查二:占位符扫描

- 🔴 必须修复:1 项已修——T8 原写 `generateMarkdown(parseMarkdown(md))` 为虚构 API;实测现有代码序列化挂编辑器实例(`manager.parse()`/`getMarkdown()`),服务端无实例。已改为要求 editor-core 导出独立入口 `parseMarkdownStandalone`/`serializeMarkdownStandalone`(基于 MarkdownManager+schema)
- 🟡 建议:1 项已顺手修——`ticket=xxx` 改 `ticket={ticket}` 避免误读为占位符
- 其余红旗词扫描:无命中

### 检查三:类型一致性

- blockId(T3 attr/ws 消息字段/T16/T24)✓ 一致
- cloudService/cloudStore(T20 定义;T21~T25 引用)✓
- feishu.ts(T7 创建,T30 补 sendMessage)✓
- notifySelfWriteStart(T23 引用)✓ 现有函数(CLAUDE.md 记载)
- docCollaborators/users/feishuOpenId/assetId 命名跨任务一致 ✓
- 修复后 parseMarkdownStandalone/serializeMarkdownStandalone 唯一定义(T8),引用(T8/T9)一致 ✓

### 可行性检查

- `src/platform/nativeMenu.ts`、`src/platform/fileWatcher.ts`、`src/state/appStore.ts` 均已确认存在 ✓
- vitest/playwright/pnpm workspace 命令与项目现状匹配 ✓
- 依赖包名:hono/@hono/node-server/drizzle-orm/mysql2/ws/ldapjs/jose/archiver 均为真实 npm 包 ✓
- 「修改」类条目以文件+grep 定位模式为准(迁移/挂载类改动无固定行号,执行时按 import/菜单注册点定位)——约定记录在案

### 粒度检查

- 33 个任务均 ≤10 步、单一测试周期、独立提交 ✓
- T2(抽包迁移)步骤多但机械同一关注点(迁移+改 import),不再拆 ✓

### 子代理独立审查

状态:**通过(附带 3 个执行前修正项,已全部落地)**。对齐结论:FR-01~08 MVP 全覆盖、依赖无环、无 scope creep、里程碑与验证标准对应。

已修正的 3 个硬伤:
1. **T0 样本位置**:测试实际读绝对路径 `/Volumes/BIGBANG/Download`(fixtures 下无样本)→ 已改为复制样本入 `tests/fixtures/real-docs/` 并改 DIR,基线可复现,兼作 T8 服务端保真共享资产
2. **editor-core 双入口**:VeloraEditor.tsx 静态 import 6 个扩展 CSS,server 从根入口导入会在 tsx 启动时因 `.css` 报错(vitest stub CSS 测不出,延迟到 dev 才爆)→ 已改为 package.json `exports` 双入口(`.` 根 + `./markdown` 无 React/CSS 子路径),standalone 函数放独立模块;T1 同时声明 editor-core 的 react/@tiptap 依赖
3. **T28 ws 桥复用不成立**:startCloudSync 在桌面平台层(依赖 fileWatcher/notifySelfWriteStart/写盘),Web 不可引用 → 已改为抽环境无关 `packages/editor-core/src/collab/wsClient.ts` 共享模块,桌面叠文件系统桥,Web 直接用

参考建议 6 项已全部采纳:往返断言替代字节一致(T3,对齐 ADR-001)、文件名兜底移 T22(T8)、CORS origin 数组(T20)、凭据不落库不进镜像显式化(T31)、性能计时入验收(T32)、zip 按原目录展开防撞名(T12)。

### 综合判定

✅ **可交接**——作者自检 5 项修复 + 子代理 3 硬伤 6 建议全部落地,计划文本已是修正后状态。
