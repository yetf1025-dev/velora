# 导图节点级评论 · 设计方案

日期:2026-11-03
范围:云端独立导图文档(整页画布)的按节点评论。文档内嵌导图块(预览只读)与桌面端(无云端文档)不在本期。

## 一、锚点模型

现有评论锚点是文本三元组 `{quote, prefix, suffix}`(W3C text-quote 简化版,`server/src/lib/anchor.ts`)。新增一种判别式锚点:

```
{ kind: "mind-node", uid: string, quote: string }
```

- `uid`:节点稳定 id(`MindNode.uid`,XMind 导入自带,smm 运行时也会给缺 uid 节点补齐)。
- `quote`:节点纯文本,**仅作侧栏展示**,不参与匹配。
- 旧锚点没有 `kind` 字段,按 `{quote,prefix,suffix}` 走原文本匹配——判别方式:`"kind" in anchor && anchor.kind === "mind-node"`。
- `comments.anchorJson` 是 JSON 列,**无需迁移**。

## 二、uid 持久化(关键前提)

smm 初始化会给缺 uid 的节点在内存里补 uid,但 `contentKey` 刻意忽略 uid(防幽灵提交,`MindMapCanvas.tsx:61`),所以这些生成的 uid 从不落盘——直接对内存 uid 发评论,刷新后即失联。

解法:**评论流程强制提交一次含 uid 的 source**。

- `MindMapCanvas` 暴露 `apiRef:{ currentDoc(): MindDoc; commitUids(): void }`。
  `commitUids()` 取 `currentDoc()`(getData(true) 含 uid),把 `keyRef` 更新为含 uid 的 key 后走既有 `onChange(next)` → `MindmapPage` 防抖写回块 attrs → 正常保存/WS 同步链路。
- 触发时机:点「评论」按钮、及写入评论前,先 `commitUids()`。
- 外部更新 effect 仍用无 uid 的 `contentKey` 比较,uid-only 变化不会引发回灌循环。

## 三、服务端(server/)

1. `lib/anchor.ts`
   - 新增 `mindAnchorResolvable(contentMd, anchor): boolean`:取 mindmap fence(`standaloneMindSource` + `parseMindSource`,纯函数,从 `@velora/editor-core` 引入;esbuild 会打进 bundle)→ 遍历树找 uid。
   - `anchorResolvable` 保持只管文本锚点;新增统一入口 `anchorHit(contentMd, anchor)`,内部按 kind 分派。
2. `routes/comments.ts` POST
   - `anchor.kind === "mind-node"`:校验 uid 非空字符串 + `mindAnchorResolvable`,miss → 422 `ANCHOR_MISS`(前端文案「锚定文字已不在文档中」沿用)。
   - 文本锚点分支不变。
3. `revalidateAnchors`(文档更新后重匹配):同样按 kind 分派,uid 丢失 → `mismatch=true`,重新命中 → false;有变更照旧广播 `commentsInvalidated`。
4. WS `commentAdded` / GET 列表:anchor 原样透传,零改动。
5. 单测(`server/tests/comments.test.ts`):mind-node 锚点 创建成功 / uid 不存在 422 / 删除节点后 mismatch 翻转并广播。

## 四、editor-core(packages/editor-core)

1. `mindmap/model.ts`
   - `findMindNode(doc: MindDoc, uid: string): MindNode | null`
   - `ensureUids(doc: MindDoc): { doc: MindDoc; changed: boolean }`(为缺 uid 节点生成 `mm-<random>` 形式 uid)
