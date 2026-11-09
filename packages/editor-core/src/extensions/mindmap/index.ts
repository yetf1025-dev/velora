import { ReactNodeViewRenderer } from "@tiptap/react";
import { MindmapNode } from "./MindmapNode";
import { MindmapView } from "./MindmapView";

/** 带编辑视图的思维导图块(替换 base 集中的无视图版本) */
export const Mindmap = MindmapNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MindmapView);
  },
});
