/**
 * SourceMarkers —— Typora 式原位源码标记。
 *
 * 光标进入带格式的内容时,在原位置显示 Markdown 标记:
 *   粗体/斜体/删除线/行内代码 → 范围两端显示 **  *  ~~  `
 *   链接 → [文字](url)
 *   标题 → 行首显示 # ## ### …
 * 光标移走后恢复纯渲染效果。
 *
 * 实现:ProseMirror Decoration(widget + node 装饰),标记不可编辑、不参与文档内容。
 *
 * 标记左右两半是两个可选的光标位置(点标记 = 点源码),源码标记始终可见:
 *   开标记左半边 → 标记外侧(范围起点,下一次输入是纯文本)
 *   开标记右半边 → 标记内侧(范围起点,下一次输入继承格式)
 *   闭标记左半边 → 内侧(范围终点);右半边 → 外侧(范围终点)
 * 标记没有文档位置,PM 解析鼠标只能落到「标记之后」。开标记外侧靠翻转 widget 的
 * side(翻进 mark 视图,PM 的 DOM 锚点变成「标记之前」)让光标真的落在 `**` 前;
 * 闭标记外侧清空 storedMarks(输入纯文本),但 WebKit 不接受「标记之后」的光标锚点
 * (会把相邻行内位置归一化回标记内侧),所以那个位置光标视觉上停在 `**` 前一侧。
 *
 * 表格内不显示:标记是行内 widget,会把 `](https://完整URL)` 这种长串塞进单元格,
 * 表格按内容重新分配列宽/行高 —— 点一下表格里的链接,整张表就"跳"一遍,
 * 用户连点到哪都找不着了。表格本身窄且布局敏感,这里一律让位给稳定布局。
 */
import { Extension, getMarkRange } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Mark } from "@tiptap/pm/model";

/** 开闭相同的行内标记 */
const INLINE_MARKERS: Record<string, string> = {
  bold: "**",
  italic: "*",
  strike: "~~",
  code: "`",
};

interface MarkerWidget {
  /** 显示的源码文本,如 "**" 或 "](https://…)" */
  text: string;
  /** 所属 mark 的文档范围 */
  from: number;
  to: number;
  /** 标记在范围的哪一端:start = 开标记,end = 闭标记 */
  edge: "start" | "end";
}

function markerSpan(spec: MarkerWidget): () => HTMLElement {
  return () => {
    const span = document.createElement("span");
    span.className = "vl-md-marker";
    span.textContent = spec.text;
    span.contentEditable = "false";
    // 数据给 handleMarkerClick 用:点哪个标记、这个标记属于哪段范围
    span.setAttribute("data-md-from", String(spec.from));
    span.setAttribute("data-md-to", String(spec.to));
    span.setAttribute("data-md-edge", spec.edge);
    return span;
  };
}

/**
 * @param outsideStart 光标在范围起点且下一次输入是纯文本(点了开标记左半)。
 *   此时把开标记的 side 从 -1 翻成 1:标记落进 mark 视图里,PM 的 DOM 光标锚在
 *   `(strong, 0)` —— 正好在 `**` 之前,WebKit 才会真的画出来。标记视觉位置不变。
 */
function markDecorations(
  $from: Parameters<typeof getMarkRange>[0],
  mark: Mark,
  outsideStart: boolean,
): Decoration[] {
  const range = getMarkRange($from, mark.type, mark.attrs);
  if (!range) return [];

  const openSide = outsideStart && $from.pos === range.from ? 1 : -1;
  const name = mark.type.name;
  if (name === "link") {
    const href = (mark.attrs.href as string) ?? "";
    return [
      Decoration.widget(range.from, markerSpan({ text: "[", from: range.from, to: range.to, edge: "start" }), {
        side: openSide,
        key: `md-a-${range.from}-s${openSide}`,
      }),
      Decoration.widget(range.to, markerSpan({ text: `](${href})`, from: range.from, to: range.to, edge: "end" }), {
        side: 1,
        key: `md-b-${range.to}`,
      }),
    ];
  }
  const marker = INLINE_MARKERS[name];
  if (!marker) return [];
  return [
    Decoration.widget(range.from, markerSpan({ text: marker, from: range.from, to: range.to, edge: "start" }), {
      side: openSide,
      key: `md-a-${range.from}-${name}-s${openSide}`,
    }),
    Decoration.widget(range.to, markerSpan({ text: marker, from: range.from, to: range.to, edge: "end" }), {
      side: 1,
      key: `md-b-${range.to}-${name}`,
    }),
  ];
}

/**
 * 点击源码标记的哪一半,决定下一次输入在标记内还是标记外。
 *
 * 开标记左半 = 外侧(纯文本),右半 = 内侧(继承格式);闭标记对称。
 * 标记是装饰 DOM,没有自己的文档位置:两个位置在文档里是同一个点,差别是
 * storedMarks —— 外侧清空(输入纯文本),内侧显式设成这一段的 marks(输入继承格式)。
 * 标记始终显示;开标记外侧时装饰层翻转它的 side,PM 的 DOM 光标锚点才会落到 `**` 前,
 * 闭标记之后的锚点 WebKit 不接受,那个位置光标视觉上停在 `**` 前一侧。
 */
