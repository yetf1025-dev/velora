# Velora 云端协同 · 部署指南

参照 skill-hub 模式:公司服务器 Docker Compose,外网部署、内网可访问,一套服务。

## 服务器准备(/opt/velora)

1. 安装 Docker + Compose 插件
2. `.env.prod`(仅服务器本地,不进 git/镜像):

```
DATABASE_URL=mysql://root:<DB密码>@mariadb:3306/velora
AUTH_SECRET=<openssl rand -hex 32>
MARIADB_ROOT_PASSWORD=<同上 DB 密码>

LDAP_URL=ldap://ldap.corp:389
LDAP_BIND_DN=cn=svc-velora,dc=corp
LDAP_BIND_PASSWORD=<LDAP 服务账号密码>
LDAP_SEARCH_BASE=ou=people,dc=corp

FEISHU_APP_ID=<企业自建应用 App ID>
FEISHU_APP_SECRET=<App Secret>
FEISHU_REDIRECT_URI=http://<对外域名或IP>/api/auth/feishu/callback

PUBLIC_BASE_URL=http://<对外域名或IP>
```

> 凭据仅环境变量注入,不落库、不进镜像、不进 git(NFR-07)。

## 构建与启动(本机构建镜像推送或服务器构建)

```bash
docker build -f server/Dockerfile -t velora-server:<tag> .
docker build -f apps/web/Dockerfile -t velora-web:<tag> .
# 传镜像到服务器(内网 registry 或 docker save/load)

# 服务器上:
cd /opt/velora
SERVER_TAG=<tag> WEB_TAG=<tag> docker compose -f docker-compose.prod.yml --profile migrate run --rm migrate
SERVER_TAG=<tag> WEB_TAG=<tag> docker compose -f docker-compose.prod.yml up -d
curl http://localhost/api/health   # {"ok":true}
```

## 飞书开放平台(企业自建应用)

1. 后台建应用,开网页应用,授权回调域 = 对外域名
2. 开机器人能力;权限:`contact:user.base:readonly`、`im:message`(发消息)
3. App ID/Secret 填入 `.env.prod`;审批通过后通知实时生效(未批期间邀请/评论静默)

## 升级

```bash
SERVER_TAG=<new> WEB_TAG=<new> docker compose -f docker-compose.prod.yml --profile migrate run --rm migrate
SERVER_TAG=<new> WEB_TAG=<new> docker compose -f docker-compose.prod.yml up -d
```

## 已部署实例(2026-10-16)

- 地址:http://10.10.3.25:8090(LDAP 登录用公司域账号 sAMAccountName + 域密码)
- LDAP 配置复用 skill-hub(同 DC);飞书应用待审批(审批后填 .env.prod 重启 api 即生效)
- 部署形态:esbuild bundle 零依赖(node:22-slim 挂载运行);e2e 揭露的 ldapjs CJS 导入问题已修

## 上线记录

### 2026-11-20 Web + API 发布(源码标记交互)

- 内容:源码标记(粗体/斜体/删除线/行内代码/链接)常显,点标记左右半边选择标记内/外输入;标记边界光标修复。随包带工作区已完成的评论/表格/协同改动。
- 产物:Web `apps/web/dist` → `/opt/velora/web-dist`;API esbuild bundle → `/opt/velora/deploy/runtime/server-dist`
- 迁移:未执行 —— `__drizzle_migrations` 已有 7 条(0007 已应用),本次无新迁移、无 DB 变更
- 回滚点:
  - Web:`/opt/velora/web-dist.bak-20261120T034016Z`
  - API:`/opt/velora/deploy/runtime/server-dist.bak-20261120T034016Z`
- 冒烟:`/api/health` 200、`/` 200、未登录 `/api/kbs` 401、部署后 `index.html` 哈希与本地构建一致、api 重启后 WS 自动重连
- 备注:重启 api 时在线 WebSocket 会短暂断开并自动重连

### 2026-11-25 Web 发布(展示效果优化 · 第一、二批)

- 内容:**仅 Web**,API 未改动、未重启。
  - 纯 bug:超宽表格不出滚动条(`.velora-editor .ProseMirror .tableWrapper` 永远匹配不到)、「下载桌面端」原生边框、⌘⌥\ 只能收起目录、`[TOC]` 不显示(2 段变空块)、侧栏「⋯」菜单被滚动容器裁切(改为 portal + fixed)、角色徽标挤掉标题(改为悬停显示)
  - 阅读布局:正文自身居中(此前中心偏移 +97 / −60px);宽度三档(舒适 880 / 标准 880~1280 / 全宽),控件移到操作条,旧像素值自动迁移;目录与评论栏在主区宽 <1600 时改为抽屉(此前 1280 下评论浮层压住正文 284px);目录加宽 176 → 220
  - 图表可读性:缩放比 <50% 的图下方出现「点击放大」提示;放大层显示相对原图的真实比例,新增「原始大小」
  - 选区气泡工具栏:上下两边比一下,盖住正文少的那边
