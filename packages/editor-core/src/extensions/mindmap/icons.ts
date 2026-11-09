/**
 * XMind 标记(markerId)→ 内联 SVG 图标,作为 simple-mind-map 的 iconList 分组 "xmind"。
 * 节点 icon 值为 `xmind_<markerId>`,与导出 markers 一一对应;未知标记生成通用徽标兜底。
 */

const COLORS: Record<string, string> = {
  red: "#E5484D",
  orange: "#F76B15",
  yellow: "#FFC53D",
  green: "#30A46C",
  blue: "#3E63DD",
  "dark-blue": "#1E3A8A",
  purple: "#8E4EC6",
  gray: "#8B8D98",
  "dark-gray": "#60646C",
  black: "#202020",
};
const PRIORITY_COLORS = ["#E5484D", "#F76B15", "#FFC53D", "#30A46C", "#3E63DD", "#8E4EC6", "#60646C", "#8B8D98", "#B4B4B4"];

const wrap = (body: string): string =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

function colorOf(id: string): string {
  const suffix = id.slice(id.indexOf("-") + 1);
  return COLORS[suffix] ?? COLORS.blue;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
}

function badge(text: string, fill: string): string {
  return wrap(
    `<circle cx="12" cy="12" r="11" fill="${fill}"/><text x="12" y="16.5" font-size="${text.length > 1 ? 10 : 13}" font-family="Arial,sans-serif" font-weight="700" fill="#fff" text-anchor="middle">${escapeXml(text)}</text>`,
  );
}

const TASK_STEPS = ["start", "oct", "quarter", "3oct", "half", "5oct", "3quar", "7oct", "done"];

function taskIcon(step: string): string {
  const i = TASK_STEPS.indexOf(step);
  const frac = i < 0 ? 0 : i / 8;
  const ring = `<circle cx="12" cy="12" r="10" fill="#fff" stroke="#30A46C" stroke-width="2"/>`;
  if (frac >= 1) return wrap(`<circle cx="12" cy="12" r="11" fill="#30A46C"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`);
  if (frac <= 0) return wrap(ring);
  const a = frac * 2 * Math.PI;
  const x = 12 + 8 * Math.sin(a);
  const y = 12 - 8 * Math.cos(a);
  const large = frac > 0.5 ? 1 : 0;
  return wrap(`${ring}<path d="M12 12V4A8 8 0 ${large} 1 ${x.toFixed(2)} ${y.toFixed(2)}Z" fill="#30A46C"/>`);
}

const SMILEY_MOUTH: Record<string, string> = {
  smile: `<path d="M8 14c1 2 7 2 8 0" fill="none" stroke="#202020" stroke-width="1.6" stroke-linecap="round"/>`,
  laugh: `<path d="M7.5 13h9c-.5 3.5-8.5 3.5-9 0z" fill="#202020"/>`,
  angry: `<path d="M8 16.5c1.5-2 6.5-2 8 0" fill="none" stroke="#202020" stroke-width="1.6" stroke-linecap="round"/><path d="M7 8l3 1.5M17 8l-3 1.5" stroke="#202020" stroke-width="1.4"/>`,
  cry: `<path d="M8 16.5c1.5-2 6.5-2 8 0" fill="none" stroke="#202020" stroke-width="1.6" stroke-linecap="round"/><path d="M8 11.5v3" stroke="#3E63DD" stroke-width="1.6"/>`,
  surprise: `<circle cx="12" cy="15.5" r="2" fill="#202020"/>`,
  boring: `<path d="M8.5 15.5h7" stroke="#202020" stroke-width="1.6" stroke-linecap="round"/>`,
};

function smileyIcon(kind: string): string {
  return wrap(
    `<circle cx="12" cy="12" r="11" fill="#FFC53D"/><circle cx="8.5" cy="10" r="1.3" fill="#202020"/><circle cx="15.5" cy="10" r="1.3" fill="#202020"/>${SMILEY_MOUTH[kind] ?? SMILEY_MOUTH.smile}`,
  );
}

const ARROW_ROT: Record<string, number> = {
  up: 0, "up-right": 45, right: 90, "down-right": 135, down: 180, "down-left": 225, left: 270, "up-left": 315,
};

const SYMBOLS: Record<string, string> = {
  plus: badge("+", "#30A46C"),
  minus: badge("−", "#E5484D"),
  question: badge("?", "#3E63DD"),
  exclam: badge("!", "#F76B15"),
  info: badge("i", "#3E63DD"),
  wrong: badge("✕", "#E5484D"),
  right: badge("✓", "#30A46C"),
};

