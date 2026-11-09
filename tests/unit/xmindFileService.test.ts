import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { importXmind } from "../../packages/editor-core/src/extensions/mindmap/xmind";
import {
  parseMindSource,
  serializeMindDoc,
  standaloneMindMarkdown,
  standaloneMindSource,
} from "../../packages/editor-core/src/extensions/mindmap/model";

const disk = new Map<string, Uint8Array>();
const calls: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    calls.push(`${cmd}:${String(args.path)}`);
    const path = String(args.path);
    if (cmd === "read_file_binary") return Array.from(disk.get(path) ?? []);
    if (cmd === "read_file") return new TextDecoder().decode(disk.get(path));
    if (cmd === "write_binary_file") {
      disk.set(path, new Uint8Array(Buffer.from(String(args.dataB64), "base64")));
      return;
    }
    if (cmd === "write_file") {
      disk.set(path, new TextEncoder().encode(String(args.content)));
      return;
    }
    if (cmd === "backup_file") return;
    throw new Error(`unexpected ${cmd}`);
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

const { readDocFile, saveMarkdownFile } = await import("../../src/platform/fileService");

const FIXTURE = resolve(__dirname, "../fixtures/xmind/idmv5-s3-tiering.xmind");

describe("桌面 .xmind 打开/保存", () => {
  beforeEach(() => {
    disk.clear();
    calls.length = 0;
  });

  it("打开 .xmind → 整篇导图 markdown;编辑后存回仍是 xmind 且保留原包内其他条目", async () => {
    const path = "/w/a.xmind";
    const orig = new Uint8Array(readFileSync(FIXTURE));
    disk.set(path, orig);

    const md = await readDocFile(path);
    const doc = parseMindSource(standaloneMindSource(md) ?? "");
    expect(doc).not.toBeNull();

    doc!.root.data.text = "改过的中心主题";
    await saveMarkdownFile(path, `${standaloneMindMarkdown(doc!)}`);

    const saved = disk.get(path)!;
    expect((await importXmind(saved)).root.data.text).toBe("改过的中心主题");
    const before = Object.keys((await JSZip.loadAsync(orig)).files).sort();
    const after = Object.keys((await JSZip.loadAsync(saved)).files);
    // 缩略图已过期,按设计移除;其余条目(资源、元数据等)原样保留
    for (const f of before.filter((f) => f !== "Thumbnails/thumbnail.png")) expect(after).toContain(f);
  });

  it("同一会话多次保存只备份一次(.bak 保留打开前原件)", async () => {
    const path = "/w/b.xmind";
    disk.set(path, new Uint8Array(readFileSync(FIXTURE)));
    const md = await readDocFile(path);
    await saveMarkdownFile(path, md);
    await saveMarkdownFile(path, md);
    expect(calls.filter((c) => c === `backup_file:${path}`)).toHaveLength(1);
    expect(calls.filter((c) => c === `write_binary_file:${path}`)).toHaveLength(2);
  });

  it("内容已不是单一导图:拒写并报错,不碰文件", async () => {
    const path = "/w/c.xmind";
    const orig = new Uint8Array(readFileSync(FIXTURE));
    disk.set(path, orig);
    const md = await readDocFile(path);
    await expect(saveMarkdownFile(path, `${md}\n正文段落\n`)).rejects.toThrow("单一思维导图");
    expect(disk.get(path)).toBe(orig);
  });

  it("md 文件照旧走文本读写", async () => {
    const path = "/w/n.md";
    disk.set(path, new TextEncoder().encode("# hi\n"));
    expect(await readDocFile(path)).toBe("# hi\n");
    await saveMarkdownFile(path, "# hi2\n");
    expect(calls).toContain(`write_file:${path}`);
  });

  it("serialize 往返不丢节点", async () => {
    const path = "/w/d.xmind";
    disk.set(path, new Uint8Array(readFileSync(FIXTURE)));
    const md = await readDocFile(path);
    const doc = parseMindSource(standaloneMindSource(md)!)!;
    await saveMarkdownFile(path, md);
    expect(serializeMindDoc(await importXmind(disk.get(path)!))).toBe(serializeMindDoc(doc));
  });
});
