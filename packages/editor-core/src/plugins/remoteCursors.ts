/**
 * RemoteCursors —— 他人光标位置显示(协作感知):
 * - 接收协作者光标位置,在正文中以彩色竖线 + 姓名标签渲染
 * - 纯 Decoration(widget),不改文档内容,位置随编辑自动映射
 * - 8s 未更新视为离开,自动淡出(TTL 由插件自带定时器扫描)
 *
 * 位置是「文本偏移」而非 blockId:同一版本下双方一致;版本落后时位置略有偏差,
 * 属可接受近似(不为此引入 OT/CRDT)。
 */
import { Extension } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const remoteCursorsKey = new PluginKey<RemoteCursorState>("veloraRemoteCursors");

export type RemoteCursor = {
  /** 连接 id(同一用户多端各占一条) */
  connId: string;
  userId: number;
  displayName: string;
  color: string;
  /** 文档文本偏移 */
  pos: number;
};

type Entry = { c: RemoteCursor; at: number };

export type RemoteCursorState = {
  cursors: Map<string, Entry>;
};

/** 光标闲置多久后移除 */
export const REMOTE_CURSOR_TTL_MS = 8000;
const SWEEP_INTERVAL_MS = 4000;

type Meta =
  | { type: "set"; cursors: RemoteCursor[] }
  | { type: "remove"; connIds: string[] }
  | { type: "clear" }
  | { type: "sweep" };

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    remoteCursors: {
      setRemoteCursors: (cursors: RemoteCursor[]) => ReturnType;
      removeRemoteCursors: (connIds: string[]) => ReturnType;
      clearRemoteCursors: () => ReturnType;
    };
  }
}

function buildDecorations(state: EditorState): DecorationSet {
  const cur = remoteCursorsKey.getState(state);
  if (!cur || cur.cursors.size === 0) return DecorationSet.empty;
  const docSize = state.doc.content.size;
  const decos: Decoration[] = [];
  for (const { c } of cur.cursors.values()) {
    // 位置钳制进文档:对方文档版本更旧时偏移可能越界
    const pos = Math.max(0, Math.min(c.pos, docSize));
    const dom = document.createElement("span");
    dom.className = "vl-remote-caret";
    dom.style.setProperty("--vl-caret-color", c.color);
    const label = document.createElement("span");
    label.className = "vl-remote-caret-label";
    label.textContent = c.displayName;
    label.style.background = c.color;
    dom.appendChild(label);
    decos.push(
      Decoration.widget(pos, dom, {
        side: 1,
        key: `remote-${c.connId}-${pos}`,
        ignoreSelection: true,
      }),
    );
  }
  return DecorationSet.create(state.doc, decos);
}

export const RemoteCursors = Extension.create({
  name: "remoteCursors",

  addCommands() {
    return {
      setRemoteCursors:
        (cursors) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(remoteCursorsKey, { type: "set", cursors } as Meta);
          return true;
        },
      removeRemoteCursors:
        (connIds) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(remoteCursorsKey, { type: "remove", connIds } as Meta);
          return true;
        },
      clearRemoteCursors:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(remoteCursorsKey, { type: "clear" } as Meta);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<RemoteCursorState>({
        key: remoteCursorsKey,
        state: {
          init: () => ({ cursors: new Map() }),
          apply(tr, old) {
            const meta = tr.getMeta(remoteCursorsKey) as Meta | undefined;
            const now = Date.now();

            // 位置随编辑映射(仅映射他人光标,自己的不在此状态)
            const mapped = new Map<string, Entry>();
            for (const [id, e] of old.cursors) {
              mapped.set(id, { c: { ...e.c, pos: tr.mapping.map(e.c.pos) }, at: e.at });
            }

            if (meta?.type === "clear") return { cursors: new Map() };
            if (meta?.type === "remove") {
              for (const id of meta.connIds) mapped.delete(id);
              return { cursors: mapped };
            }
            if (meta?.type === "set") {
              // 全量替换:未出现的连接即离开
              const next = new Map<string, Entry>();
              for (const c of meta.cursors) next.set(c.connId, { c, at: now });
              return { cursors: next };
            }
            if (meta?.type === "sweep") {
              for (const [id, e] of mapped) {
                if (now - e.at > REMOTE_CURSOR_TTL_MS) mapped.delete(id);
              }
              return { cursors: mapped };
            }
            return { cursors: mapped };
          },
        },
        props: {
          decorations(state) {
            return buildDecorations(state);
          },
        },
        view: (editorView) => {
          // TTL 扫描:协作方直接关页面时收不到任何消息,靠闲置超时清掉
          const timer = setInterval(() => {
            const cur = remoteCursorsKey.getState(editorView.state);
            if (!cur || cur.cursors.size === 0) return;
            editorView.dispatch(editorView.state.tr.setMeta(remoteCursorsKey, { type: "sweep" } as Meta));
          }, SWEEP_INTERVAL_MS);
          return {
            destroy: () => clearInterval(timer),
          };
        },
      }),
    ];
  },
});
