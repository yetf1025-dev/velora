/**
 * 表格行列编辑工具:悬停表格时,行头/列头出现增删按钮(上/下插行、左/右插列、删行/删列)。
 * 由 DocPage 挂载(编辑态),基于 DOM 事件委托——不侵入 ProseMirror 插件,
 * 通过 data- 属性定位当前行列,命令走 editor 链。
 */
import { useEffect } from "react";
import type { Editor } from "@tiptap/core";

type Btn = { kind: "row" | "col"; action: "before" | "after" | "delete" };

export function TableTools({ editor }: { editor: Editor }): React.ReactNode {
  useEffect(() => {
    const root = editor.view.dom;
    let bar: HTMLDivElement | null = null;
    let active: { row?: number; col?: number } = {};

    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const destroyBarNow = (): void => {
      bar?.remove();
      bar = null;
      active = {};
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
          runCommand(b, table);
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

    const runCommand = (b: Btn, table: HTMLTableElement): void => {
      // 行列索引 → 文档位置:用 cellSelection 语义不必要,直接对"当前行列"执行
      // tiptap 的 addRow/addColumn 依赖 selection 所在行列,先把光标移到目标 cell
      editor.commands.focus();
      const posInfo = editor.view.posAtCoords({
        left: table.getBoundingClientRect().left + 1,
        top: (b.kind === "row" ? table.rows[active.row ?? 0] : table.rows[0])
          ? (b.kind === "row"
            ? table.rows[active.row ?? 0].getBoundingClientRect().top + 1
            : table.rows[0].cells[active.col ?? 0].getBoundingClientRect().top + 1)
          : table.getBoundingClientRect().top,
      });
      if (posInfo) {
        editor.commands.setTextSelection(posInfo.pos);
      }
      if (b.kind === "row") {
        if (b.action === "delete") editor.commands.deleteRow();
        else if (b.action === "before") editor.commands.addRowBefore();
        else editor.commands.addRowAfter();
      } else {
        if (b.action === "delete") editor.commands.deleteColumn();
        else if (b.action === "before") editor.commands.addColumnBefore();
        else editor.commands.addColumnAfter();
      }
      cancelHide();
      destroyBarNow();
    };

    const onMove = (e: MouseEvent): void => {
      const target = e.target as HTMLElement;
      if (!editor.isEditable) return;
      // 在工具条自身上:取消隐藏计时并保留
      if (bar?.contains(target)) {
        cancelHide();
        return;
      }
      const cell = target.closest("td, th");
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
        active = { row: rowIdx ?? undefined, col: cellIdx };
        renderBar(table, rowIdx, cellIdx);
      } else if (nearTop) {
        active = { col: cellIdx };
        renderBar(table, null, cellIdx);
      } else if (nearLeft) {
        active = { row: rowIdx ?? undefined };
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
