# Velora 阅读与编辑体验优化方案

## 一、Markdown 阅读体验优化

### 1.1 当前问题分析

**阅读模式缺失**
- 无专门的"阅读模式"，编辑和阅读共用同一界面
- 块手柄、格式化工具等编辑元素在纯阅读场景下干扰视线
- 建议：添加 `⌘⌥R` 切换阅读模式（隐藏编辑工具，增大字号，优化行距）

**长文档阅读定位困难**
- 目录（TOC）仅在左侧固定显示，滚动时无法快速定位当前章节
- 建议：添加"浮动进度指示器"，显示当前阅读位置（如：`第 3 章 / 共 8 章`）

**代码块阅读体验不足**
- 代码块无行号（难以讨论特定行）
- 无语法高亮主题切换（暗色主题下默认配色可能不适合）
- 无"复制代码"快捷按钮
- 建议：
  - 添加行号开关（默认关闭，避免复制时带上行号）
  - 提供 3-5 种代码高亮主题
  - 右上角添加"复制"按钮

**表格可读性问题**
- 宽表格超出内容区域时横向滚动不明显
- 无冻结首行/首列功能
- 建议：
  - 宽表格自动显示滚动提示阴影
  - 添加"冻结首行"选项（类似 Excel）

**数学公式渲染**
- KaTeX 渲染正常，但无法复制公式源码（LaTeX）
- 建议：双击公式显示源码弹窗，支持一键复制

### 1.2 沉浸式阅读增强

**专注模式**
```typescript
// 新增专注模式状态
const [focusMode, setFocusMode] = useState(false);

// 专注模式特性：
// 1. 隐藏侧栏、评论栏、工具栏
// 2. 正文宽度固定 680px（最佳阅读宽度）
// 3. 字号放大 1.1 倍，行距 1.8
// 4. 背景色切换为护眼色（米黄色 #FFF9E6）
// 5. Esc 或 ⌘⌥R 退出
```

**阅读进度保存**
```typescript
// 自动记录阅读位置
localStorage.setItem(`doc-${docId}-scroll`, String(scrollY));

// 打开文档时恢复位置（带平滑滚动）
useEffect(() => {
  const saved = localStorage.getItem(`doc-${docId}-scroll`);
  if (saved) {
    window.scrollTo({ top: Number(saved), behavior: 'smooth' });
  }
}, [docId]);
```

**预估阅读时间**
```typescript
// 根据字数估算阅读时间（中文 300 字/分钟，英文 200 词/分钟）
const estimateReadTime = (text: string): string => {
  const cjkCount = (text.match(/[一-龥]/g) || []).length;
  const wordCount = text.split(/\s+/).length - cjkCount;
  const minutes = Math.ceil((cjkCount / 300) + (wordCount / 200));
  return `${minutes} 分钟`;
};

// 在标题栏显示："约 8 分钟阅读"
```

---

## 二、Markdown 编辑体验优化

### 2.1 当前问题分析

**快捷键覆盖不全**
- 缺少常用操作：删除线（⇧⌘X）、高亮（⇧⌘H）、清除格式（⌘\）
- 表格操作无快捷键（插入行/列、删除行/列）
- 建议：参考 Typora 的快捷键体系

**Markdown 源码编辑模式缺失**
- 当前是纯所见即所得，无法直接编辑 Markdown 源码
- 高级用户可能需要精确控制 Markdown 语法（如多级列表缩进）
- 建议：
  - 添加 `⌘⌥S` 切换源码模式
  - 源码模式下提供 Monaco Editor，支持语法高亮和自动补全

**粘贴行为不一致**
- 从外部粘贴富文本时，格式化规则不可预测
- 建议：
  - 默认粘贴为纯文本（保留 Markdown 语法）
  - ⇧⌘V 粘贴为富文本（保留格式）
  - 粘贴后显示 toast："已粘贴为纯文本，⌘Z 可撤销"

**图片处理体验不足**
- 粘贴图片后无法直接调整尺寸（需要切换到源码模式改 `![](url){width=500}`）
- 无图片压缩提示（大图会拖慢加载）
- 建议：
  - 点击图片显示尺寸调整手柄
  - 上传前检测大小，>1MB 提示压缩（可选）
  - 支持拖拽调整图片位置

**表格编辑复杂**
- 插入表格需要手动输入 Markdown 语法
- 单元格合并、对齐等高级功能缺失
- 建议：
  - `⌘⌥T` 弹出表格配置弹窗（行数、列数）
  - 右键单元格显示上下文菜单（插入/删除行列、合并单元格）

### 2.2 协作编辑增强

**冲突解决体验优化**（已在 P1 待办中提及）
```typescript
// 并排对比视图
interface ConflictDiffView {
  local: string;      // 本地版本
  remote: string;     // 云端版本
  merged: string;     // 预览合并结果
}

// 逐块选择冲突解决策略
const resolveConflict = (strategy: 'local' | 'remote' | 'manual') => {
  // ...
};
```