function handleMarkerClick(view: EditorView, _pos: number, event: MouseEvent): boolean {
  if (!view.editable || event.button !== 0) return false;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  const marker = target.closest(".vl-md-marker");
  if (!(marker instanceof HTMLElement)) return false;

  const from = Number(marker.getAttribute("data-md-from"));
  const to = Number(marker.getAttribute("data-md-to"));
  const edge = marker.getAttribute("data-md-edge");
  if (!Number.isInteger(from) || !Number.isInteger(to) || (edge !== "start" && edge !== "end")) {
    return false;
  }

  // 标记靠左半边 = 点在源码标记之前;靠右半边 = 点在之后。
  // 链接的 ](url) 可能跨行,要用点击所在那一段的 rect,不能用整块 union rect。
  const rect = markerLineRect(marker, event);
  if (!rect) return false;
  const leftHalf = event.clientX < rect.left + rect.width / 2;
  const outside = edge === "start" ? leftHalf : !leftHalf;

  // 开标记 → 范围起点,闭标记 → 范围终点
  const pos = edge === "start" ? from : to;
  const { doc } = view.state;
  if (pos < 0 || pos > doc.content.size) return false;

  const tr = view.state.tr.setSelection(TextSelection.create(doc, pos));
  if (outside) {
    tr.setStoredMarks([]);
  } else {
    // 内侧:显式继承这一段文本的 marks。边界位置 PM 的 marks() 取的是前一个文本节点,
    // 段落中间的粗体开头会读成无格式,不显式设置的话「内侧」输入不进粗体。
    const $pos = doc.resolve(pos);
    const runMarks = (edge === "start" ? $pos.nodeAfter : $pos.nodeBefore)?.marks ?? [];
    tr.setStoredMarks(runMarks);
  }
  // 先 focus 再 dispatch:点 contenteditable=false 的标记时 WebKit 可能让编辑器失焦,
  // 失焦状态下 PM 不会把新选区写回 DOM(光标留在被移除的标记节点里,输入丢失)
  view.focus();
  view.dispatch(tr);

  return true;
}

/** 点击位置落在标记的哪一段(跨越换行的标记每行一段) */
function markerLineRect(marker: HTMLElement, event: MouseEvent): DOMRect | null {
  const rects = Array.from(marker.getClientRects());
  if (!rects.length) return null;
  return (
    rects.find(
      (r) =>
        event.clientX >= r.left &&
        event.clientX <= r.right &&
        event.clientY >= r.top &&
        event.clientY <= r.bottom,
    ) ??
    rects.find((r) => r.width > 0) ??
    rects[0]
  );
}

/** 光标位置是否落在表格内(沿祖先找 tableRole=table 的节点) */
function insideTable($pos: Parameters<typeof getMarkRange>[0]): boolean {
  for (let d = $pos.depth; d > 0; d--) {
    const role = ($pos.node(d).type.spec as { tableRole?: string } | null)?.tableRole;
    if (role === "table") return true;
  }
  return false;
}

export const SourceMarkers = Extension.create({
  name: "sourceMarkers",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("sourceMarkers"),
        props: {
          handleClick: handleMarkerClick,
          decorations(state) {
            const { selection, doc } = state;
            if (selection instanceof NodeSelection) return null;

            const decos: Decoration[] = [];
            const { $from } = selection;

            // 表格(单元格)内的内容不显示源码标记:避免长 URL widget 撑开单元格
            if (insideTable($from)) return null;

            // 行内 mark:光标处的 bold/italic/strike/code/link。
            // PM 的 marks() 在边界上取的是前一个文本节点的格式:段落中间的粗体开头
            // 会读成「无格式」。这里把紧邻文本节点的 mark 也算进来,光标停在标记外侧时
            // 源码标记照样显示。
            const marks = new Set<Mark>($from.marks());
            for (const node of [$from.nodeBefore, $from.nodeAfter]) {
              if (node?.isText) for (const mark of node.marks) marks.add(mark);
            }

            // storedMarks 为空 = 下一次输入纯文本(点了标记外侧);开标记翻转 side,
            // 让 PM 把光标锚到标记前,而不是永远落在「标记之后」。
            const outsideStart = selection.empty && state.storedMarks != null && state.storedMarks.length === 0;
            for (const mark of marks) {
              decos.push(...markDecorations($from, mark, outsideStart));
            }

            // 块级标记:标题行首显示 #
            const parent = $from.parent;
            if (parent.type.name === "heading" && $from.depth >= 1) {
              const pos = $from.before($from.depth);
              decos.push(
                Decoration.node(pos, pos + parent.nodeSize, {
                  "data-mdmarker": "#".repeat(parent.attrs.level as number) + " ",
                  class: "vl-md-srcblock",
                }),
              );
            }

            return decos.length ? DecorationSet.create(doc, decos) : null;
          },
        },
      }),
    ];
  },
});
