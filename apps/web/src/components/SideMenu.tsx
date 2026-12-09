/**
 * 侧栏弹出菜单(文档行「⋯」/ 目录行「⋯」):渲染到 body,贴着触发行定位。
 *
 * 为什么不挂在行里面:侧栏的文档树在 `.w-side-scroll`(overflow-y:auto)里,
 * 而 overflow-y:auto 会把 overflow-x 也钳成 auto —— 挂在滚动容器内部的 absolute 菜单,
 * 只要伸出容器边界就被裁掉,且没有滚动条可达。线上实测(2026-11-24):滚到底后打开
 * 最后一行的菜单,184px 全部被裁,5 个菜单项一个都点不到,同时还把滚动区撑高 180px。
 *
 * 做法:portal 到 body + position: fixed,不受任何滚动祖先裁切;下方放不下时向上翻。
 * 纵向贴整行(向下弹贴行底、向上翻贴行顶),横向与「⋯」按钮右缘对齐。
 * 打开期间菜单跟随行(每帧比对行与视口):列表滚动、窗口缩放、别处新建/删除文档
 * 导致行挪位,都能跟上;行从页面上消失(被删)则关闭。
 *
 * 沿用 .w-side-doc-pop / .w-side-folder-pop 两个类名:样式和「点菜单内部不关闭」的判定
 * (按类名 closest)都已经在用,不必另起一套。
 */
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const GAP = 4; // 菜单与行的间距
const MARGIN = 8; // 菜单与视口边缘的最小距离

/** 菜单在视口内的落位 */
export type SideMenuPlacement = { left: number; top: number; maxHeight: number };

/** 纵向贴着谁(整行)、横向对齐谁(「⋯」按钮) */
export type SideMenuAnchor = {
  /** 整行:菜单向下弹贴行底,向上翻贴行顶 */
  row: { top: number; bottom: number; right: number };
  /** 「⋯」按钮:菜单与它的右缘对齐。它平时 display:none(只在 :hover 显示),
   *  键盘聚焦打开时矩形全为 0 —— 那样就回退到行的右缘 */
  trigger?: { right: number; width: number } | null;
};

/** 按钮有没有有效矩形(不占布局时宽高为 0) */
function hasBox(r: { width: number; height: number } | null | undefined): r is { width: number; height: number } {
  return !!r && r.width > 0 && r.height > 0;
}

/** 由行/按钮矩形、菜单自然尺寸、视口尺寸算出落位。纯函数,便于单测。 */
export function placeSideMenu(
  anchor: SideMenuAnchor,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): SideMenuPlacement {
  // 横向:右缘对齐「⋯」按钮;按钮不占布局时对齐行右缘。两侧都不越出视口
  const alignRight = anchor.trigger && anchor.trigger.width > 0 ? anchor.trigger.right : anchor.row.right;
  const maxLeft = Math.max(MARGIN, viewport.width - menu.width - MARGIN);
  const left = Math.min(Math.max(MARGIN, alignRight - menu.width), maxLeft);
  // 纵向:优先放下方;放不下且上方更宽敞时向上翻。贴的是整行,不是按钮 ——
  // 按钮在行中间,贴按钮的话向上翻会盖住这一行(连「⋯」自己都被盖住)
  const below = viewport.height - anchor.row.bottom - GAP - MARGIN;
  const above = anchor.row.top - GAP - MARGIN;
  const flip = menu.height > below && above > below;
  // 所选方向的可用高度:放得下就是自然高度,放不下就限高(菜单内部自己滚动)。
  // 不设下限 —— 两个方向都很窄时,宁可菜单很矮也不能越出视口
  const maxHeight = Math.max(0, Math.floor(flip ? above : below));
  const shown = Math.min(menu.height, maxHeight);
  const top = flip ? anchor.row.top - GAP - shown : anchor.row.bottom + GAP;
  return { left: Math.round(left), top: Math.round(top), maxHeight };
}

export function SideMenu({
  getAnchor,
  side,
  onClose,
  children,
}: {
  /** 触发按钮(「⋯」)。菜单纵向贴它所在的整行、横向与它的右缘对齐。传取值函数:
   *  调用方按 id 把按钮存在 Map 里;直接传 RefObject 会要求每行一个 ref(hook 数量不能随行数变) */
  getAnchor: () => HTMLElement | null;
  side: "doc" | "folder";
  /** 锚点从页面上消失时调用(行被删 / 列表切走) */
  onClose: () => void;
  children: React.ReactNode;
}) {
  // 外层负责定位与限高(可滚),内层永远是内容的自然高度 —— 量内层就能拿到自然高度,
  // 不必去猜"当前高度是不是被限过"
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<SideMenuPlacement | null>(null);
  // getAnchor / onClose 都用 ref 读最新值:跟随锚点的循环只启动一次,
  // 不因为父组件重渲染(调用方传的是内联箭头函数,每次都是新引用)而拆掉重来
  const getAnchorRef = useRef(getAnchor);
  getAnchorRef.current = getAnchor;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    let raf = 0;
    let last: { key: string; mw: number; mh: number } | null = null;
    const tick = (): void => {
      const outer = outerRef.current;
      const inner = innerRef.current;
      const trigger = getAnchorRef.current();
      // 触发按钮没了(行被删除 / 列表切换):关闭
      if (!outer || !inner || !trigger || !trigger.isConnected) {
        onCloseRef.current();
        return;
      }
      const t = trigger.getBoundingClientRect();
      const rowEl = trigger.closest(".w-side-doc-wrap, .w-side-folder");
      // 纵向贴整行。找不到行容器时退回按钮本身
      const row = (rowEl ?? trigger).getBoundingClientRect();
      const m = inner.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const anchor: SideMenuAnchor = {
        row: { top: row.top, bottom: row.bottom, right: row.right },
        trigger: hasBox(t) ? { right: t.right, width: t.width } : null,
      };
      const next = {
        key: `${anchor.row.top}|${anchor.row.bottom}|${anchor.row.right}|${anchor.trigger?.right ?? ""}|${vw}x${vh}`,
        mw: m.width,
        mh: m.height,
      };
      if (!last || last.key !== next.key || last.mw !== next.mw || last.mh !== next.mh) {
        last = next;
        const placed = placeSideMenu(anchor, { width: m.width, height: m.height }, { width: vw, height: vh });
        setPos((prev) =>
          prev && prev.left === placed.left && prev.top === placed.top && prev.maxHeight === placed.maxHeight ? prev : placed,
        );
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return createPortal(
    <div
      ref={outerRef}
      className={side === "doc" ? "w-side-doc-pop" : "w-side-folder-pop"}
      style={{
        position: "fixed",
        // 首帧(left/top 未定)先藏在屏幕外,量完高度再落位,避免在 (0,0) 闪一下
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        maxHeight: pos?.maxHeight,
        overflowY: "auto",
        // fixed 定位下 z-index 要盖住正文与抽屉
        zIndex: 1000,
      }}
    >
      <div ref={innerRef} className="w-side-pop-inner">
        {children}
      </div>
    </div>,
    document.body,
  );
}