**实时协作光标**
```typescript
// WebSocket 推送其他用户的光标位置
interface CollabCursor {
  userId: number;
  userName: string;
  position: number;  // 文档中的位置
  selection: { from: number; to: number };
}

// 渲染其他用户的光标（彩色标记）
<div 
  className="collab-cursor" 
  style={{ 
    left: cursorX, 
    top: cursorY,
    borderColor: userColor 
  }}
>
  {userName}
</div>
```

**编辑历史对比**
```typescript
// 版本对比视图（类似 Git diff）
const showVersionDiff = (v1: number, v2: number) => {
  const diff = diffMarkdown(versions[v1], versions[v2]);
  // 高亮差异：红色删除，绿色新增，黄色修改
};
```

---

## 三、XMind 编辑体验优化

### 3.1 当前问题分析

**导入体验**
- XMind 8 (content.xml) 解析依赖 simple-mind-map，兼容性不足
- 导入后丢失部分样式（如自定义主题、图标、连线样式）
- 建议：
  - 完善 XMind 2020+ (content.json) 的样式映射
  - 导入后显示"样式保留度报告"（如：90% 保留，图标缺失 2 个）

**编辑功能局限**
- 当前编辑器基于 simple-mind-map，功能相对简单
- 缺少高级功能：
  - 自由主题（非层级节点）
  - 关系线（跨分支连接）
  - 概要（括号形式的子节点组）
  - 浮动主题（独立于主树的注释）
- 建议：
  - 评估是否切换到更强大的思维导图引擎（如 Markmap、Jsmind）
  - 或在 simple-mind-map 基础上扩展（成本更高）

**导出保真度**
- "补丁式"导出依赖原始 XMind 文件，新建导图导出时样式丢失
- 建议：
  - 新建导图时预设 3-5 种主题模板（对应 XMind 默认主题）
  - 导出时完整重建 XMind 结构（不依赖原文件）

**性能问题**
- 500+ 节点的大型导图渲染卡顿
- 建议：
  - 虚拟渲染：只渲染视口内的节点
  - 折叠态节点延迟加载子节点

### 3.2 独立思维导图页面增强

**全屏模式**
```typescript
// 独立思维导图全屏编辑（无侧栏、无评论栏）
const [fullscreen, setFullscreen] = useState(false);

// F11 或双击画布背景进入全屏
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if (e.key === 'F11') {
      e.preventDefault();
      setFullscreen(v => !v);
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, []);
```

**演示模式**
```typescript
// 自动展开路径：从根节点逐层展开，每层停留 2 秒
const startPresentation = async () => {
  const walk = async (node: MindNode, depth = 0) => {
    await new Promise(r => setTimeout(r, 2000));
    // 缩放并居中到当前节点
    zoomToNode(node.data.uid);
    for (const child of node.children) {
      await walk(child, depth + 1);
    }
  };
  await walk(mindDoc.root);
};
```

**快捷导航**
```typescript
// 面包屑导航：显示当前节点的路径
<div className="mind-breadcrumb">
  <button onClick={() => jumpTo(root)}>根节点</button>
  <span>→</span>
  <button onClick={() => jumpTo(parent)}>父节点</button>
  <span>→</span>
  <strong>当前节点</strong>
</div>

// 节点搜索：⌘F 搜索节点文字，高亮匹配项
const searchNodes = (keyword: string): MindNode[] => {
  const results: MindNode[] = [];
  const walk = (node: MindNode) => {
    if (node.data.text.includes(keyword)) results.push(node);
    node.children.forEach(walk);
  };
  walk(mindDoc.root);
  return results;
};
```

---

## 四、跨格式增强

### 4.1 Markdown ↔ XMind 互转

**Markdown 列表 → 思维导图**
```typescript
// 自动识别层级列表并转换为思维导图
const markdownToMind = (md: string): MindDoc => {
  // 解析 Markdown 列表
  const lines = md.split('\n').filter(l => /^[ \t]*[-*+]\s/.test(l));
  
  // 构建树形结构
  const buildTree = (lines: string[]): MindNode => {
    // ...递归构建
  };
  
  return {
    v: 1,
    layout: "mindMap",
    root: buildTree(lines),
  };
};

// 触发方式：选中列表 → 右键 → "转换为思维导图"
```

**思维导图 → Markdown 大纲**
```typescript
// 导出为 Markdown 层级列表
const mindToMarkdown = (doc: MindDoc): string => {
  const walk = (node: MindNode, depth = 0): string => {
    const indent = '  '.repeat(depth);
    const line = `${indent}- ${node.data.text}`;
    const children = node.children.map(c => walk(c, depth + 1)).join('\n');
    return children ? `${line}\n${children}` : line;
  };
  return walk(doc.root);
};

// 触发方式：思维导图块 → 右键 → "导出为列表"
```

