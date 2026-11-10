# Velora MCP Server

AI 通过 MCP(Model Context Protocol)操作 Velora 云端文档:拉列表、读正文、本地文档上云并关联、评论读写(AI 评论带 🤖 标识)、按评论改写再上云。

## 工具

| 工具 | 功能 |
|---|---|
| `velora_list_docs` | 云端文档列表(我的 + 共享;含 id/标题/版本/角色/收藏) |
| `velora_get_doc` | 读云端文档全文与版本(按 doc_id / 关联的 local_path / **title 标题**;含角色与可否编辑;改写前先读) |
| `velora_upload_doc` | 新建云端文档:`content_md` 直传全文,或 `local_path` 读本机 md(相对路径图片一并上传并建立 本地↔云端 关联) |
| `velora_get_comments` | 文档评论列表(按 doc_id / 关联的 local_path / **title 标题**;含锚定引文、失效与解决标记;重名返回候选) |
| `velora_add_comment` | 发表评论(AI 经 MCP 发的自动带 🤖 标识):锚定评论须 quote=正文字面片段,或 parent_id 回复已有评论 |
| `velora_resolve_comment` | 标记评论解决/重新打开(改完文档后关闭对应评论形成闭环) |
| `velora_delete_comment` | 删除评论(连同回复;谨慎使用) |
| `velora_update_doc` | 新全文提交云端(乐观锁,冲突自动三方合并并提示);local_path 关联的同时写回本地,纯云端文档用 title/doc_id |
| `velora_get_linkage` | 查看 本地路径 ↔ 云端文档 关联表(`~/.velora/mcp-links.json`) |
| `velora_rename_doc` | 重命名文档标题(editor 及以上;≤200 字) |
| `velora_list_folders` | 目录树(仅自己创建的;层级缩进渲染) |
| `velora_create_folder` | 创建目录(可 parent_id 嵌套) |
| `velora_move_doc` | 转移文档到目录 / 移回根(manager 及以上;目录须自建;移入不存在的 id 会列出现有目录) |

## 两种接入方式的文件语义

| 接入 | 工具进程位置 | 上传方式 |
|---|---|---|
| stdio(本机) | 与 AI 客户端同机 | `local_path` 或 `content_md` 都行;图片自动上云、建立本地关联 |
| HTTP(`/mcp?token=…`) | Velora 服务端 | 只能 `content_md`(AI 先读文件再传全文);本地路径/关联表在远端无意义,已关闭并给出明确提示 |

`registerTools(server, api, { localFs })` 控制这层语义:stdio 入口传 `true`,server 的 HTTP 路由传 `false`。

## 配置

1. Web 端「头像 → API Token」创建 Token(形如 `vlt_…`,仅显示一次)
2. AI 客户端(如 Claude Code)注册 MCP:

```bash
claude mcp add velora -- /Volumes/BIGBANG/projects/velora/apps/mcp-server/dist/index.js
```

环境变量(写入配置或 shell profile):

```
VELORA_TOKEN=vlt_…            # 必填
VELORA_BASE_URL=http://192.168.3.25:8090   # 选填,默认生产地址
```

带环境变量的注册方式:

```bash
claude mcp add velora -e VELORA_TOKEN=vlt_你的token -- node /Volumes/BIGBANG/projects/velora/apps/mcp-server/dist/index.js
```

## 典型工作流

```
AI: velora_list_docs                      → 看到文档
AI: velora_get_doc(title=…)               → 读最新全文与版本(改写前先读)
AI: velora_upload_doc(/path/文档.md)       → 上云 + 关联
    (协作者在 Web 端选中文字评论)
AI: velora_get_comments(local_path=…)     → 读到评论与锚定原文
AI: 改写全文(按评论意见)
AI: velora_update_doc(local_path, 新全文)  → 写回本地 + 上云 v+1
```

## AI 评论标识

调用 MCP 的必然是 AI:经 API Token 通道创建的评论,云端打 `via_ai` 标记,Web/桌面端显示 🤖 徽标。
标识由**认证通道**决定(服务端写入),请求体不可伪造;Web 会话发表的评论永不带标识。

## 权限语义

- Token = 创建者身份:owner/manager/editor 可 `update_doc`;reader 只读工具
- `update_doc` 走与编辑器同一套乐观锁(baseVersion 基线),云端被他人更新过会自动块级三方合并,同块冲突返回明细由 AI 决策
- 关联表 `~/.velora/mcp-links.json` 是本机视角,可手动编辑/删除
