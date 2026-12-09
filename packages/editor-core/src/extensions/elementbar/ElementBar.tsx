/**
 * 元素操作条(ElementBar):Markdown 元素悬停时在右上角淡入的一排操作。
 * 代码块、图片、表格、Mermaid、SVG、任务列表、折叠块、公式、[TOC]、HTML 块共用。
 * 放在 editor-core(而不是 apps/web):折叠块、HTML 块的 NodeView 在这里,桌面端也用得到。
 * 样式在同目录的 elementbar.css,由消费方 import。
 *
 * 原则(与原型第 ⑥ 屏一致):
 *   ① 不占布局 —— 绝对定位在元素的右上角,悬停前后元素尺寸不变;
 *      悬停显隐用 opacity,不用 display(否则鼠标移向操作条的途中会经过"没有它"的瞬间而关闭)
 *   ② 每个按钮都有 title;危险操作(删除等)放最后、单独一组
 *   ③ 只读用户也能用:复制、下载、放大这类"阅读动作"不看编辑权限
 *
 * 放进 ProseMirror 节点里的注意点(和图表提示条、代码块复制按钮是同一个坑):
 *   PM 会在 mousedown 上做节点选中 / 拖拽,把这次按下吃掉,后面的 click 到不了 React。
 *   所以容器和每个按钮都在 mousedown 上 preventDefault + stopPropagation。
 *   preventDefault 顺带避免按下时把正文的选区清掉。
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";

export type ElementBarAction = {
  /** 稳定的 key */
  key: string;
  title: string;
  /** 图标(线性,14px)。和 label 二选一或都给 */
  icon?: ReactNode;
  /** 文字。窄的操作条可以只给图标 */
  label?: string;
  onClick: () => void;
  /** 当前处于"开"状态(如行号已显示):按钮高亮 */
  active?: boolean;
  /** 危险操作:放在最后、单独一组,悬停变红 */
  danger?: boolean;
  /** 不可用时的提示;给了就渲染成 disabled */
  disabledReason?: string;
};

const stopMouseDown = (e: ReactMouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

export function ElementBar({ actions, align = "right", label }: { actions: ElementBarAction[]; align?: "left" | "right"; label: string }): React.ReactNode {
  const enabled = actions.filter((a) => !a.disabledReason);
  const normal = enabled.filter((a) => !a.danger);
  const danger = enabled.filter((a) => a.danger);
  const disabled = actions.filter((a) => a.disabledReason);
  if (enabled.length === 0 && disabled.length === 0) return null;
  return (
    <div className="vl-elbar" data-align={align} role="toolbar" aria-label={label} contentEditable={false} onMouseDown={stopMouseDown}>
      {normal.map((a) => (
        <ElementBarButton key={a.key} a={a} />
      ))}
      {danger.length > 0 ? <span className="vl-elbar-sep" aria-hidden="true" /> : null}
      {danger.map((a) => (
        <ElementBarButton key={a.key} a={a} />
      ))}
      {disabled.map((a) => (
        <ElementBarButton key={a.key} a={a} />
      ))}
    </div>
  );
}

function ElementBarButton({ a }: { a: ElementBarAction }): React.ReactNode {
  const disabled = !!a.disabledReason;
  return (
    <button
      type="button"
      className={`vl-elbar-btn${a.active ? " on" : ""}${a.danger ? " danger" : ""}${a.label ? " has-label" : ""}`}
      title={disabled ? a.disabledReason : a.title}
      aria-label={a.title}
      aria-pressed={a.active}
      disabled={disabled}
      onMouseDown={stopMouseDown}
      onClick={(e) => {
        e.stopPropagation();
        a.onClick();
      }}
    >
      {a.icon}
      {a.label ? <span className="vl-elbar-lbl">{a.label}</span> : null}
    </button>
  );
}