- 产物:Web `apps/web/dist` → `/opt/velora/web-dist`(入口 `index.html` sha256 前 16 位 `c892edfb9babef11`)
- 迁移:未执行(无 schema / 服务端改动)
- 回滚点:`/opt/velora/web-dist.bak-20261125T015001Z`(136 个文件)
- 部署方式:`rsync -a`(**未加 `--delete`**)—— 旧哈希的构建产物保留在 `web-dist/assets/`,已经打开的页面仍能懒加载;目录现为 197 个文件。**下次部署前可清理**(旧产物在上面那个回滚点里有一份)
- 冒烟:`/api/health` 200、`/` 200、未登录 `/api/kbs` 401、线上 `index.html` 哈希与本地构建一致、入口 js/css MIME 正确;另在线上地址跑了端到端检查 114 项全过(抽屉 / 并排 42、图表 31、目录快捷键 27、`[TOC]` 与侧栏菜单 14)
- 备注:部署时线上 bundle 与本地工作区的服务端构建**逐字节一致**(sha256 相同)—— 工作区里未提交的知识库后端改动早已在线上运行

### 2026-11-27 Web 发布(独立导图文档整页空白修复)

- 内容:**仅 Web**,API/schema 未动。
  - 症状:独立导图文档(39 / 42 / 51 / 55)打开后正文区空白,只剩工具栏;页面里残留 `导图引擎加载失败:容器元素el的宽高不能为0`。
  - 原因:11-25 阅读布局改版把 `.w-content-wrap` 从 flex 改成 block(作为正文定位容器),但 `.is-mindpage` 的高度链仍靠父级 flex 拉伸:`.w-doc-main { flex:1 }` 在 block 父级里失效 → 高度只剩内容高度(工具栏 47px)→ 画布容器 0 高,simple-mind-map 直接报错不渲染。
  - 修复:`web.css` 给 `.is-mindpage .w-content-wrap` 补 `display:flex; flex-direction:column`(一行);新增守卫 `apps/web/tests/css-regressions.test.ts`「独立导图页:铺满高度链不断」,断言"声明了 flex:1 的那一层,父级必须是 flex 纵向容器",已做变异验证(去掉修复即红)。
- 产物:入口 `index.html` sha256 前 16 位 `fc4bee29d28db990`;`assets/index-CFMRlV3s.js`、`assets/index-B0ovaBg_.css`。线上三个文件 sha256 与本地构建逐字节一致。
- 迁移:未执行(无 schema / 服务端改动)
- 回滚点:`/opt/velora/web-dist.bak-20261127T020059Z`
- 部署方式:`rsync -a`(**未加 `--delete`**)
- 冒烟:`/api/health` 200、`/` 200、未登录 `/api/kbs` 401、入口 js/css MIME 正确;线上 1920 / 1440 / 1280 三档视口 × 文档 42 / 39 共 36 项断言全过(画布高度 917 / 737 / 637,无尺寸报错,编辑器保持隐藏)
- 备注:做了对照构建 —— 把这次 CSS 修复去掉后重建,得到入口 `index-GGhlCTkT.js` / `index-Bfy_TRt4.css`,与上一次线上产物完全一致;证明本次 delta 只有这一处 CSS(顺带确认 Web 的入口 js 文件名哈希会随 CSS 内容变化,不能只比 js 内容)。

### 2026-12-06 API 发布(侧栏文档列表顺序不稳定)

- 内容:**仅 API**,Web 未重新构建(前端不排序、直接沿用服务端顺序)。
  - 症状:在侧栏目录里挨个点文件时,文件列表一直在变(同一目录内的文档互相换位)。
  - 原因:`GET /api/docs`、`/api/docs/shared`、`GET /api/kbs/:id/docs` 都只 `.orderBy(desc(updatedAt))`,没有二级排序键。批量导入 / MCP 连续上传的文档 `updated_at` 常精确到秒相同(线上如 168/169/170、171/180/183/184),同秒文档的先后由 MySQL 自行决定 —— 同一条 SQL 连跑 40 次出现过 5 种顺序。而侧栏在每次切换文档时都会重拉列表(`DocListPanel` 依赖 `[route]`),于是每点一个文件列表就重排一次。
  - 修复:三处排序补 `desc(documents.id)`(同秒时后创建的在前);新增集成测试 `server/tests/docsOrder.test.ts`(同秒 8 篇断言 id 倒序 + 连续两次请求顺序一致,修复前红、修复后绿)。
