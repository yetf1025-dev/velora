/**
 * CollabLock —— 段落锁编辑集成(Task 24):
 * - 他人锁定块:阻止编辑(filterTransaction 只丢弃「落在这个块内」的变更)+ 虚线框(色=持有者)+ 右下角署名(CSS ::after)
 * - 自己持有/无主块:正常编辑;取锁由桥接层在选区进入块时发起(onLockRequest 注入)
 * - lockState(服务端全量锁表)经 command 更新;lockOk/lockBusy 经 command 维护自己持有集
 * - 整篇替换(远端同步 / blockId 补齐)带 LOCK_BYPASS_META 放行,不参与锁判定
 */
import { Extension } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const collabLockKey = new PluginKey<CollabLockState>("veloraCollabLock");

/**
 * 整篇替换事务的旁路标记。
 *
 * 远端同步(applyRemoteDocument)与 blockId 补齐都是「整篇 replaceWith」,
 * 它们不表示「用户正在某块里打字」,却被锁判定视为碰到所有块 —— 一旦有人持锁,
 * 对方就收不到远端更新、新块也补不上 id。打上这个标记的事务直接放行。
 */
export const LOCK_BYPASS_META = "veloraLockBypass";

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
          if (tr.getMeta(LOCK_BYPASS_META)) return true;

          // 锁块范围:一次遍历文档按 blockId 取范围(旧 doc 坐标),
          // 不在「每 step × 每锁」里重复全文档扫描
          const ranges: { from: number; to: number }[] = [];
          state.doc.forEach((node, offset) => {
            const blockId = node.attrs.blockId as string | null;
            if (!blockId) return;
            const holder = st.locks.get(blockId);
            if (holder && holder.userId !== config.meUserId) {
              ranges.push({ from: offset, to: offset + node.nodeSize });
            }
          });
          if (ranges.length === 0) return true;

          // 变更范围与锁块范围是否相交(两边都用旧 doc 坐标)。
          //
          // 坑:StepMap.forEach 的回调签名是 (oldStart, oldEnd, newStart, newEnd)。
          // 之前错当成 (newStart, newSize, oldStart, oldSize) 取值,把「新起点 + 新终点」
          // 当成旧范围:插入位置 p 的平替判定成了 2p > 锁块起点,于是锁块位置一半
          // 之后的所有块都被当锁块 —— 现象就是「别人只编辑文末的表格,我却从后半篇
          // 到文末完全不能编辑」。
          for (const step of tr.steps) {
            let blocked = false;
            step.getMap().forEach((oldStart, oldEnd) => {
              if (blocked) return;
              for (const r of ranges) {
                if (oldStart < r.to && oldEnd > r.from) blocked = true;
              }
            });
            if (blocked) return false;
          }
          return true;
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
                    style: `--vl-lock-color: ${safeLockColor(holder.color)}`,
                  }),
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

/** 颜色来自服务端,写进 style 前只放行十六进制色值(防注入) */
function safeLockColor(c: string): string {
  return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : "#f76b15";
}