2. `mindmap/MindMapCanvas.tsx` 新增可选 props(全部缺省即旧行为):
   - `onActiveNode?: (n: { uid: string; text: string } | null) => void`——挂 `node_active` 事件取单一活动节点;多选/取消选中传 null。
   - `badges?: Record<uid, number>`——节点角标(评论数),DOM 覆盖层实现:监听 `node_tree_render_end` + resize,用 `renderer.findNodeByUid(uid).getRect()` 定位,绝对定位在 `.vl-mm-canvas` 上;点击角标 = 请求该节点评论(或聚焦)。
   - `focusUid?: string | null`——变化时 `findNodeByUid(uid)` → `active()` + `moveNodeToCenter()`(Render.js 已有这对 API,已核实存在)。
   - `onNodeComment?: (n: { uid: string; text: string }) => void`——提供时工具栏出现「评论」按钮(仅单节点可用),点击先 `commitUids()` 再回调。
   - `apiRef?: RefObject<{ currentDoc(): MindDoc; commitUids(): void } | null>`。
3. `mindmap/MindmapPage.tsx`:把 `badges / focusUid / onNodeComment / apiRef` 透传给画布;不感知评论业务。

## 五、Web(apps/web)

1. `lib/api.ts`:`addComment` 的 anchor 类型放宽为文本锚点或 mind-node 锚点。
2. `pages/DocPage.tsx` mind 分支(`mindPage`):
   - **入口**:选中单节点 → 工具栏「评论」→ 打开 composer(fixed 定位在画布工具栏下方,复用现有 `commentOpen`/`commentBody`/`commentErr` 状态与发送函数)。发送 anchor = `{ kind: "mind-node", uid, quote: 节点文本 }`。
   - **角标**:`comments` 变化 → 计算 `Record<uid, count>`(mismatch 的也计数,渲染时置灰)传给 MindmapPage。
   - **侧栏**:现有 `w-comments-side` 评论栏在 mind 页照常渲染(它挂在文档列之外);锚定卡片区 `w-cmt-anchored` 是编辑列内布局,mind 页本来就不渲染,`recomputeCardTops` 里 `findQuoteRange` 找不到 quote 自然跳过——mind-node 评论只出现在侧栏列表。
   - **定位**:侧栏卡片点击时,若 `anchor.kind === "mind-node"` → `setFocusUid(uid)`(画布居中高亮),否则走现有滚动到引文逻辑。
   - mind 页隐藏 `SelectionToolbar`(已是现状),composer 关闭时清 `focusUid`。
3. `web.css`:角标样式(`.vl-mm-badge`,数字气泡;mismatch 灰)、composer 定位微调。

## 六、测试与验收

- 根 vitest:`ensureUids`/`findMindNode` 纯函数用例。
- server vitest:第三节用例(真 MySQL,复用现有 comments 测试基建)。
- apps/web vitest:现有 26 例回归。
- browser mjs(`apps/web/tests/mindmap.browser.mjs` 追加,复用其注册/登录方式):
  1. 建独立导图文档 → 选中节点 → 评论 → 侧栏出现、画布角标 +1;
  2. 删除该节点(文档更新)→ 服务端 mismatch → 角标置灰/侧栏标记;
  3. 第二会话(WS)收到 commentAdded 实时出现。
- tsc 全绿(根 / editor-core / apps/web / server)。

## 七、风险与对策

- smm 0.14 的 `findNodeByUid`/`moveNodeToCenter`/`node_active` 已在源码核实存在(Render.js:2094/1973、Render.js:465);角标矩形 `getRect()` 若与变换叠加有偏差,退化为用节点中心坐标定位。
- `commitUids` 与并发协作者竞争:走普通事务 + WS 广播,与既有编辑同步无差别;冲突由现有 collabLock / 文档版本链路兜底。
- quote 展示文本取 `plainText(node.data.text)`,节点改名后评论侧栏显示旧文本(与文本评论 mismatch 行为一致,可接受)。

## 实施顺序

1. editor-core:model + MindMapCanvas props + MindmapPage 透传
2. server:anchor 分派 + 路由校验 + revalidate + 单测
3. web:composer/角标/定位 + 样式
4. 全量测试 → 浏览器验证 → 征求确认后部署
