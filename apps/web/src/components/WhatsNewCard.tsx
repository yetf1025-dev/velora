/**
 * 新特性公告卡片:登录后右上角固定展示,须用户主动确认。
 *
 * 为什么不走 Toast:Toast 会自动消失且被 4 条上限截断,公告是需要"已读"语义的
 * 持久提示,草率消失就等于没看到(告已读号也就白置了)。
 */
import type { WhatsNewItem } from "../lib/whatsNew";
import "./whatsNewCard.css";

export function WhatsNewCard({
  items,
  onRead,
  onClose,
}: {
  items: WhatsNewItem[];
  /** 点【知道了】:标记已读 */
  onRead: () => void;
  /** 点 ✕:同样视为已读(与【知道了】等价,否则一关就反复弹) */
  onClose: () => void;
}): React.ReactNode {
  if (items.length === 0) return null;
  return (
    <div className="w-whatsnew" role="status" aria-live="polite">
      <div className="w-whatsnew-head">
        <span className="w-whatsnew-title">✨ Velora 更新了</span>
        <button type="button" className="w-whatsnew-x" title="关闭" onClick={onClose}>✕</button>
      </div>
      <ul className="w-whatsnew-list">
        {items.map((item) => (
          <li key={`${item.version}-${item.title}`}>
            <span className="w-whatsnew-dot">·</span>
            <span className="w-whatsnew-item">
              {item.title}
              {item.desc ? <span className="w-whatsnew-desc">{item.desc}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <div className="w-whatsnew-foot">
        <button type="button" className="w-whatsnew-btn" onClick={onRead}>知道了</button>
      </div>
    </div>
  );
}
