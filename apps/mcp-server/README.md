# Velora MCP Server

AI 通过 MCP(Model Context Protocol)操作 Velora 云端文档:拉列表、本地文档上云并关联、读评论、按评论改写再上云。

## 工具

| 工具 | 功能 |
|---|---|
| `velora_list_docs` | 云端文档列表(我的 + 共享;含 id/标题/版本/角色/收藏) |
| `velora_upload_doc` | 本地 md 上云(相对路径图片一并上传),建立 本地↔云端 关联 |
| `velora_get_comments` | 文档评论列表(按 doc_id / 关联的 local_path / **title 标题**;含锚定引文与失效标记;重名返回候选) |
| `velora_update_doc` | 新全文提交云端(乐观锁,冲突自动三方合并并提示);local_path 关联的同时写回本地,纯云端文档用 title/doc_id |
| `velora_get_linkage` | 查看 本地路径 ↔ 云端文档 关联表(`~/.velora/mcp-links.json`) |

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
AI: velora_upload_doc(/path/文档.md)       → 上云 + 关联
    (协作者在 Web 端选中文字评论)
AI: velora_get_comments(local_path=…)     → 读到评论与锚定原文
AI: 改写全文(按评论意见)
AI: velora_update_doc(local_path, 新全文)  → 写回本地 + 上云 v+1
```

## 权限语义

- Token = 创建者身份:owner/manager/editor 可 `update_doc`;reader 只读工具
- `update_doc` 走与编辑器同一套乐观锁(baseVersion 基线),云端被他人更新过会自动块级三方合并,同块冲突返回明细由 AI 决策
- 关联表 `~/.velora/mcp-links.json` 是本机视角,可手动编辑/删除
