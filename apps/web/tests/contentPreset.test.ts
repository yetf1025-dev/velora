/**
 * 第二批(阅读布局)里几段纯逻辑的守卫:
 *   · 正文宽度档位:读取、旧像素值迁移、应用
 *   · 两侧面板"并排 / 抽屉"的阈值
 * 实测数据见 /tmp 下各 verify-*.mjs 的输出;这里守的是不依赖浏览器的部分。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { CONTENT_PRESETS, DEFAULT_PRESET, applyContentPreset, isContentPreset, presetFromLegacyWidth, readContentPreset } from "../src/lib/contentPreset";
import { isSideBySideMain, SIDE_BY_SIDE_MIN_MAIN_W } from "../src/pages/DocPage";

/** 内存版 localStorage(happy-dom 的 localStorage 是全真的,但这里想要一个干净的、可控的) */
function memStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  } as Storage;
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.preset;
});

describe("正文宽度档位:三档,默认标准", () => {
  it("恰好三档:舒适 / 标准 / 全宽;默认标准", () => {
    expect(CONTENT_PRESETS.map((p) => p.id)).toEqual(["comfort", "standard", "full"]);
    expect(DEFAULT_PRESET).toBe("standard");
    expect(CONTENT_PRESETS.map((p) => p.label)).toEqual(["舒适", "标准", "全宽"]);
  });

  it("isContentPreset 只认这三个", () => {
    expect(isContentPreset("comfort")).toBe(true);
    expect(isContentPreset("full")).toBe(true);
    expect(isContentPreset("narrow")).toBe(false);
    expect(isContentPreset("880")).toBe(false);
    expect(isContentPreset(undefined)).toBe(false);
  });
});

describe("正文宽度档位:旧像素值迁移", () => {
  // 以前存的是像素值(720 / 880 / 1100 / 1400)
  it("≤880 → 舒适;1100 → 标准;≥1400 → 全宽", () => {
    expect(presetFromLegacyWidth(720)).toBe("comfort");
    expect(presetFromLegacyWidth(880)).toBe("comfort");
    expect(presetFromLegacyWidth(1100)).toBe("standard");
    expect(presetFromLegacyWidth(1400)).toBe("full");
    expect(presetFromLegacyWidth(2000)).toBe("full");
  });

  it("中间值(881~1399)→ 标准", () => {
    expect(presetFromLegacyWidth(881)).toBe("standard");
    expect(presetFromLegacyWidth(1000)).toBe("standard");
    expect(presetFromLegacyWidth(1399)).toBe("standard");
  });

  it("无效值(0 / 负数 / NaN)→ 标准(默认)", () => {
    expect(presetFromLegacyWidth(0)).toBe("standard");
    expect(presetFromLegacyWidth(-5)).toBe("standard");
    expect(presetFromLegacyWidth(Number.NaN)).toBe("standard");
  });
});

describe("正文宽度档位:读取", () => {
  it("什么都没存 → 标准", () => {
    expect(readContentPreset(memStorage())).toBe("standard");
  });

  it("存了档位名 → 用它", () => {
    expect(readContentPreset(memStorage({ "velora-content-preset": "full" }))).toBe("full");
    expect(readContentPreset(memStorage({ "velora-content-preset": "comfort" }))).toBe("comfort");
  });

  it("只存了旧像素值 → 迁移", () => {
    expect(readContentPreset(memStorage({ "velora-content-w": "720" }))).toBe("comfort");
    expect(readContentPreset(memStorage({ "velora-content-w": "1100" }))).toBe("standard");
    expect(readContentPreset(memStorage({ "velora-content-w": "1400" }))).toBe("full");
  });

  it("新旧都有 → 新的优先(旧的是迁移前的残留)", () => {
    expect(readContentPreset(memStorage({ "velora-content-preset": "comfort", "velora-content-w": "1400" }))).toBe("comfort");
  });

  it("存了不认识的值 → 标准", () => {
    expect(readContentPreset(memStorage({ "velora-content-preset": "ultra" }))).toBe("standard");
    expect(readContentPreset(memStorage({ "velora-content-w": "abc" }))).toBe("standard");
  });

  it("storage 不可用(隐私模式 / 被禁用)→ 标准,不抛错", () => {
    const broken = { getItem: () => { throw new Error("denied"); } } as unknown as Storage;
    expect(readContentPreset(broken)).toBe("standard");
    expect(readContentPreset(null)).toBe("standard");
  });
});

describe("正文宽度档位:应用", () => {
  it("写到 <html data-preset>,并持久化", () => {
    const st = memStorage();
    applyContentPreset("full", st);
    expect(document.documentElement.dataset.preset).toBe("full");
    expect(st.getItem("velora-content-preset")).toBe("full");
  });

  it("清掉 <html> 上内联的 --content-w —— 旧版把像素值写在那里,内联优先级高于样式表,会盖住按档位算出来的宽度", () => {
    const root = document.documentElement;
    root.style.setProperty("--content-w", "1100px");
    applyContentPreset("standard", memStorage());
    expect(root.style.getPropertyValue("--content-w")).toBe("");
  });

  it("清掉旧的像素记录,免得两份记录打架", () => {
    const st = memStorage({ "velora-content-w": "1100" });
    applyContentPreset("comfort", st);
    expect(st.getItem("velora-content-w")).toBeNull();
    expect(st.getItem("velora-content-preset")).toBe("comfort");
  });

  it("storage 写不进去时不抛错(档位至少已经写到 <html> 上,这次有效)", () => {
    const broken = { setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("denied"); } } as unknown as Storage;
    expect(() => applyContentPreset("full", broken)).not.toThrow();
    expect(document.documentElement.dataset.preset).toBe("full");
  });
});

describe("两侧面板:并排 / 抽屉的阈值", () => {
  it("阈值是主区宽 1600", () => {
    expect(SIDE_BY_SIDE_MIN_MAIN_W).toBe(1600);
  });

  it("按【主区宽】判断,不是视口宽:各视口的实际情况", () => {
    // 1280 / 1440 视口:主区 1042 / 1202 → 抽屉
    expect(isSideBySideMain(1042)).toBe(false);
    expect(isSideBySideMain(1202)).toBe(false);
    // 1920 视口:主区 1682 → 并排(设计文档写的阈值 1800 会把它归成抽屉,和确认结果矛盾)
    expect(isSideBySideMain(1682)).toBe(true);
    // 2K:主区 2322 → 并排
    expect(isSideBySideMain(2322)).toBe(true);
  });

  it("边界:1599 抽屉,1600 并排", () => {
    expect(isSideBySideMain(1599)).toBe(false);
    expect(isSideBySideMain(1600)).toBe(true);
  });
});
