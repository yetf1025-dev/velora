---
status: accepted
type: lightweight-spec
topic: 登录后功能导航(分步引导 + 新特性公告)
date: 2026-11-11
module: web
---

# 登录后功能导航 设计方案(精简版)

## 背景

Velora web 版(`apps/web/`)近期特性上线较密(侧栏目录联动、段落协作锁、在线成员、评论等),存在两个问题:

- **新用户**:登录后不知道 web 版有哪些能力(目录导航、所见即所得编辑、协作、帮助入口)
- **老用户**:新特性上线无感知,功能触达率低

预期效果:新用户登录后自动出现一次性分步引导;新特性上线后老用户登录看到公告卡片;用户均可关闭,"看过了"就不再重复出现。

## 方案概述

两套机制,共用一个 localStorage 状态层,内容全部前端写死(带版本号,随发版生效):

### 1. 首次分步引导(Spotlight Tour)

新用户登录后首次进入**任意已登录界面**时自动开始:全屏半透明遮罩 + 聚光灯高亮目标元素 + 气泡卡片(标题/说明/步骤指示/【上一步】【下一步】【跳过】)。

**触发时机(已修正)**:原设计只在 `route === "/docs"` 触发,会导致两类用户永远看不到引导——从书签/刷新直接落到 `#/doc/:id` 的用户,以及分享链接匿名阅读后再登录的用户。改为:

- 条件一:`probed && me`(已完成登录探测)
- 条件二:`shouldShowTour(me.id)` 为真
- 条件三:进入任一已登录路由后**延迟约 600ms** 再启动(等侧栏文档树首帧渲染完,锚点才有尺寸)

若当前不在 `/docs`,先自动 `navigate("/docs")` 再启动——所有锚点都在 `/docs` 上,避免锚点缺失。

**步骤设计**(锚点均为 `/docs` 页常驻元素,加 `data-tour` 属性定位):

| 步骤 | 锚点(`data-tour`) | 内容要点 |
|------|--------------------|----------|
| ① | `sidebar`(侧栏容器) | 目录与文件夹导航,最近打开的文档 |
| ② | `search`(顶栏搜索框) | ⌘K 全局搜索文档 |
| ③ | `welcome`(主区欢迎 hero) | 打开即编辑、所见即所得、⌘S 保存;打开文档后可用划词评论、在线成员、协作锁 |
| ④ | `help`(顶栏帮助按钮) | 帮助页:MCP 接入、快捷键、常见问题 |

协作能力(评论/在线成员/协作锁)只在 `/doc/:id` 渲染,欢迎页不可指,故并入步骤③文案描述,不单独设步。

命名说明:步骤③锚点由 `main` 改为 `welcome`,与真实元素 `.w-welcome-hero` 对应(`main` 过于泛化,且打开文档后主区滚动容器是 `.w-doc-scroll`)。

**交互细则**:

- Esc / 点遮罩 = 跳过,与【跳过】等效
- 走完最后一步 → 写入"已完成";**跳过也写入已完成**(否则每次登录都弹)
- 引导开始前若侧栏处于收起态,**先展开**(`setSidebarCollapsed(false)`)——收起态虽然仍有 52px 窄图标条,但内容不可识别
- 引导开始前若处于专注模式(`focus-mode` 会把 `--sidebar-w` 置 0,侧栏直接消失),先退出专注模式
- 引导期间锁 body 滚动;目标元素若不在视口内,先 `scrollIntoView` 再定位
- `resize` / 侧栏拖宽时用 rAF 重算聚光位置

**Esc 处理(已修正)**:原设计称"卡片 `onKeyDown` 捕获 Esc 且不透传"。但该监听挂在 div 上,只有它拿到焦点才生效;而 `useReadingMode` 在 **window 上**监听 Esc,事件会先冒泡到 window 被专注模式吃掉。改为:

- Tour 用 **`window` 级 `keydown` + `capture: true`** 监听 Esc,处理完 `stopPropagation()` + `preventDefault()`,确保不透传给阅读模式与编辑器快捷键层
- 关闭时移除该监听

### 2. 新特性公告卡片(WhatsNew)

老用户登录后首次进入主界面(任意 authed 路由),若有未读版本号,右上角弹公告卡片(自绘 fixed 卡片,参照现有 `Toast.tsx` 模式):

```
✨ Velora 更新了                    ✕
 · 侧栏目录自动联动
 · 段落协作锁防冲突
 · 在线成员展示
           [知道了]
```

点【知道了】/✕ → 记录"已读到版本 N"。**增量算法(已修正)**:

原设计写"只展示新增条目",但只存 `read = N` 一个整数,且新用户会被直接置为当前版本——这会让「V1 有 3 条、V2 加 1 条」时,已读 V1 的用户只看到 V2 那 1 条,而**新用户和跳过 Tour 的用户会错过全部内容**。

定稿算法:

