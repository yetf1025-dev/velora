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

## 验收附录(T32)

- [ ] 权限矩阵:owner/manager 邀请与软删除;editor 编辑;reader 只读+评论;无关用户 404/403 提示明确
- [ ] 性能计时:文档打开 <2s、提交响应 <500ms、跨端可见 ≤3s(NFR-01/02/03)
- [ ] 软删除后列表不可见
- [ ] 导出 zip:md 引用还原 + assets/ 原目录
