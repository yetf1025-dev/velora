/**
 * 表格行列编辑工具:悬停表格时,行头/列头出现增删按钮(上/下插行、左/右插列、删行/删列)。
 * 由 DocPage 挂载(编辑态),基于 DOM 事件委托——不侵入 ProseMirror 插件,
 * 悬停的单元格决定操作目标,命令走 editor 链。
 */
import { useEffect } from "react";
import type { Editor } from "@tiptap/core";

type Btn = { kind: "row" | "col"; action: "before" | "after" | "delete" };

/**
 * 节点结构的最小接口(避免为一行递归引入 prosemirror 类型依赖)。
 * 单元格内容是 block+,命令需要一个文本位置,所以向下找第一个 textblock。
 */
type BlockNode = {
  isTextblock: boolean;
  isAtom: boolean;
  nodeSize: number;
  childCount: number;
  child(index: number): BlockNode;
};

/**
 * 在 node 内部找第一个文本位置(绝对文档位置)。
 * 只在 node 内部递归,找不到返回 null —— 保证选区绝不跨出单元格。
 */
function firstTextPos(node: BlockNode, contentStart: number): number | null {
  let pos = contentStart;
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child.isTextblock) return pos + 1;
    if (!child.isAtom) {
      const inner = firstTextPos(child, pos + 1);
      if (inner != null) return inner;
    }
    pos += child.nodeSize;
  }
  return null;
}

