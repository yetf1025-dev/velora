/**
 * 评论入口的渲染守卫(源码级,DocPage 依赖整个编辑器,渲染测试成本高)。
 *
 * 回归事实(2026-11-26):第四批把评论栏改成"有评论才渲染"——
 *   根节点 `${commentsOpen && hasComments ? "comments-shown" : ""}`
 *   操作条 `{hasComments ? <button className="…w-comments-btn">…`
 *   面板   `{hasComments ? <div className="w-side-slot w-side-slot-comments">…`
 * 于是零评论的文档上:评论按钮不出现,输入卡(挂在面板里)也不在 DOM 里,
 * 选中文字点"评论"什么都不会发生 —— 第一条评论永远发不出去。
 * 评论按钮是面板的入口,必须在没有评论时也在;面板必须常驻(否则输入卡无处安放)。
 *
 * 判据是"标记前面不许是条件表达式",不依赖具体变量名(用 hasComments 还是内联
 * comments.length > 0 都会被抓住)。守卫本身有自检用例,避免写成摆设。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const docPageSrc = (): string => readFileSync(join(process.cwd(), "src/pages/DocPage.tsx"), "utf8");

/** 去掉 JSX 注释,免得注释里的文字影响判断 */
function stripJsxComments(s: string): string {
  return s.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
}

/** 标记所在的 JSX 表达式是不是被条件包着(标签前面的最后一个结构符号是 `? (` / `&& (`)。
 *  marker 可以是属性名(定位到它所在的标签),判据只看标签前面的部分 */
function gatedByExpression(src: string, marker: string): boolean {
  const at = src.indexOf(marker);
  if (at < 0) throw new Error(`找不到标记:${marker}`);
  // 标记可能落在属性上:回退到所在标签的 `<`,从标签起点往前看
  const tagStart = src.lastIndexOf("<", at);
  if (tagStart < 0) throw new Error(`找不到标签起点:${marker}`);
  const before = stripJsxComments(src.slice(Math.max(0, tagStart - 500), tagStart)).trimEnd();
  return /\?\s*\($/.test(before) || /&&\s*\($/.test(before);
}

describe("评论入口不能被'有没有评论'挡住", () => {
  it("面板常驻:不按评论数条件渲染", () => {
    expect(
      gatedByExpression(docPageSrc(), 'className="w-side-slot w-side-slot-comments"'),
      "评论面板被条件渲染了 —— 输入卡挂在里面,零评论文档会完全无法发评论",
    ).toBe(false);
  });

  it("操作条的评论按钮常驻:没有评论时也要有入口", () => {
    expect(
      gatedByExpression(docPageSrc(), "w-comments-btn"),
      "评论按钮被条件渲染了 —— 面板的入口随之消失",
    ).toBe(false);
  });

  it("根节点的 comments-shown 只看偏好,不看评论数", () => {
    const src = docPageSrc();
    expect(src, "comments-shown 不应再依赖 hasComments").not.toMatch(/commentsOpen\s*&&\s*hasComments/);
    expect(src, "comments-shown 应先看偏好").toMatch(/commentsOpen\s*\?\s*"comments-shown"/);
    expect(src, "也不应再推导 hasComments 这种开关变量").not.toMatch(/\bhasComments\b/);
  });

  it("守卫自检:把面板包进条件里必须判为违规", () => {
    // 取自回归当时的写法(简化):前面紧邻 `{hasComments ? (`
    const bad = `{hasComments ? (\n  <div className="w-side-slot w-side-slot-comments">\n    <aside />\n  </div>\n) : null}`;
    expect(gatedByExpression(bad, 'className="w-side-slot w-side-slot-comments"')).toBe(true);
    const badInline = `{comments.length > 0 ? (\n  <div className="w-side-slot w-side-slot-comments">`;
    expect(gatedByExpression(badInline, 'className="w-side-slot w-side-slot-comments"')).toBe(true);
    // 正常形态:前面有 JSX 注释也能正确判断
    const good = `</div>\n{/* 面板常驻 */}\n<div className="w-side-slot w-side-slot-comments">`;
    expect(gatedByExpression(good, 'className="w-side-slot w-side-slot-comments"')).toBe(false);
  });
});
