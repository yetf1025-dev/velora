/**
 * 块操作手柄(Notion/桌面端风格):鼠标悬停某块时,在其左侧浮现抓手;
 * 点击弹出格式菜单:转换为 正文/标题/引用/列表/代码块,或删除该块。
 * Web 版自包含下拉菜单(无 Radix 依赖),仅编辑态挂载。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { defaultMindDoc, importXmind, mindDocToOutline, parseMindSource, serializeMindDoc,
  parseMarkdownList, listToMindmap, isMarkdownList, type MindDoc, type MindNode } from "@velora/editor-core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { JSONContent } from "@tiptap/react";
import { copyText } from "../lib/clipboard";

interface HandleState {
  /** 顶层块位置 */
  pos: number;
  /** 相对编辑列容器的偏移 */
  top: number;
  left: number;
}

type MenuAction = { label: string; shortcut?: string; run: () => void };

/** 整块是否为列表(列表节点,或整段都是列表文本) */
function isListLikeBlock(node: PMNode): boolean {
  if (node.type.name === "bulletList" || node.type.name === "orderedList") return true;
  if (node.isTextblock) return isMarkdownList(node.textContent);
  return false;
}

/** 块 → 缩进列表文本(列表节点按层级展开;段落直接取文本) */
function blockToListMarkdown(node: PMNode): string {
  if (node.isTextblock) return node.textContent;
  const lines: string[] = [];
  const walk = (n: PMNode, depth: number): void => {
    if (n.type.name === "listItem") {
      lines.push(`${"  ".repeat(depth)}- ${n.firstChild?.textContent ?? ""}`);
      n.forEach((c) => {
        if (c.type.name === "bulletList" || c.type.name === "orderedList") walk(c, depth + 1);
      });
      return;
    }
    if (n.type.name === "bulletList" || n.type.name === "orderedList") {
      n.forEach((c) => walk(c, depth));
    }
  };
  walk(node, 0);
  return lines.join("\n");
}

/** 导图节点 → ProseMirror 列表节点 JSON */
function mindNodeToListItem(n: MindNode): JSONContent {
  const text = n.data.text ?? "";
  const para: JSONContent = {
    type: "paragraph",
    content: text ? [{ type: "text", text }] : [],
  };
  const kids = n.children.map(mindNodeToListItem);
  return { type: "listItem", content: kids.length > 0 ? [para, { type: "bulletList", content: kids }] : [para] };
}

