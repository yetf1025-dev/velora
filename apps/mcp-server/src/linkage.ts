/**
 * 本地文档 ↔ 云端文档关联表(~/.velora/mcp-links.json)。
 * - key:本地文件绝对路径(规范化)
 * - value:云端 docId + 最近已知 version(下次提交的乐观锁基线)
 * 「上云并关联」「按评论更新再上云」都经由它跨会话记住对应关系。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { resolve } from "node:path";

const LINKS_PATH = join(homedir(), ".velora", "mcp-links.json");

export type LinkEntry = { docId: number; title: string; version: number; linkedAt: string };

function normalize(p: string): string {
  return resolve(p);
}

export function loadLinks(): Record<string, LinkEntry> {
  try {
    return JSON.parse(readFileSync(LINKS_PATH, "utf8")) as Record<string, LinkEntry>;
  } catch {
    return {};
  }
}

function saveLinks(links: Record<string, LinkEntry>): void {
  mkdirSync(dirname(LINKS_PATH), { recursive: true });
  writeFileSync(LINKS_PATH, JSON.stringify(links, null, 2));
}

export function getLink(localPath: string): LinkEntry | null {
  return loadLinks()[normalize(localPath)] ?? null;
}

export function setLink(localPath: string, entry: LinkEntry): void {
  const links = loadLinks();
  links[normalize(localPath)] = entry;
  saveLinks(links);
}

export function findLinkByDocId(docId: number): { localPath: string; entry: LinkEntry } | null {
  for (const [p, e] of Object.entries(loadLinks())) {
    if (e.docId === docId) return { localPath: p, entry: e };
  }
  return null;
}

export function removeLink(localPath: string): void {
  const links = loadLinks();
  delete links[normalize(localPath)];
  saveLinks(links);
}
