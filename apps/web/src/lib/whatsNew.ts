/**
 * 登录后功能导航的「内容面」:发版时只需编辑这个文件。
 *
 * - 新增特性:把 `WHATS_NEW_VERSION` +1,并在 `WHATS_NEW_ITEMS` 追加条目(`version` 写新版本号)
 * - 新增引导步骤:`TOUR_STEPS` 追加一项,并在目标元素上加对应的 `data-tour` 属性
 *
 * 组件只消费这些常量,不要为内容改动去改组件。
 */
/** 一个引导步骤:锚点(`data-tour` 值)+ 文案 */
export type GuideStep = { anchor: string; title: string; desc: string };

/** 公告版本号:每次上线新特性 +1,老用户下次登录即看到增量 */
export const WHATS_NEW_VERSION = 1;

export type WhatsNewItem = { version: number; title: string; desc?: string };

/** 公告条目(全量历史);展示时按已读版本做增量过滤 */
export const WHATS_NEW_ITEMS: WhatsNewItem[] = [
  { version: 1, title: "侧栏目录自动联动" },
  { version: 1, title: "段落协作锁防冲突" },
  { version: 1, title: "在线成员展示" },
];

/**
 * 首次分步引导的步骤。
 * 锚点均为 `/docs` 欢迎页常驻元素,靠 `data-tour` 属性定位。
 * 协作能力(评论/在线成员/协作锁)只在文档页渲染,故并入第③步文案。
 */
export const TOUR_STEPS: GuideStep[] = [
  {
    anchor: "sidebar",
    title: "目录与文档导航",
    desc: "左侧栏按文件夹组织云端文档,支持拖拽整理;「最近」记录本机打开过的文档。",
  },
  {
    anchor: "search",
    title: "全局搜索",
    desc: "按 ⌘K(Windows 为 Ctrl+K)随时聚焦搜索框,输入关键字即可过滤文档与目录。",
  },
  {
    anchor: "welcome",
    title: "打开即编辑",
    desc: "打开文档就能直接写,所见即所得,⌘S 立即保存。进文档后还能划词评论、看到在线成员,段落被他人编辑时会显示协作锁。",
  },
  {
    anchor: "help",
    title: "帮助中心",
    desc: "这里汇总了 MCP 接入、快捷键与常见问题,随时可以回来查。",
  },
];