/** 由 markerId 生成 SVG(覆盖 XMind 常见标记族,未知走首字母徽标) */
export function xmindMarkerSvg(id: string): string {
  const fam = id.split("-")[0];
  const rest = id.slice(fam.length + 1);
  switch (fam) {
    case "priority": {
      const n = Number(rest);
      return badge(String(Number.isFinite(n) ? n : "?"), PRIORITY_COLORS[(n - 1) % 9] ?? "#3E63DD");
    }
    case "task":
      return taskIcon(rest);
    case "flag":
      return wrap(`<path d="M5 2v20" stroke="#60646C" stroke-width="2" stroke-linecap="round"/><path d="M6 3h12l-3 4.5L18 12H6z" fill="${colorOf(id)}"/>`);
    case "star":
      return wrap(`<path d="M12 1.8l3.1 6.4 7 1-5.1 4.9 1.2 7L12 17.8l-6.2 3.3 1.2-7L1.9 9.2l7-1z" fill="${colorOf(id)}"/>`);
    case "people":
      return wrap(`<circle cx="12" cy="7.5" r="4.5" fill="${colorOf(id)}"/><path d="M3.5 22c0-5 3.8-8 8.5-8s8.5 3 8.5 8z" fill="${colorOf(id)}"/>`);
    case "tag":
      return wrap(`<path d="M2 3.5V11l10.5 10.5 8.5-8.5L10.5 2.5H3a1 1 0 0 0-1 1z" fill="${colorOf(id)}"/><circle cx="7" cy="7.5" r="1.8" fill="#fff"/>`);
    case "smiley":
      return smileyIcon(rest);
    case "arrow": {
      const r = ARROW_ROT[rest] ?? 0;
      return wrap(`<circle cx="12" cy="12" r="11" fill="#3E63DD"/><path d="M12 5.5l5 5.5h-3.2v7.5h-3.6V11H7z" fill="#fff" transform="rotate(${r} 12 12)"/>`);
    }
    case "symbol":
      return SYMBOLS[rest] ?? badge(rest.slice(0, 1).toUpperCase() || "?", "#8B8D98");
    case "month":
    case "week":
      return wrap(`<rect x="2" y="3" width="20" height="19" rx="3" fill="#fff" stroke="#E5484D" stroke-width="1.6"/><rect x="2" y="3" width="20" height="5.5" rx="2" fill="#E5484D"/><text x="12" y="18.5" font-size="8" font-family="Arial,sans-serif" font-weight="700" fill="#202020" text-anchor="middle">${escapeXml(rest.slice(0, 3).toUpperCase())}</text>`);
    default:
      return badge((rest || fam).slice(0, 1).toUpperCase() || "?", "#8B8D98");
  }
}

/** 选择面板里提供的常用标记 */
export const XMIND_MARKER_PICKER: { group: string; ids: string[] }[] = [
  { group: "优先级", ids: [1, 2, 3, 4, 5, 6].map((n) => `priority-${n}`) },
  { group: "进度", ids: ["task-start", "task-quarter", "task-half", "task-3quar", "task-done"] },
  { group: "旗帜", ids: ["red", "orange", "yellow", "green", "blue", "purple"].map((c) => `flag-${c}`) },
  { group: "星星", ids: ["red", "orange", "yellow", "green", "blue", "purple"].map((c) => `star-${c}`) },
  { group: "表情", ids: ["smile", "laugh", "surprise", "boring", "cry", "angry"].map((c) => `smiley-${c}`) },
  { group: "符号", ids: ["right", "wrong", "question", "exclam", "info", "plus", "minus"].map((c) => `symbol-${c}`) },
  { group: "标签", ids: ["red", "orange", "yellow", "green", "blue", "purple"].map((c) => `tag-${c}`) },
];

/** simple-mind-map iconList:选择面板标记 + 文档中出现的全部 xmind 标记 */
export function xmindIconList(docIcons: Iterable<string>): { name: string; type: string; list: { name: string; icon: string }[] }[] {
  const ids = new Set(XMIND_MARKER_PICKER.flatMap((g) => g.ids));
  for (const i of docIcons) if (i.startsWith("xmind_")) ids.add(i.slice("xmind_".length));
  return [{ name: "XMind", type: "xmind", list: [...ids].map((id) => ({ name: id, icon: xmindMarkerSvg(id) })) }];
}