export function TableTools({ editor }: { editor: Editor }): React.ReactNode {
  useEffect(() => {
    const root = editor.view.dom;
    let bar: HTMLDivElement | null = null;
    // 鼠标悬停的那个单元格:行列命令都按「选区所在单元格」定位,
    // 所以点击时要把光标放进它,而不是用表格左上角坐标反推行列
    let active: { cell: HTMLElement | null } = { cell: null };

    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const destroyBarNow = (): void => {
      bar?.remove();
      bar = null;
      active = { cell: null };
    };
    const destroyBar = (): void => {
      // 延迟销毁:鼠标从表格滑向工具条的路上有非表格元素(表格边框/padding),
      // 立即销毁会连工具条一起没了(另一个"选不中")
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(destroyBarNow, 120);
    };
    const cancelHide = (): void => {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = null;
    };

    const ensureBar = (): HTMLDivElement => {
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "w-tbl-tools";
        document.body.appendChild(bar);
      }
      return bar;
    };

    const renderBar = (table: HTMLTableElement, rowIdx: number | null, colIdx: number | null): void => {
      cancelHide();
      const el = ensureBar();
      const tRect = table.getBoundingClientRect();
      const btn = (b: Btn, label: string, title: string, danger = false): HTMLButtonElement => {
        const el2 = document.createElement("button");
        el2.type = "button";
        el2.textContent = label;
        el2.title = title;
        if (danger) el2.className = "danger";
        el2.onmousedown = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          runCommand(b);
        };
        return el2;
      };
      el.innerHTML = "";
      if (rowIdx != null) {
        el.appendChild(btn({ kind: "row", action: "before" }, "↑插入行", "在当前行上方插入一行"));
        el.appendChild(btn({ kind: "row", action: "after" }, "↓插入行", "在当前行下方插入一行"));
        el.appendChild(btn({ kind: "row", action: "delete" }, "删除行", "删除当前行", true));
        // 定位:行头左侧
        const row = table.rows[rowIdx];
        const rRect = row.getBoundingClientRect();
        el.style.left = tRect.left > 84 ? `${tRect.left - 78}px` : `${tRect.left + 2}px`;
        // 纵向条高约 90px:行高不足时顶对齐该行,够则垂直居中
        el.style.top = rRect.height > 100 ? `${rRect.top + rRect.height / 2 - 45}px` : `${rRect.top}px`;
      } else if (colIdx != null) {
        el.appendChild(btn({ kind: "col", action: "before" }, "←插入列", "在当前列左侧插入一列"));
        el.appendChild(btn({ kind: "col", action: "after" }, "→插入列", "在当前列右侧插入一列"));
        el.appendChild(btn({ kind: "col", action: "delete" }, "删除列", "删除当前列", true));
        // 定位:列头上方
        const firstRow = table.rows[0];
        const cell = firstRow?.cells[colIdx];
        if (cell) {
          const cRect = cell.getBoundingClientRect();
          el.style.left = `${Math.max(6, cRect.left + cRect.width / 2 - 36)}px`;
          // 纵向条高约 90px:表格顶缘空间不足时,改为显示在表格内部顶端
          el.style.top = tRect.top > 100 ? `${tRect.top - 96}px` : `${tRect.top + 2}px`;
        }
      }
    };

    const runCommand = (b: Btn): void => {
      // 行列命令(addRow/deleteRow/addColumn/deleteColumn)都看「选区所在单元格」,
      // 所以先把光标放进鼠标悬停的那个单元格。
      // 注意不能用表格左上角坐标反推:横坐标永远取 table.left + 1,
      // 于是停在第一列——这就是「删除列永远删第一列」的根因。
      // posAtDOM 直接由 DOM 单元格换算文档位置,不依赖布局/命中测试,
      // 横向滚动的超宽表格里也照样准确。
      const cell = active.cell && root.contains(active.cell) ? active.cell : null;
      const finish = (): void => {
        cancelHide();
        destroyBarNow();
      };
      if (!cell) {
        finish();
        return;
      }
      editor.commands.focus();
      // 选区必须落在单元格内的文本位置:行列命令读 selection.$from 定位行列,
      // 停在「单元格内容起点」(非文本位置)会触发 prosemirror 的
      // "TextSelection endpoint not pointing into a node with inline content" 警告
      let target: number | null;
      try {
        const start = editor.view.posAtDOM(cell, 0);
        const $start = editor.state.doc.resolve(start);
        target = $start.parent.inlineContent
          ? start
          : firstTextPos($start.node($start.depth), start);
      } catch {
        // 单元格已脱离文档(协作端替换了节点等):宁可不动,也不要删错行列
        finish();
        return;
      }
      if (target == null) {
        finish();
        return;
      }
      editor.commands.setTextSelection(target);
      if (b.kind === "row") {
        if (b.action === "delete") editor.commands.deleteRow();
        else if (b.action === "before") editor.commands.addRowBefore();
        else editor.commands.addRowAfter();
      } else {
        if (b.action === "delete") editor.commands.deleteColumn();
        else if (b.action === "before") editor.commands.addColumnBefore();
        else editor.commands.addColumnAfter();
      }
      finish();
    };

    const onMove = (e: MouseEvent): void => {
      const target = e.target as HTMLElement;
      if (!editor.isEditable) return;
      // 在工具条自身上:取消隐藏计时并保留
      if (bar?.contains(target)) {
        cancelHide();
        return;
      }
      const cell = target.closest<HTMLElement>("td, th");
      const table = cell?.closest("table") as HTMLTableElement | null;
      if (!cell || !table || !root.contains(table)) {
        destroyBar();
        return;
      }
      const rowIdx = (cell.parentElement as HTMLTableRowElement | null)?.rowIndex ?? null;
      const cellIdx = Array.from(cell.parentElement?.children ?? []).indexOf(cell);
      // 悬停首行/首列 → 显示对应维度工具;否则清除(保持轻量,不上 float menu)
      const nearTop = rowIdx === 0;
      const nearLeft = cellIdx === 0;
      if (nearTop && nearLeft) {
        active = { cell };
        renderBar(table, rowIdx, cellIdx);
      } else if (nearTop) {
        active = { cell };
        renderBar(table, null, cellIdx);
      } else if (nearLeft) {
        active = { cell };
        renderBar(table, rowIdx, null);
      } else {
        destroyBar();
      }
    };

    document.addEventListener("mousemove", onMove);
    return () => {
      document.removeEventListener("mousemove", onMove);
      if (hideTimer) clearTimeout(hideTimer);
      destroyBarNow();
    };
  }, [editor]);

  return null;
}