export function WebBlockHandle({
  editor,
  containerRef,
}: {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
}): React.ReactNode {
  const [handle, setHandle] = useState<HandleState | null>(null);
  const handlePosRef = useRef<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /** 展开面板:表格行列选择 / mermaid 类型选择;null = 无 */
  const [panel, setPanel] = useState<"table" | "mermaid" | null>(null);
  /** ＋ 按钮进入插入模式:菜单只显示插入项,且新块插到当前块下方 */
  const [insertMode, setInsertMode] = useState(false);
  const panelRef = useRef<"table" | "mermaid" | null>(null);
  panelRef.current = panel;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const gripRef = useRef<HTMLButtonElement | null>(null);

  const scheduleHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!menuOpen) {
        setHandle(null);
        handlePosRef.current = null;
      }
    }, 500);
  }, [menuOpen]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMove = (e: MouseEvent) => {
      // 只处理正文上的移动:鼠标移到手柄/菜单/两侧留白上时不定位、
      // 更不触发隐藏(否则悬停手柄 ~500ms 手柄会自己消失,无法点击)
      if (!(e.target instanceof Node) || !editor.view.dom.contains(e.target)) return;
      const posInfo = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!posInfo) {
        scheduleHide();
        return;
      }
      const $pos = editor.state.doc.resolve(posInfo.pos);
      if ($pos.depth < 1) {
        // atom 块(mermaid/svg/toc 等)命中点 resolve 后 depth=0:
        // pos 即顶层块自身位置(段落内文字 depth>=1 不走此分支)
        const at = editor.state.doc.nodeAt(posInfo.pos);
        if (at && at.isBlock && at.isAtom) {
          const dom = editor.view.nodeDOM(posInfo.pos) as HTMLElement | null;
          if (dom) {
            const r = dom.getBoundingClientRect();
            const cRect = container.getBoundingClientRect();
            setHandle({ top: r.top - cRect.top + 2, left: r.left - cRect.left - 46, pos: posInfo.pos });
            handlePosRef.current = posInfo.pos;
            if (hideTimer.current) clearTimeout(hideTimer.current);
            return;
          }
        }
        scheduleHide();
        return;
      }
      // 取顶层块(列表整体/引用整体),避免列表项内段落抖动
      const topPos = $pos.before(1);
      const topNode = $pos.node(1);
      if (!topNode) {
        scheduleHide();
        return;
      }
      // 表格不显示手柄(表格有自己的编辑交互)
      if (topNode.type.name === "table") {
        scheduleHide();
        return;
      }
      const dom = editor.view.nodeDOM(topPos) as HTMLElement | null;
      if (!dom) {
        scheduleHide();
        return;
      }
      // 同一块内移动不重设(避免子元素抖动闪烁)
      if (handlePosRef.current === topPos) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        return;
      }
      if (hideTimer.current) clearTimeout(hideTimer.current);
      const containerRect = container.getBoundingClientRect();
      const domRect = dom.getBoundingClientRect();
      handlePosRef.current = topPos;
      setHandle({
        pos: topPos,
        top: domRect.top - containerRect.top + 2,
        left: domRect.left - containerRect.left - 46,
      });
    };

    const onLeave = (): void => scheduleHide();
    // 容器 mouseleave:指针离开列(且不在手柄等后代上)才真正隐藏
    container.addEventListener("mousemove", onMove);
    container.addEventListener("mouseleave", onLeave);
    return () => {
      container.removeEventListener("mousemove", onMove);
      container.removeEventListener("mouseleave", onLeave);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [editor, containerRef, scheduleHide]);

  // 菜单开着时:点击外部/Escape 关闭
  useEffect(() => {
    if (!menuOpen && !panel) return;
  }, [menuOpen, panel]);  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || gripRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (!handle) return null;

  const focusBlock = (): void => {
    editor.commands.setTextSelection(handle.pos + 1);
  };

  const node = editor.state.doc.nodeAt(handle.pos);
  const nodeKind = node?.type.name;

  /** 按块类型生成菜单项;特殊块不给无意义的转换,改专属动作 */
  const buildActions = (): MenuAction[] => {
    const convert: MenuAction[] = [
      { label: "正文", shortcut: "⌘0", run: () => editor.commands.setParagraph() },
      { label: "一级标题", shortcut: "⌘1", run: () => editor.commands.setNode("heading", { level: 1 }) },
      { label: "二级标题", shortcut: "⌘2", run: () => editor.commands.setNode("heading", { level: 2 }) },
      { label: "三级标题", shortcut: "⌘3", run: () => editor.commands.setNode("heading", { level: 3 }) },
      { label: "引用", shortcut: "⌘⌥Q", run: () => editor.commands.toggleBlockquote() },
      { label: "无序列表", shortcut: "⌘⌥U", run: () => editor.commands.toggleBulletList() },
      { label: "有序列表", shortcut: "⌘⌥O", run: () => editor.commands.toggleOrderedList() },
      { label: "任务列表", shortcut: "⌘⌥T", run: () => editor.commands.toggleTaskList() },
      { label: "代码块", shortcut: "⌘⌥C", run: () => editor.commands.toggleCodeBlock() },
      { label: "插入表格 ›", run: () => setPanel("table") },
      { label: "插入 Mermaid 图 ›", shortcut: "⌘⌥M", run: () => setPanel("mermaid") },

    ];
    if (nodeKind === "codeBlock") {
      return [
        { label: "转为正文", run: () => editor.commands.setParagraph() },
        { label: "语言: TypeScript", run: () => editor.commands.updateAttributes("codeBlock", { language: "typescript" }) },
        { label: "语言: JavaScript", run: () => editor.commands.updateAttributes("codeBlock", { language: "javascript" }) },
        { label: "语言: Python", run: () => editor.commands.updateAttributes("codeBlock", { language: "python" }) },
        { label: "语言: Bash", run: () => editor.commands.updateAttributes("codeBlock", { language: "bash" }) },
        { label: "语言: Rust", run: () => editor.commands.updateAttributes("codeBlock", { language: "rust" }) },
      ];
    }
    if (nodeKind === "mermaid") {
      const source = (node?.attrs.source as string) ?? "";
      return [{ label: "复制 Mermaid 源码", run: () => void copyText(source)}];
    }
    if (nodeKind === "svgBlock") {
      const source = (node?.attrs.source as string) ?? (node?.attrs.src as string) ?? "";
      return [{ label: "复制 SVG 源码", run: () => void copyText(String(source)) }];
    }
    if (nodeKind === "mindmap") {
      const doc = parseMindSource((node?.attrs.source as string) ?? "");
      if (!doc) return [];
      return [
        { label: "复制为 Markdown 大纲", run: () => void copyText(mindDocToOutline(doc)) },
        {
          label: "导图展平为列表",
          run: () => convertMindToBulletList(doc),
        },
      ];
    }
    // 普通块:检测是否整块是列表,给出"转思维导图"入口
    if (node && isListLikeBlock(node)) {
      convert.push({ label: "列表转为思维导图", run: () => convertBlockListToMindmap() });
    }
    if (nodeKind === "toc" || nodeKind === "details") {
      return [];
    }
    return convert;
  };

  const actions = buildActions();

  /** ＋ 模式菜单:只列"可插入的新块";表格/mermaid 走面板,其余直接命令 */
  const insertActions: MenuAction[] = [
    { label: "表格 ›", run: () => setPanel("table") },
    { label: "Mermaid 图 ›", run: () => setPanel("mermaid") },
    { label: "思维导图", run: () => insertAfter("mindmap", { source: serializeMindDoc(defaultMindDoc()) }) },
    { label: "导入 XMind…", run: () => pickXmindAndInsert() },
    { label: "代码块", run: () => insertBelow(() => editor.commands.setCodeBlock()) },
    { label: "引用块", run: () => insertBelow(() => editor.commands.setBlockquote()) },
    { label: "无序列表", run: () => insertBelow(() => editor.commands.toggleBulletList()) },
    { label: "有序列表", run: () => insertBelow(() => editor.commands.toggleOrderedList()) },
    { label: "任务列表", run: () => insertBelow(() => editor.commands.toggleTaskList()) },
    { label: "分割线", run: () => insertBelow(() => editor.commands.setHorizontalRule()) },
    { label: "图片", run: () => pickImageAndInsert() },
  ];

  /** 当前块下方插一个空段并执行块型命令(命令作用于该空段) */
  const insertBelow = (cmd: () => void): void => {
    editor
      .chain()
      .focus()
      .command(({ tr, dispatch }) => {
        const pos = handlePosRef.current;
        if (pos == null || dispatch == null) return false;
        const blockNode = tr.doc.nodeAt(pos);
        if (!blockNode) return false;
        tr.insert(pos + blockNode.nodeSize, tr.doc.type.schema.nodes.paragraph.create());
        return true;
      })
      .setTextSelection(editor.state.selection.to)
      .run();
    cmd();
    setMenuOpen(false);
    setPanel(null);
  };

  /** 选本地图片 → 上传 → 当前块下方插入 image 节点 */
  const pickImageAndInsert = (): void => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        insertBelow(() => editor.chain().focus().setImage({ src: String(reader.result) }).run());
      };
      reader.readAsDataURL(file);
      setMenuOpen(false);
    };
    input.click();
  };

  /** 当前块(整块是列表)原地替换为思维导图块 */
  const convertBlockListToMindmap = (): void => {
    const pos = handlePosRef.current;
    if (pos == null) return;
    const blockNode = editor.state.doc.nodeAt(pos);
    if (!blockNode) return;
    const md = blockToListMarkdown(blockNode);
    const items = parseMarkdownList(md);
    if (items.length === 0) {
      window.alert("当前块没有可转换的列表内容");
      return;
    }
    const source = serializeMindDoc(listToMindmap(items));
    editor
      .chain()
      .focus()
      .insertContentAt({ from: pos, to: pos + blockNode.nodeSize }, { type: "mindmap", attrs: { source } })
      .run();
    setMenuOpen(false);
    setHandle(null);
    handlePosRef.current = null;
  };

  /** 导图展平:原地替换为嵌套列表(结构无损,节点备注不保留) */
  const convertMindToBulletList = (doc: MindDoc): void => {
    const pos = handlePosRef.current;
    if (pos == null) return;
    const blockNode = editor.state.doc.nodeAt(pos);
    if (!blockNode) return;
    const items = doc.root.children.map((n) => mindNodeToListItem(n));
    // 根节点作首个条目,子节点挂在它下面,避免根标题丢失
    const rootItem: JSONContent = {
      type: "listItem",
      content: [{ type: "paragraph", content: doc.root.data.text ? [{ type: "text", text: doc.root.data.text }] : [] },
        ...(items.length > 0 ? [{ type: "bulletList", content: items }] : [])],
    };
    editor
      .chain()
      .focus()
      .insertContentAt({ from: pos, to: pos + blockNode.nodeSize }, { type: "bulletList", content: [rootItem] })
      .run();
    setMenuOpen(false);
    setHandle(null);
    handlePosRef.current = null;
  };

  const runAction = (run: () => void): void => {    focusBlock();
    run();
    // 插入面板(table/mermaid)需要菜单保持挂载(面板是菜单兄弟节点);
    // 其他动作照旧收起菜单
    if (!panelRef.current) setMenuOpen(false);
    editor.commands.focus();
  };

  const deleteBlock = (): void => {
    const blockNode = editor.state.doc.nodeAt(handle.pos);
    if (!blockNode) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: handle.pos, to: handle.pos + blockNode.nodeSize })
      .run();
    setMenuOpen(false);
    setHandle(null);
    handlePosRef.current = null;
  };

  /** 选本地 .xmind → 解析 → 当前块下方插入导图块 */
  const pickXmindAndInsert = (): void => {
    const at = handlePosRef.current;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xmind";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void file
        .arrayBuffer()
        .then((buf) => importXmind(new Uint8Array(buf)))
        .then((doc) => insertAfter("mindmap", { source: serializeMindDoc(doc) }, at))
        .catch((e: unknown) => window.alert(`导入失败:${e instanceof Error ? e.message : String(e)}`));
    };
    input.click();
  };

  /** 在当前块之后插入原子块(mermaid / mindmap) */
  const insertAfter = (
    type: "mermaid" | "mindmap",
    attrs: Record<string, unknown>,
    at: number | null = handlePosRef.current,
  ): void => {
    editor
      .chain()
      .focus()
      .command(({ tr, dispatch }) => {
        const pos = at;
        if (pos == null || dispatch == null) return false;
        const blockNode = tr.doc.nodeAt(pos);
        if (!blockNode) return false;
        const end = pos + blockNode.nodeSize;
        const schema = tr.doc.type.schema;
        tr.insert(end, [schema.nodes[type].create(attrs)]);
        return true;
      })
      .run();
  };

  return (
    <div
      className="vl-block-handle"
      style={{ top: handle.top, left: handle.left }}
      onMouseEnter={() => {
        if (hideTimer.current) clearTimeout(hideTimer.current);
      }}
      onMouseLeave={scheduleHide}
    >
      <button
        ref={gripRef}
        type="button"
        className="vl-block-handle-btn"
        title="块操作(转换格式 / 插入 / 删除)"
        onClick={() => { setInsertMode(false); setMenuOpen((v) => !v); }}
      >
        ⠿
      </button>
      <button
        type="button"
        className="vl-block-handle-btn vl-block-insert-btn"
        title="在下方插入"
        onClick={() => { setInsertMode(true); setMenuOpen(true); }}
      >
        ＋
      </button>

      {menuOpen ? (
        <div ref={menuRef} className="w-block-menu" role="menu">
          {(insertMode ? insertActions : actions).map((a) => (
            <button key={a.label} type="button" role="menuitem" className="w-block-item" onClick={() => runAction(a.run)}>
              <span>{a.label}</span>
              {a.shortcut ? <span className="w-block-shortcut">{a.shortcut}</span> : null}
            </button>
          ))}
          {actions.length > 0 ? <div className="w-block-sep" /> : null}
          <button type="button" role="menuitem" className="w-block-item danger" onClick={deleteBlock}>
            <span>🗑 删除本块</span>
          </button>
        </div>
      ) : null}

      {/* 插入面板:表格行列选择 / Mermaid 类型选择(菜单右侧展开) */}
      {panel === "table" ? (
        <TableGridPicker
          onPick={(rows, cols) => {
            setPanel(null);
            setMenuOpen(false);
            editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
          }}
          onCancel={() => setPanel(null)}
        />
      ) : null}
      {panel === "mermaid" ? (
        <MermaidTypePicker
          onPick={(source) => {
            setPanel(null);
            setMenuOpen(false);
            insertAfter("mermaid", { source });
          }}
          onCancel={() => setPanel(null)}
        />
      ) : null}
    </div>
  );
}

