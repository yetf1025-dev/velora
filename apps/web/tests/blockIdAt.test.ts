/**
 * 段落锁取锁逻辑:`blockIdAt` 把文档位置映射到顶层块 id。
 *
 * 这个函数是「他人看到虚线框」的起点——Web 端此前从未调用过取锁,
 * 导致服务端锁表永远为空、协作锁视觉完全不出现(光标却正常,因为走另一条通道)。
 * 这里覆盖它的边界语义,防止再退化。
 */
import { describe, expect, it } from "vitest";
import { blockIdAt } from "../src/pages/DocPage";

/** 极简 doc 替身:只提供 forEach(node, offset) */
function fakeDoc(blocks: { blockId: string | null; size: number }[]) {
  // 位置语义与 ProseMirror 一致:块 i 占 (start, start+nodeSize]
  const nodes: { attrs: Record<string, unknown>; nodeSize: number; offset: number }[] = [];
  let offset = 0;
  for (const b of blocks) {
    nodes.push({ attrs: { blockId: b.blockId }, nodeSize: b.size, offset });
    offset += b.size;
  }
  return {
    forEach(f: (n: { attrs: Record<string, unknown>; nodeSize: number }, o: number) => void): void {
      for (const n of nodes) f({ attrs: n.attrs, nodeSize: n.nodeSize }, n.offset);
    },
  };
}

describe("blockIdAt(取锁用的位置 → 块 id)", () => {
  // 三块:0-10 / 10-20 / 20-30
  const doc = () => fakeDoc([
    { blockId: "b1", size: 10 },
    { blockId: "b2", size: 10 },
    { blockId: "b3", size: 10 },
  ]);

  it("位置落在块内 → 返回该块 id", () => {
    expect(blockIdAt(doc(), 1)).toBe("b1");
    expect(blockIdAt(doc(), 15)).toBe("b2");
    expect(blockIdAt(doc(), 30)).toBe("b3");
  });

  it("块起点位置归属上一块(边界语义与 ProseMirror 一致)", () => {
    // 位置 10 是 b1 的结束、b2 的起点;按 pos <= offset+nodeSize 归 b1
    expect(blockIdAt(doc(), 10)).toBe("b1");
    expect(blockIdAt(doc(), 20)).toBe("b2");
  });

  it("超出文档末尾 → null", () => {
    expect(blockIdAt(doc(), 31)).toBe(null);
    expect(blockIdAt(doc(), 999)).toBe(null);
  });

  it("块没有 blockId → null(不能拿空 id 去请求锁)", () => {
    const d = fakeDoc([{ blockId: null, size: 10 }]);
    expect(blockIdAt(d, 5)).toBe(null);
  });

  it("空文档 → null", () => {
    expect(blockIdAt(fakeDoc([]), 1)).toBe(null);
  });

  it("取第一个命中的块(多块范围重叠时不串块)", () => {
    const d = doc();
    expect(blockIdAt(d, 5)).toBe("b1");
    expect(blockIdAt(d, 25)).toBe("b3");
  });
});
