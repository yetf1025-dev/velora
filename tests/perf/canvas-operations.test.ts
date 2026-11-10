import { describe, it, expect } from "vitest";
import { shapeIntersection } from "../../packages/editor-core/src/extensions/svg/shapeIntersection";

/**
 * 画布操作性能基线测试
 *
 * 性能卡点：
 * - 100+ 图形渲染 < 200ms
 * - 边界相交计算 < 5ms (每次拖拽)
 * - 连线锚定计算 < 10ms
 * - 画布缩放/平移 < 16ms (60fps)
 */
describe("画布操作性能", () => {
  const PERF_BASELINE = {
    render100Shapes: 200,      // ms
    intersection: 5,           // ms
    anchoring: 10,             // ms
    transform: 16,             // ms (60fps)
  };

  it(`应在 ${PERF_BASELINE.intersection}ms 内完成边界相交计算`, () => {
    // 模拟拖拽场景：100 次相交计算
    const rect = { x: 100, y: 100, width: 200, height: 150 };
    const line = { x1: 0, y1: 0, x2: 400, y2: 400 };

    const iterations = 100;
    const start = performance.now();

    for (let i = 0; i < iterations; i++) {
      const pt = shapeIntersection(
        { type: "rect" as const, ...rect },
        { x: line.x1 + i, y: line.y1 + i },
        { x: line.x2, y: line.y2 }
      );
      expect(pt).toBeDefined();
    }

    const duration = performance.now() - start;
    const avgDuration = duration / iterations;
    console.log(`边界相交计算平均耗时: ${avgDuration.toFixed(2)}ms (${iterations} 次)`);

    expect(avgDuration).toBeLessThan(PERF_BASELINE.intersection);
  });

  it(`应在 ${PERF_BASELINE.intersection}ms 内完成椭圆边界相交`, () => {
    const ellipse = { cx: 200, cy: 200, rx: 100, ry: 80 };
    const line = { x1: 50, y1: 50, x2: 350, y2: 350 };

    const start = performance.now();

    const pt = shapeIntersection(
      { type: "ellipse" as const, ...ellipse },
      { x: line.x1, y: line.y1 },
      { x: line.x2, y: line.y2 }
    );

    const duration = performance.now() - start;
    console.log(`椭圆相交计算耗时: ${duration.toFixed(2)}ms`);

    expect(pt).toBeDefined();
    expect(duration).toBeLessThan(PERF_BASELINE.intersection);
  });

  it(`应在 ${PERF_BASELINE.intersection}ms 内完成菱形边界相交`, () => {
    const diamond = { x: 200, y: 200, width: 150, height: 100 };
    const line = { x1: 100, y1: 100, x2: 300, y2: 300 };

    const start = performance.now();

    const pt = shapeIntersection(
      { type: "rect" as const, ...diamond, "data-vl-shape": "diamond" as const },
      { x: line.x1, y: line.y1 },
      { x: line.x2, y: line.y2 }
    );

    const duration = performance.now() - start;
    console.log(`菱形相交计算耗时: ${duration.toFixed(2)}ms`);

    expect(pt).toBeDefined();
    expect(duration).toBeLessThan(PERF_BASELINE.intersection);
  });

  it("应跟踪复杂场景下的性能退化", () => {
    // 模拟 100 个图形 + 50 条连线的复杂画布
    const shapes = Array.from({ length: 100 }, (_, i) => ({
      type: "rect" as const,
      x: (i % 10) * 120,
      y: Math.floor(i / 10) * 100,
      width: 100,
      height: 80,
    }));

    const connections = Array.from({ length: 50 }, (_, i) => {
      const from = shapes[i];
      const to = shapes[i + 50];
      return {
        x1: from.x + from.width / 2,
        y1: from.y + from.height / 2,
        x2: to.x + to.width / 2,
        y2: to.y + to.height / 2,
      };
    });

    const start = performance.now();

    // 计算所有连线的锚点
    connections.forEach((conn) => {
      shapes.forEach((shape) => {
        shapeIntersection(
          shape,
          { x: conn.x1, y: conn.y1 },
          { x: conn.x2, y: conn.y2 }
        );
      });
    });

    const duration = performance.now() - start;
    const avgPerConnection = duration / connections.length;
    console.log(`复杂场景锚点计算总耗时: ${duration.toFixed(2)}ms`);
    console.log(`平均每条连线: ${avgPerConnection.toFixed(2)}ms`);

    // 100 图形 + 50 连线场景下，平均每条连线计算时间应小于 50ms
    expect(avgPerConnection).toBeLessThan(50);
  });
});