- 产物:`deploy/build-server.sh` esbuild bundle,`main.js` sha256 `b2d074e6534dc6b3bcc1ff998cab0919cd153d3c0d80d6f8340b3ceb4a030970`(6.2M;与上一版仅差 +60 字节 = 三处排序键)
- 迁移:未执行(无 schema 变更)
- 回滚点:`/opt/velora/deploy/runtime/server-dist.bak-20261206T031551Z`
- 冒烟:`/api/health` 200;以 uid=1 会话连打 `/api/docs` 15 次,15/15 顺序完全一致(同秒组 184,183,180,171 / 170,169,168 均为 id 倒序;修复前 40 次查询出现 5 种顺序);`/api/docs/shared` 15/15 一致;`/api/docs/172`、`/api/docs/172/comments`、`/api/kbs` 均 200
- 备注:重启 api 时在线 WebSocket 会短暂断开并自动重连;已打开的标签页在下一次点开文档(触发重拉)后即为新顺序

### 2026-12-10 API + Web 发布(知识库加入申请改为站内处理,含迁移 0008)

- 内容:**API + Web,含 schema 变更**。
  - 起因:同事申请加入可发现的知识库,owner 没收到任何提醒。原实现只给 owner 发一条飞书私信、申请不落库;而线上飞书应用未配置(`.env.prod` 没有 `FEISHU_APP_ID/SECRET`)、18 个用户 0 个绑定 openId,`notifyUser` 对未绑定用户直接 return —— 通知实际是空操作。
  - 改动:新表 `kb_access_requests`(同一库同一人一行);申请落库;owner / manager 在站内看「待处理的加入申请」并同意(选角色)/ 拒绝;侧栏「知识库」入口有待处理角标;申请人一侧刷新后仍是「已申请」。飞书通知降为附加渠道。决策与原因见 `docs/adr/005-knowledge-base.md` §5。
- 产物:
  - API:`deploy/build-server.sh` esbuild bundle,`main.js` sha256 `f267095e8026a2866013ae58cf893acadb338d45184dc1519eadb3a7689f856d`(上一版 `b2d074e6…`)
  - Web:入口 `index.html` sha256 前 16 位 `6d8dff6a79801d0a`;`assets/index-RzOWy0cR.js`、`assets/index-BJTbnor9.css`
- 迁移:**已执行 0008**(`kb_access_requests`;`__drizzle_migrations` 7 → 8 条)。迁移前另做了一份库备份:`/opt/velora/backups/velora-pre-0008-20261210T074413Z.sql.gz`(单独命名,不覆盖当日定时备份)
- 回滚点:
  - Web:`/opt/velora/web-dist.bak-20261210T074413Z`
  - API:`/opt/velora/deploy/runtime/server-dist.bak-20261210T074413Z`
  - 回滚 Web / API 不需要回滚数据库(新表留着无害;要彻底撤销:`DROP TABLE kb_access_requests`,并删掉 `__drizzle_migrations` 里 `created_at = 1796885185691` 的那一行)
- 部署方式:服务端 `rsync -a` → `--profile migrate run --rm migrate` → `restart api` → Web `rsync -a`(**未加 `--delete`**);`web-dist` 现为 440 个文件
- 冒烟:`/api/health` 200、`/` 200、线上 `index.html` 哈希与本地构建一致、入口 js/css MIME 正确、未登录 `/api/kbs` 401;以 uid=1 的**只读**会话确认 `/api/kbs` 带 `pendingRequests` / `applied`、`/api/kbs/1/access-requests` 返回 `{requests:[]}`;知识库列表 / 概览 / 个人文档页均无控制台报错
- 备注:
  - 发布前核实线上服务端 = `fddf0dd`:把 `fddf0dd` 构建出来与线上 `main.js` 比对。**在仓库以外的目录构建时,esbuild 会把依赖路径写成 `../../../../Volumes/BIGBANG/projects/velora/…` 前缀**,直接比 sha256 会不一致;把该前缀去掉后与线上逐字节一致。服务端 bundle 还依赖 `apps/mcp-server/dist`(构建产物),单独抽出 `server/` 目录构建会缺它。
  - 发布前用生产构建在本地跑了一遍知识库端到端(静态托管 `apps/web/dist`,`/api` 代理到本地起的 `node deploy/runtime/server-dist/main.js`),含三条布局守卫。
  - 重启 api 约 2 秒,在线 WebSocket 断开后自动重连(日志可见各连接重新 join)。重启以来唯一的 5xx 是重启瞬间我自己的健康探测(502),不是用户请求。
  - 12-09 那次申请没有被存下来,需要同事重新点一次「申请访问」(或由 owner 手动加进成员)。

