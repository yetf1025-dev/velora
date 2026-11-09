// simple-mind-map 未随包发布类型声明;只声明本仓用到的面
declare module "simple-mind-map" {
  const MindMap: {
    new (opts: Record<string, unknown>): SmmInstance;
    usePlugin(plugin: unknown, opts?: Record<string, unknown>): unknown;
  };
  export default MindMap;
  export interface SmmInstance {
    opt: Record<string, unknown>;
    renderer: {
      activeNodeList: SmmNode[];
      root: SmmNode | null;
      textEdit: {
        isShowTextEdit(): boolean;
        hideEditTextBox(): void;
        show(opts: { node: SmmNode }): Promise<void> | void;
      };
      findNodeByUid(uid: string): SmmNode | null;
      moveNodeToCenter(node: SmmNode): void;
    };
    view: { fit(): void; reset(): void; enlarge(): void; narrow(): void };
    command: { getCopyData(): unknown };
    on(event: string, fn: (...args: unknown[]) => void): void;
    off(event: string, fn: (...args: unknown[]) => void): void;
    emit(event: string, ...args: unknown[]): void;
    execCommand(name: string, ...args: unknown[]): void;
    getData(withConfig?: boolean): Record<string, unknown>;
    setData(data: unknown): void;
    updateData(data: unknown): void;
    updateConfig(opt: Record<string, unknown>): void;
    render(cb?: (() => void) | null, source?: string): void;
    setFullData(data: unknown): void;
    setLayout(layout: string): void;
    setMode(mode: string): void;
    setTheme(theme: string): void;
    resize(): void;
    destroy(): void;
    keyCommand: { addShortcut(key: string, fn: () => void): void; removeShortcut(key: string, fn?: () => void): void };
    doExport?: { png(name?: string, transparent?: boolean): Promise<string> };
    export(type: string, isDownload?: boolean, name?: string, ...args: unknown[]): Promise<unknown>;
  }
  export interface SmmNode {
    uid: string;
    isRoot: boolean;
    /** 节点 SVG <g>(svg.js 包装,.node 取原生元素);用于把评论角标对准节点 */
    group: { node: SVGGElement } | null;
    nodeData: { data: Record<string, unknown>; children: unknown[] };
    getData(key?: string): unknown;
    active(): void;
    setData(data: Record<string, unknown>): void;
  }
}

declare module "simple-mind-map/src/plugins/*.js" {
  const plugin: unknown;
  export default plugin;
}

declare module "simple-mind-map/src/parse/xmind.js" {
  const xmind: {
    parseXmindFile(file: unknown): Promise<Record<string, unknown>>;
    transformOldXmind(json: string): Record<string, unknown>;
  };
  export default xmind;
}
