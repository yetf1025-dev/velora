/**
 * 段落锁的「跟随光标」转移逻辑。
 *
 * 语义:锁 = 某人此刻的编辑焦点所在块。光标进一块 → 取该块锁;
 * 光标离开 → 立刻释放旧块锁。因此任意时刻一个人最多只持有一把锁,
 * 别人看到的虚线框也只会在一个块上。
 *
 * 之前的实现只取不放:取过的锁一直挂在服务器(心跳还会给该连接的全部锁
 * 续期),导致对方走过的每一块都持续显示「某某编辑中」。
 *
 * 抽成纯函数是为了能测:这是协作锁正确性的核心,而真实双端流程在自动化
 * 里跑不了(WS 握手在服务端做 cookie 鉴权)。
 */
export type LockAction = {
  /** 需要立即释放的块(通常是上一个焦点块) */
  unlock: string | null;
  /** 需要请求的块(新焦点块;null = 移到无块区域,只释放不请求) */
  lock: string | null;
  /** 转移后持有的块,调用方存回 ref */
  held: string | null;
};

/**
 * 计算一次焦点变化带来的锁操作。
 * - prev === next:无操作(同一块内打字/移动光标不该重复请求)
 * - prev 有值、next 不同:先释放 prev,再请求 next
 * - next 为 null:只释放
 */
export function planLockChange(prev: string | null, next: string | null): LockAction {
  if (prev === next) return { unlock: null, lock: null, held: prev };
  return { unlock: prev, lock: next, held: next };
}
