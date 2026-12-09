import type { DocFolder, DocSummary } from "./model";

/** 锚点上下文：与官方一致，前后各保留 64 字。 */
const ANCHOR_CONTEXT = 64;

interface Positioned {
  title: string;
  position?: number | null;
}

/** 手动顺序：按 position 升序，空值排最后，再按标题。 */
export function sortDocItems<T extends Positioned>(items: readonly T[]): T[] {
  // 旧版 Multica 不返回 position，此时保留服务端已有的顺序。
  if (!items.some((item) => typeof item.position === "number")) return [...items];
  const rank = (item: T) => (typeof item.position === "number" ? item.position : Number.MAX_SAFE_INTEGER);
  return [...items].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

export function childFolders(folders: readonly DocFolder[], parentId: string | null): DocFolder[] {
  return sortDocItems(folders.filter((folder) => (folder.parent_id ?? null) === parentId));
}

export function childDocs(docs: readonly DocSummary[], parentId: string | null): DocSummary[] {
  return sortDocItems(docs.filter((doc) => (doc.folder_id ?? null) === parentId));
}

/** 根到目标文件夹的链（含目标自身）；传 null 得到空链。 */
export function folderAncestors(folders: readonly DocFolder[], folderId: string | null): DocFolder[] {
  const chain: DocFolder[] = [];
  const seen = new Set<string>();
  let current = folderId ? folders.find((folder) => folder.id === folderId) ?? null : null;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    current = current.parent_id ? folders.find((folder) => folder.id === current!.parent_id) ?? null : null;
  }
  return chain;
}

/** 目标文件夹自身及全部后代，用于禁止把文件夹移进自己的子树。 */
export function folderSelfAndDescendants(folders: readonly DocFolder[], folderId: string): Set<string> {
  const ids = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parent_id && ids.has(folder.parent_id) && !ids.has(folder.id)) {
        ids.add(folder.id);
        grew = true;
      }
    }
  }
  return ids;
}

export interface FolderChoice {
  value: string;
  label: string;
}

/** 移动目标：顶层 + 全部文件夹（可排除自身与后代）。 */
export function folderChoices(
  folders: readonly DocFolder[],
  exclude?: ReadonlySet<string>,
  rootLabel = "顶层",
): FolderChoice[] {
  const out: FolderChoice[] = [{ value: "__root__", label: rootLabel }];
  const walk = (parentId: string | null, depth: number) => {
    for (const folder of childFolders(folders, parentId)) {
      if (exclude?.has(folder.id)) continue;
      out.push({ value: folder.id, label: `${"  ".repeat(depth)}${folder.title}` });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export interface DocAnchor {
  quote: string;
  prefix: string;
  suffix: string;
}

interface DomNodeLike {
  textContent?: string | null;
  parentElement?: unknown;
}

interface DomRangeLike {
  startContainer: DomNodeLike;
  endContainer: DomNodeLike;
}

interface SelectionLike {
  isCollapsed: boolean;
  rangeCount: number;
  toString(): string;
  getRangeAt(index: number): DomRangeLike;
}

interface ElementLike {
  contains(node: unknown): boolean;
  textContent?: string | null;
}

type WebGlobals = {
  window?: {
    getSelection?(): SelectionLike | null;
    find?(
      text: string,
      caseSensitive?: boolean,
      backwards?: boolean,
      wrapAround?: boolean,
      wholeWord?: boolean,
      searchInFrames?: boolean,
      showDialog?: boolean,
    ): boolean;
  };
};

/**
 * 捕获正文选区。优先用选区文本在全文中首次出现的位置取上下文；
 * shortcut: 同一句在文中重复时可能定位到第一次，若锚点错位再改成按 Range 索引。
 */
export function captureDocAnchor(root: ElementLike | null): DocAnchor | null {
  if (!root) return null;
  const win = (globalThis as WebGlobals).window;
  const selection = win?.getSelection?.() ?? null;
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  // 服务端 anchor_quote 上限 4000 字符，超长选区截断。
  const quote = selection.toString().slice(0, 4000);
  if (!quote.trim()) return null;
  const text = root.textContent ?? "";
  const at = text.indexOf(quote);
  if (at < 0) return { quote, prefix: "", suffix: "" };
  return {
    quote,
    prefix: text.slice(Math.max(0, at - ANCHOR_CONTEXT), at),
    suffix: text.slice(at + quote.length, at + quote.length + ANCHOR_CONTEXT),
  };
}

/** 在正文中定位引用（浏览器原生 find 会滚动并选中）。 */
export function revealDocQuote(quote: string): boolean {
  if (!quote.trim()) return false;
  const win = (globalThis as WebGlobals).window;
  if (!win?.find) return false;
  try {
    return win.find(quote, false, false, true, false, false, false);
  } catch {
    return false;
  }
}
