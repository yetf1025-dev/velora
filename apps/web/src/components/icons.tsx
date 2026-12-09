/**
 * macOS 风格内联 SVG 图标(侧栏目录树 / 文档行 / 星标)。
 * 全部 16×16 viewBox,currentColor 不适用(多色渐变),颜色内定。
 */

/** mac 蓝色文件夹:后板 + 前板;open 态前板下移露内页 */
export function FolderIcon({ open = false, size = 16 }: { open?: boolean; size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      {/* 后板(含标签凸起) */}
      <path
        d="M1.5 3.5c0-.83.67-1.5 1.5-1.5h3.1c.4 0 .78.16 1.06.44l.9.9c.28.28.66.44 1.06.44H13c.83 0 1.5.67 1.5 1.5v7.72c0 .83-.67 1.5-1.5 1.5H3c-.83 0-1.5-.67-1.5-1.5V3.5Z"
        fill="url(#vl-fd-back)"
      />
      {/* 前板:open 时下移并露出内页感 */}
      <path
        d={open
          ? "M1.9 6.2c.1-.6.62-1.05 1.23-1.05h9.74c.79 0 1.38.72 1.22 1.49l-.94 4.5c-.14.66-.72 1.13-1.39 1.13H3.3c-.86 0-1.53-.74-1.44-1.59l.04-4.48Z"
          : "M1.5 6h13v6.5c0 .83-.67 1.5-1.5 1.5H3c-.83 0-1.5-.67-1.5-1.5V6Z"}
        fill="url(#vl-fd-front)"
      />
      {open ? (
        <path d="M3.2 5.9h9.9c.3 0 .5.28.42.57l-.2.63H2.9l.16-.8c.03-.24.1-.4.14-.4Z" fill="#bcd7ff" opacity="0.9" />
      ) : null}
      <defs>
        <linearGradient id="vl-fd-back" x1="0" y1="0" x2="0" y2="16" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6fb2f7" />
          <stop stopColor="#4a90e8" offset="1" />
        </linearGradient>
        <linearGradient id="vl-fd-front" x1="0" y1="6" x2="0" y2="14" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8ec4fb" />
          <stop stopColor="#5ea3ef" offset="1" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** mac 文档:白纸 + 左上折角 + 三条文本线(选中态由外层颜色衬托) */
export function FileIcon({ size = 16 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path
        d="M3.5 1.75h5.34c.26 0 .5.1.68.29l2.44 2.44c.18.18.29.43.29.68v9.09c0 .53-.43.96-.96.96H3.5c-.53 0-.96-.43-.96-.96V2.71c0-.53.43-.96.96-.96Z"
        fill="#fdfdfe"
        stroke="#c7d2e3"
        strokeWidth="0.9"
      />
      <path d="M9 1.9v2.4c0 .39.31.7.7.7h2.4L9 1.9Z" fill="#dde7f3" stroke="#c7d2e3" strokeWidth="0.7" strokeLinejoin="round" />
      <rect x="4.6" y="7.1" width="6.8" height="1.05" rx="0.5" fill="#9db4d4" />
      <rect x="4.6" y="9.3" width="6.8" height="1.05" rx="0.5" fill="#b9cae2" />
      <rect x="4.6" y="11.5" width="4.4" height="1.05" rx="0.5" fill="#cdd9ea" />
    </svg>
  );
}

/** 思维导图文档:中心节点 + 三分支 */
export function MindmapIcon({ size = 16 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M6.2 8C8 8 8.4 3.6 10.4 3.6M6.2 8h4.2M6.2 8c1.8 0 2.2 4.4 4.2 4.4" stroke="#8fb3e0" strokeWidth="1.1" strokeLinecap="round" />
      <rect x="1.6" y="6.2" width="5" height="3.6" rx="1.2" fill="#e7f0fb" stroke="#5b8fd3" strokeWidth="0.9" />
      <rect x="10.4" y="2.5" width="4" height="2.2" rx="1" fill="#fdfdfe" stroke="#9db4d4" strokeWidth="0.8" />
      <rect x="10.4" y="6.9" width="4" height="2.2" rx="1" fill="#fdfdfe" stroke="#9db4d4" strokeWidth="0.8" />
      <rect x="10.4" y="11.3" width="4" height="2.2" rx="1" fill="#fdfdfe" stroke="#9db4d4" strokeWidth="0.8" />
    </svg>
  );
}

/** 星标:mac 黄星(filled)/ 描边灰星 */
export function StarIcon({ filled = false, size = 15 }: { filled?: boolean; size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={{ flex: "none" }}>
      <path
        d="M8 1.6l1.9 3.85 4.25.62-3.07 3 .72 4.23L8 11.3l-3.8 2 .72-4.23-3.07-3 4.25-.62L8 1.6Z"
        fill={filled ? "#f7b500" : "none"}
        stroke={filled ? "#e09e00" : "#98a5b8"}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 展开箭头(mac 小三角,展开旋转 90°) */
export function ChevronIcon({ expanded = false, size = 10 }: { expanded?: boolean; size?: number }): React.ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 10 10"
      aria-hidden="true"
      style={{
        flex: "none",
        transform: expanded ? "rotate(90deg)" : "none",
        transition: "transform 120ms ease",
      }}
    >
      <path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 侧栏导航:我的文档(层叠文档堆) */
export function StackIcon({ size = 15 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <rect x="2" y="4.2" width="9" height="9" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5 4V3.4C5 2.63 5.63 2 6.4 2h6.2c.77 0 1.4.63 1.4 1.4v6.2c0 .77-.63 1.4-1.4 1.4H12" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** 侧栏导航:最近(时钟) */
export function ClockIcon({ size = 15 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <circle cx="8" cy="8" r="6.1" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 4.8V8l2.3 1.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 侧栏导航:与我共享(双人) */
export function PeopleIcon({ size = 15 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <circle cx="5.6" cy="5.4" r="2.4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.8 13.2c.5-2.3 2-3.5 3.8-3.5s3.3 1.2 3.8 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M10.2 3.4a2.4 2.4 0 1 1 .9 4.6M11.6 9.9c1.4.4 2.4 1.5 2.8 3.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** 文档操作条:目录(缩进列表) */
export function TocIcon({ size = 14 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M2.5 3.5h11M2.5 8h4M2.5 12.5h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M9 8h4.5M9 12.5h4.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

/** 文档操作条:评论(气泡) */
export function CommentIcon({ size = 14 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M2.5 4.6c0-1.16.94-2.1 2.1-2.1h6.8c1.16 0 2.1.94 2.1 2.1v4.2c0 1.16-.94 2.1-2.1 2.1H7l-3 2.4v-2.5c-.86-.3-1.5-1.1-1.5-2V4.6Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** 文档操作条:历史版本(逆时针箭头) */
export function HistoryIcon({ size = 14 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M3.1 5.6A5.4 5.4 0 1 1 2.6 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M3 2.8v3h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 5.2V8l2 1.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 文档操作条:导出 / 下载(向下箭头 + 底线) */
export function DownloadIcon({ size = 14 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M8 2.5v7.2M5.2 7.2 8 10l2.8-2.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 12.9h10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** 文档操作条:分享(向外箭头) */
export function ShareIcon({ size = 14 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M6.4 3.2h6.4v6.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.8 3.2 7 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M11.2 10.4v2.2c0 .55-.45 1-1 1H3.4c-.55 0-1-.45-1-1V5.8c0-.55.45-1 1-1h2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** 文档操作条:链接(链条) */
export function LinkIcon({ size = 14 }: { size?: number }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M6.7 9.3a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 1 0-3.7-3.7L7.7 4.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M9.3 6.7a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 1 0 3.7 3.7l1.2-1.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** 正文宽度三档:窄 / 中 / 宽。固定宽度的外框,里面的实心条从窄到满 ——
 *  小尺寸下一眼能分出宽窄(原来画的是"箭头夹线段",三档只差 1.5px,看不出来) */
export function WidthIcon({ level, size = 14, className }: { level: "comfort" | "standard" | "full"; size?: number; className?: string }): React.ReactNode {
  // 实心条的宽度随档位变:舒适最窄、全宽占满
  const barW = level === "comfort" ? 4 : level === "standard" ? 7 : 11.5;
  const x = 8 - barW / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className} style={{ flex: "none" }}>
      <rect x="1.75" y="3.25" width="12.5" height="9.5" rx="2" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
      <rect x={x} y="5.5" width={barW} height="5" rx="1" fill="currentColor" />
    </svg>
  );
}
