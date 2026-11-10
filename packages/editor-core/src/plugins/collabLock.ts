/**
 * CollabLock —— 段落锁编辑集成(Task 24):
 * - 他人锁定块:阻止编辑(filterTransaction 丢弃变更)+ 底色装饰 + 署名 widget
 * - 自己持有/无主块:正常编辑;取锁由桥接层在选区进入块时发起(onLockRequest 注入)
 * - lockState(服务端全量锁表)经 command 更新;lockOk/lockBusy 经 command 维护自己持有集
 */
import { Extension } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const collabLockKey = new PluginKey<CollabLockState>("veloraCollabLock");

export type LockHolder = { userId: number; displayName: string; color: string };
export type CollabLockState = {
  /** 服务端视角的他人锁(blockId → holder) */
  locks: Map<string, LockHolder>;
  /** 自己通过 lockOk 拿到的块 */
  myHolds: Set<string>;
};

type CollabLockConfig = {
  /** 需要取锁时回调(桥接层实现为 ws.lock) */
  onLockRequest?: (blockId: string) => void;
  /** 主动释放锁(长时编辑的块,如思维导图,退出编辑时调用) */
  onUnlockRequest?: (blockId: string) => void;
  /** 自己的 userId */
  meUserId?: number;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    collabLock: {
      setCollabLockState: (
        locks: { blockId: string; userId: number; displayName: string; color: string }[],
      ) => ReturnType;
      markMyHold: (blockId: string) => ReturnType;
      clearMyHold: (blockId: string) => ReturnType;
    };
  }
}

export const CollabLock = Extension.create<CollabLockConfig>({
  name: "collabLock",

  addOptions() {
    return { onLockRequest: undefined, onUnlockRequest: undefined, meUserId: undefined };
  },

  addCommands() {
    const meUserId = this.options.meUserId;
    return {
      setCollabLockState:
        (locks: { blockId: string; userId: number; displayName: string; color: string }[]) =>
        ({ tr, state, dispatch }) => {
          if (dispatch) {
            const map = new Map<string, LockHolder>();
            const me = meUserId;
            for (const l of locks) {
              if (me != null && l.userId === me) continue; // 自己的锁不在他人列表
              map.set(l.blockId, { userId: l.userId, displayName: l.displayName, color: l.color });
            }
            const prev = collabLockKey.getState(state) ?? { locks: new Map(), myHolds: new Set<string>() };
            tr.setMeta(collabLockKey, { locks: map, myHolds: prev.myHolds });
            dispatch(tr);
          }
          return true;
        },
      markMyHold:
        (blockId: string) =>
        ({ tr, state, dispatch }) => {
          if (dispatch) {
            const prev = collabLockKey.getState(state) ?? { locks: new Map(), myHolds: new Set<string>() };
            const myHolds = new Set(prev.myHolds);
            myHolds.add(blockId);
            tr.setMeta(collabLockKey, { locks: prev.locks, myHolds });
            dispatch(tr);
          }
          return true;
        },
      clearMyHold:
        (blockId: string) =>
        ({ tr, state, dispatch }) => {
          if (dispatch) {
            const prev = collabLockKey.getState(state) ?? { locks: new Map(), myHolds: new Set<string>() };
            const myHolds = new Set(prev.myHolds);
            myHolds.delete(blockId);
            tr.setMeta(collabLockKey, { locks: prev.locks, myHolds });
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const config = this.options;
    return [
      new Plugin<CollabLockState>({
        key: collabLockKey,
        state: {
          init: () => ({ locks: new Map<string, LockHolder>(), myHolds: new Set<string>() }),
          apply: (tr, prev) => tr.getMeta(collabLockKey) ?? prev,
        },
        /** 他人锁定块内的文档变更被丢弃(整笔事务) */
        filterTransaction: (tr: Transaction, state: EditorState) => {
          if (!tr.docChanged) return true;
          const st = collabLockKey.getState(state);
          if (!st || st.locks.size === 0) return true;
          // 变更触碰「他人锁块」(旧 doc 范围)则整笔拒绝
          let allow = true;
          tr.steps.forEach((step) => {
            step.getMap().forEach((_newStart, _newSize, oldStart, oldSize) => {
              st.locks.forEach((holder, blockId) => {
                if (holder.userId === config.meUserId) return;
                const pos = findBlockRange(state, blockId);
                if (pos && oldStart < pos.to && oldStart + oldSize > pos.from) allow = false;
              });
            });
          });
          return allow;
        },
        props: {
          decorations(state: EditorState): DecorationSet {
            const st = collabLockKey.getState(state);
            if (!st || st.locks.size === 0) return DecorationSet.empty;
            const decos: Decoration[] = [];
            state.doc.forEach((node, offset) => {
              const blockId = node.attrs.blockId as string | null;
              if (!blockId) return;
              const holder = st.locks.get(blockId);
              if (holder) {
                decos.push(
                  Decoration.node(offset, offset + node.nodeSize, {
                    class: "vl-locked-by-other",
                    "data-locked-by": holder.displayName,
                  }),
                );
                decos.push(
                  Decoration.widget(offset, () => {
                    const span = document.createElement("span");
                    span.className = "vl-lock-badge";
                    span.style.background = holder.color;
                    span.textContent = `${holder.displayName} 编辑中`;
                    return span;
                  }, { side: -1 }),
                );
              }
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/** 按服务端块标识找旧 doc 中块的范围(锁表不存位置,用 blockId 匹配) */
function findBlockRange(state: EditorState, _blockId: string): { from: number; to: number } | null {
  // MVP:锁表以 blockId 键控,但他人锁通常伴随实时 lockState;为避免遍历成本,
  // 简化为「文档存在任何他人锁时,匹配块 id」。
  let found: { from: number; to: number } | null = null;
  state.doc.forEach((node, offset) => {
    if (!found && (node.attrs.blockId as string | null) === _blockId) {
      found = { from: offset, to: offset + node.nodeSize };
    }
  });
  return found;
}