### 2026-12-10(下午)API + Web 发布(个人文档「申请编辑权限」改为站内处理;迁移文件改回连续编号)

- 内容:**API + Web,含 schema 变更与迁移文件改名**。
  - 起因:与上午的知识库申请是同一个问题 —— 只读协作者 / 链接读者点「申请编辑权限」后只给所有者发一条飞书私信、申请不落库;线上飞书通知是空操作,所有者完全不知情。
  - 改动:新表 `doc_access_requests`(同一文档同一人一行);申请落库;owner / manager 在「分享」面板看到待处理申请,同意 = 申请人升为可编辑 / 拒绝;侧栏「我的文档」入口角标、文档行徽标、文档页「分享」按钮角标;申请人刷新后仍是「已提交」,被同意后不刷新即可编辑,被拒绝当场被告知。实时提醒复用文档列表变更通道(用户级房间)。详见 `docs/features.md` 六点六。
- 迁移文件改回连续编号(提交 `4cb4727`):`0006_majestic_prism → 0005`、`0007_sudden_azazel → 0006`、`0008_kb_access_requests → 0007`、新的 `0009_doc_access_requests → 0008`。**本文件此前记录里的编号对应关系:旧 0006 = 现 0005,旧 0007 = 现 0006,上午那条的 0008(kb_access_requests)= 现 0007。** 原因:drizzle-kit 用 journal 条目数当编号,仓库缺 0005,导致每次生成都撞号并覆盖旧快照;迁移器判定"已应用"只看 journal 的 `when`,改名对已应用的库没有影响。
- 产物:
  - API:`main.js` sha256 `959a9c163575a2cc2bf574f7450e0dd2004f4effe36180d14de2093357e4b52c`(上一版 `f267095e…`)
  - Web:入口 `index.html` sha256 前 16 位 `4b03fba75d3a742e`;`assets/index-CB9mdKHW.js`、`assets/index-DLSH7-u1.css`
- 迁移:**已执行 `0008_doc_access_requests`**(`__drizzle_migrations` 8 → 9 条,只新增这一条)。迁移前的库备份:`/opt/velora/backups/velora-pre-0008-doc-20261210T092532Z.sql.gz`
- 回滚点:Web `/opt/velora/web-dist.bak-20261210T092532Z`;API `/opt/velora/deploy/runtime/server-dist.bak-20261210T092532Z`(里面有改名前的迁移文件)。回滚不需要回滚数据库(新表留着无害)。
- 部署方式:同上午。另外删掉了线上迁移目录里改名前的 3 个旧文件(`0006_majestic_prism.sql`、`0007_sudden_azazel.sql`、`0008_kb_access_requests.sql`;备份目录里有原件),目录现为 9 个 sql。`web-dist` 现为 501 个文件。
- 冒烟:`/api/health` 200、`/` 200、线上 `index.html` 哈希 = 本地构建、入口 js/css MIME 正确、未登录 `/api/docs` 401;以 uid=1 的**只读**会话确认 `/api/docs` 带 `pendingRequests`、`/api/docs/shared` 带 `applied`、`/api/docs/:id/access-requests` 返回 `{requests:[]}`;个人文档页 / 文档页 / 分享面板 / 帮助页均无控制台报错。
- 备注:
  - 发布前在一次性临时库上验证了改号后的迁移链:空库全量 9 条;模拟线上状态(已有 8 条、无新表)再迁移只补 1 条;重复执行不变。
  - 发布前用生产构建在本地跑了两条端到端(`kb-e2e.mjs`,以及新增的 `doc-access-e2e.mjs`:两个浏览器上下文,申请 → 所有者当场收到提醒 → 同意 → 申请人不刷新即可编辑并保存 → 拒绝路径)。
  - 重启 api 约 2 秒,在线 WebSocket 断开后自动重连;重启瞬间有几条 MCP 请求(`/mcp`)返回 502,随后恢复正常。
  - **安全问题(待处理,不是这次引入的)**:MCP 客户端用 `?token=vlt_…` 查询串鉴权,nginx 访问日志会把完整 Token 明文记下来(`docker logs velora-nginx` 可见)。建议改成请求头鉴权、或在 nginx 日志里去掉查询串,并轮换现有 Token。

## 验收附录(T32)

- [ ] 权限矩阵:owner/manager 邀请与软删除;editor 编辑;reader 只读+评论;无关用户 404/403 提示明确
- [ ] 性能计时:文档打开 <2s、提交响应 <500ms、跨端可见 ≤3s(NFR-01/02/03)
- [ ] 软删除后列表不可见
- [ ] 导出 zip:md 引用还原 + assets/ 原目录