- 待展示条目 = `WHATS_NEW_ITEMS.filter(item => item.version > readVersion)`
- 即**严格增量**:只展示比已读版本更新的条目
- 首次登录(无记录)时 `readVersion = 0`,因此会看到**全部历史条目**(而非只看到当前版本),避免新用户错过

**两机制衔接(已修正)**:

- 新用户**走完** Tour → 把公告已读号置为当前版本(Tour 已覆盖能力介绍,不再叠弹公告)
- 新用户**跳过** Tour → **不**置公告已读(跳过意味着没看内容,下次登录应看到公告卡片)

### 3. 状态与内容定义

**localStorage(按用户隔离,沿用 `velora-` 前缀)**:

- `velora-tour-done-{me.id}` = `"1"`:首次引导已完成/跳过
- `velora-whatsnew-read-{me.id}` = `"3"`:已读到的公告版本号

清缓存/换设备会再看一次,已接受(内部平台,代价可换零后端改动)。

**内容常量** `apps/web/src/lib/whatsNew.ts`:

```ts
export const WHATS_NEW_VERSION = 1;          // 每次新特性 +1,老用户即看到增量
export const WHATS_NEW_ITEMS: { version: number; title: string; desc?: string }[] = [
  { version: 1, title: "侧栏目录自动联动" },
  { version: 1, title: "段落协作锁防冲突" },
  { version: 1, title: "在线成员展示" },
];
export const TOUR_STEPS: TourStep[] = [ /* 步骤①~④:锚点/标题/正文 */ ];
```

新增特性只改这个文件(版本号 +1、追加条目),不改组件。

### 4. 文件落点

| 文件 | 职责 |
|------|------|
| `apps/web/src/lib/guideState.ts` | localStorage 读写 + `shouldShowTour` / `pendingWhatsNew` / `markTourDone` / `markWhatsNewRead` 纯函数,可单测 |
| `apps/web/src/lib/whatsNew.ts` | 版本号 + 引导步骤 + 公告条目常量(运营面:发版时编辑此文件) |
| `apps/web/src/components/Tour.tsx` + `tour.css` | 分步引导:遮罩 + 聚光灯(`getBoundingClientRect` 定位,巨型 box-shadow 挖洞)+ 气泡 |
| `apps/web/src/components/WhatsNewCard.tsx` | 公告卡片 |
| `apps/web/src/App.tsx` | 挂载:`me` 就绪 + route 判定后条件渲染;欢迎页锚点元素补 `data-tour` 属性 |
| `apps/web/src/pages/DocListPanel.tsx` | 侧栏容器补 `data-tour="sidebar"` |

### 5. 关键技术点

- **聚光灯**:一个 fixed 遮罩 div,`box-shadow: 0 0 0 9999px rgba(0,0,0,.5)` + `border-radius`,尺寸随目标 `getBoundingClientRect()` 设置;`resize`/侧栏宽度变化时 rAF 重算
- **不引入新依赖**:web 包无 Radix,全部自绘(与 `w-*` 类体系一致);不用 driver.js 等 tour 库
- **触发判定在 `App.tsx`**:`probed && me` 后,Tour 用 `shouldShowTour(me.id)` + 延迟 600ms + 必要时先回 `/docs`;WhatsNewCard 仅当 `pendingWhatsNew(me.id).length > 0`
- **Esc 处理**:window 级 capture 监听,见上

## 验收标准

- [ ] 新用户(无 `velora-tour-done-*` 记录)登录后自动出现分步引导;走完或跳过后刷新/重登不再出现
- [ ] 新用户从 `#/doc/:id` 深链或分享链接登录,引导同样会出现(先回 `/docs`)
- [ ] 老用户在新版本发布后登录,右上角弹公告卡片,点【知道了】或 ✕ 后不再出现;同一版本重复登录不弹
- [ ] `WHATS_NEW_VERSION` +1 后,已读旧版的用户再次弹卡,且只展示 `version > read` 的条目
- [ ] 首次登录(无已读记录)能看到全部历史公告条目
- [ ] 跳过 Tour 的用户下次登录仍会看到公告卡片;走完 Tour 的用户不会
- [ ] 任意步骤 Esc / 点遮罩可跳过,且不会触发阅读模式/专注模式的 Esc 行为
- [ ] 侧栏收起状态下开始引导,自动展开侧栏,锚点元素可见
- [ ] `guideState.ts` 纯函数有单测(vitest,覆盖首访/已读/增量判定)

## 风险与注意事项

- **localStorage 固有限制**:换设备/清缓存重看一次——内部平台可接受,数据结构(版本号整数)预留升级到服务端记录的空间
- **锚点元素漂移**:侧栏拖宽、窗口 resize 会让聚光错位——已用 resize 重算缓解;引导期间禁用侧栏拖宽把手最优(可选优化)
- **多标签页并发**:两个标签页同时登录,各弹各的,无冲突(localStorage 各写各的,幂等)
- **欢迎页文案与引导重复**:步骤③文案侧重"协作能力"避免复述快捷键