/* ── 表格行列网格选择器(8×8 悬停展开,Notion 式) ── */
function TableGridPicker({ onPick, onCancel }: { onPick: (rows: number, cols: number) => void; onCancel: () => void }): React.ReactNode {
  const [hover, setHover] = useState({ r: 3, c: 3 });
  return (
    <div className="w-insert-panel" onMouseLeave={onCancel}>
      <div className="w-tbl-grid">
        {Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 8 }, (_, c) => (
            <button
              key={`${r}-${c}`}
              type="button"
              className={r < hover.r && c < hover.c ? "on" : ""}
              onMouseEnter={() => setHover({ r: r + 1, c: c + 1 })}
              onClick={() => onPick(hover.r, hover.c)}
            />
          )),
        )}
      </div>
      <div className="w-tbl-grid-label">{hover.r} 行 × {hover.c} 列</div>
    </div>
  );
}

/* ── Mermaid 类型选择(常用图示模板) ── */
const MERMAID_TEMPLATES: { key: string; name: string; source: string }[] = [
  { key: "flow", name: "流程图", source: "graph LR\n  A[开始] --> B{条件?}\n  B -- 是 --> C[处理]\n  B -- 否 --> D[结束]\n  C --> D\n" },
  { key: "seq", name: "时序图", source: "sequenceDiagram\n  participant 用户\n  participant 服务端\n  用户->>服务端: 请求\n  服务端-->>用户: 响应\n" },
  { key: "class", name: "类图", source: "classDiagram\n  class Doc {\n    +String title\n    +save()\n  }\n  class Comment {\n    +String body\n  }\n  Doc \"1\" --> \"*\" Comment\n" },
  { key: "state", name: "状态图", source: "stateDiagram-v2\n  [*] --> 草稿\n  草稿 --> 已发布: 发布\n  已发布 --> 草稿: 撤回\n  已发布 --> [*]\n" },
  { key: "er", name: "ER 图", source: "erDiagram\n  USER ||--o{ DOC : 创建\n  DOC ||--o{ COMMENT : 拥有\n  USER {\n    int id\n    string name\n  }\n" },
  { key: "gantt", name: "甘特图", source: "gantt\n  title 项目排期\n  dateFormat  YYYY-MM-DD\n  section 阶段一\n  设计 :done, 2026-10-01, 3d\n  开发 :2026-10-04, 5d\n  section 阶段二\n  测试 :2026-10-09, 3d\n" },
];

function MermaidTypePicker({ onPick, onCancel }: { onPick: (source: string) => void; onCancel: () => void }): React.ReactNode {
  return (
    <div className="w-insert-panel" onMouseLeave={onCancel}>
      <div className="w-mmd-list">
        {MERMAID_TEMPLATES.map((t) => (
          <button key={t.key} type="button" onClick={() => onPick(t.source)}>
            <span className="name">{t.name}</span>
            <span className="key">{t.key}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