### 4.2 混排优化

**Markdown 文档内嵌思维导图块**
- 当前已支持 ````mindmap` 围栏，但视觉上与正文分离不明显
- 建议：
  - 思维导图块添加浅色背景（#F8FAFC）
  - 块顶部显示"思维导图"标签 + 布局切换下拉菜单
  - 鼠标悬停显示"全屏编辑"按钮

**思维导图节点嵌入 Markdown 内容**
- 当前节点只支持纯文本 + 备注
- 建议：
  - 节点双击进入"富文本编辑模式"，支持 Markdown 格式化
  - 节点内可插入代码块、表格、图片（小型文档化）

---

## 五、性能优化

### 5.1 大文档优化

**虚拟滚动**
```typescript
// 当文档超过 1000 行时，启用虚拟滚动
const useVirtualScroll = (content: JSONContent, threshold = 1000) => {
  const lineCount = countLines(content);
  if (lineCount < threshold) return { enabled: false };
  
  // 只渲染视口内的 50 行 ± 20 行缓冲区
  const visibleRange = calculateVisibleRange(scrollY, lineHeight);
  return {
    enabled: true,
    visibleNodes: content.content.slice(visibleRange.start, visibleRange.end),
  };
};
```

**延迟加载图片和 Mermaid 图表**
```typescript
// Intersection Observer 监听视口
const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      const node = entry.target;
      // 触发渲染
      renderNode(node);
    }
  });
});

// 初始只渲染占位符
<div ref={placeholderRef} style={{ height: aspectRatio * width }}>
  加载中...
</div>
```

### 5.2 思维导图性能

**增量渲染**
```typescript
// 只重新渲染变更的节点
const updateNode = (uid: string, newData: Partial<MindData>) => {
  const node = findNode(doc.root, uid);
  if (!node) return;
  
  // 局部更新，不重绘整棵树
  node.data = { ...node.data, ...newData };
  renderNode(uid);  // 只渲染单个节点
};
```

**画布分层**
```typescript
// 将导图分层渲染：背景层、连线层、节点层、选中层
<canvas ref={bgLayer} />      // 背景网格
<canvas ref={lineLayer} />    // 连线（变更少，缓存）
<canvas ref={nodeLayer} />    // 节点（频繁变更）
<canvas ref={selectLayer} />  // 选中框（临时层）
```

---

## 六、实施优先级

| 优先级 | 优化项 | 预估工时 | 用户价值 |
|-------|--------|---------|---------|
| **P0** | 代码块复制按钮 + 行号 | 0.5d | 高 |
| **P0** | 阅读进度保存 | 0.5d | 高 |
| **P0** | 粘贴行为优化 | 1d | 高 |
| **P1** | 阅读模式 / 专注模式 | 2d | 中 |
| **P1** | 图片尺寸调整 | 1d | 中 |
| **P1** | Markdown ↔ XMind 互转 | 3d | 高 |
| **P2** | 源码编辑模式 | 2d | 低 |
| **P2** | 虚拟滚动（大文档） | 3d | 中 |
| **P2** | 实时协作光标 | 4d | 中 |
| **P2** | XMind 高级功能扩展 | 10d+ | 中 |

---

## 七、设计稿参考

**阅读模式布局**
```
┌─────────────────────────────────────────┐
│                                         │
│            [退出阅读模式 Esc]            │
│                                         │
│         ╔═══════════════════╗          │
│         ║                   ║          │
│         ║   正文内容         ║          │
│         ║   (680px 宽度)     ║          │
│         ║   字号放大、行距宽松 ║          │
│         ║                   ║          │
│         ╚═══════════════════╝          │
│                                         │
│    [进度: 第 3 章 / 共 8 章 · 已读 40%]  │
│                                         │
└─────────────────────────────────────────┘
```

**代码块增强**
```markdown
┌──────────────────────────────────────┐
│ TypeScript  [复制]  [显示行号 ☐]     │
├──────────────────────────────────────┤
│ 1  function hello(name: string) {    │
│ 2    return `Hello, ${name}!`;       │
│ 3  }                                 │
└──────────────────────────────────────┘
```

**思维导图混排**
```markdown
# 项目架构

前端采用 React + TypeScript 技术栈：

```mindmap
{
  "layout": "logicalStructure",
  "root": {
    "data": { "text": "前端架构" },
    "children": [
      { "data": { "text": "UI 层" }, "children": [...] },
      { "data": { "text": "逻辑层" }, "children": [...] }
    ]
  }
}
```

后端采用 Node.js + PostgreSQL。
```

需要我开始实施这些优化吗？建议从 **P0 优先级**开始：代码块增强 + 阅读进度保存 + 粘贴行为优化。
