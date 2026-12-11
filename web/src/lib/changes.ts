import { diffLines } from 'diff';
import type { Item, ToolItem } from './transcript.ts';

/**
 * What a turn did to files, for the list under its reply. Two sources:
 * - Write / Edit / MultiEdit / NotebookEdit calls (the subagents' too): certain, with line counts.
 * - Paths the turn mentioned — in shell commands, their output, or the reply — that may be files a script
 *   generated (a .docx built by a Python script, say). These are only candidates: the UI asks the server which
 *   exist and keeps those modified while the turn ran.
 */

export interface FileChange {
  /** As the tool call or the server gave it: absolute, in the OS's form. */
  path: string;
  /** The turn created it, rather than changing one that was there. */
  created: boolean;
  /** Lines added / removed; null when the transcript doesn't say. */
  added: number | null;
  removed: number | null;
}

export interface TurnChanges {
  files: FileChange[];
  /** Paths mentioned in the turn, as written (may be relative). */
  mentions: string[];
  /** Folders besides the project to resolve relative mentions against: where the turn wrote files, or cd'd to. */
  bases: string[];
  /** Epoch ms when the turn started and when the next one did (null = unknown / still the last turn). */
  since: number | null;
  until: number | null;
}

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const MAX_MENTIONS = 150;
const MAX_BASES = 6;
/** How much of a long command output is searched for paths: its start and its end, where results get printed. */
const OUTPUT_HEAD = 20_000;
const OUTPUT_TAIL = 8_000;

export function collectChanges(items: Item[], since: number | null, until: number | null): TurnChanges {
  const files = new Map<string, FileChange>();
  const mentions = new Set<string>();
  const bases = new Set<string>();
  const mention = (text: string) => {
    for (const p of pathsIn(text)) if (mentions.size < MAX_MENTIONS) mentions.add(p);
  };

  const visit = (list: Item[]) => {
    for (const item of list) {
      if (item.kind === 'text') mention(item.text);
      if (item.kind !== 'tool') continue;
      const { tool } = item;
      if (WRITE_TOOLS.has(tool.name)) addWrite(files, tool);
      else if (SHELL_TOOLS.has(tool.name)) {
        const command = String(tool.input?.command ?? '');
        mention(command);
        for (const dir of cdTargets(command)) bases.add(dir);
        const out = tool.result?.text ?? '';
        mention(out.length > OUTPUT_HEAD + OUTPUT_TAIL ? out.slice(0, OUTPUT_HEAD) + '\n' + out.slice(-OUTPUT_TAIL) : out);
      }
      if (tool.children.length) visit(tool.children);
    }
  };
  visit(items);

  for (const f of files.values()) bases.add(dirName(f.path));
  return { files: [...files.values()], mentions: [...mentions], bases: [...bases].slice(0, MAX_BASES), since, until };
}

/** Folds one successful file tool call into `files`; repeated edits of a file add up. */
function addWrite(files: Map<string, FileChange>, tool: ToolItem): void {
  const r = tool.result;
  if (!r || r.isError) return;
  const i = tool.input ?? {};
  const path: unknown = i.file_path ?? i.notebook_path;
  if (typeof path !== 'string' || !path) return;
  const s = r.structured;

  let created = false;
  let counts: { added: number; removed: number } | null = null;
  if (tool.name === 'Write') {
    created = s ? s.type === 'create' : /created/i.test(r.text);
    if (Array.isArray(s?.structuredPatch) && s.structuredPatch.length > 0) counts = patchCounts(s.structuredPatch);
    else if (created) counts = { added: typeof s?.lineCount === 'number' ? s.lineCount : lineCount(String(i.content ?? '')), removed: 0 };
  } else if (tool.name === 'Edit' || tool.name === 'MultiEdit') {
    if (Array.isArray(s?.structuredPatch)) counts = patchCounts(s.structuredPatch);
    else {
      const edits: any[] = tool.name === 'MultiEdit' ? (i.edits ?? []) : [i];
      counts = edits.reduce((sum, e) => add(sum, diffCounts(String(e?.old_string ?? ''), String(e?.new_string ?? ''))), { added: 0, removed: 0 });
    }
  }

  const key = pathKey(path);
  const known = files.get(key);
  if (!known) {
    files.set(key, { path, created, added: counts?.added ?? null, removed: counts?.removed ?? null });
    return;
  }
  // Unknown stays unknown: a partial sum would look exact.
  known.added = known.added === null || !counts ? null : known.added + counts.added;
  known.removed = known.removed === null || !counts ? null : known.removed + counts.removed;
}

function add(a: { added: number; removed: number }, b: { added: number; removed: number }) {
  return { added: a.added + b.added, removed: a.removed + b.removed };
}

function patchCounts(hunks: any[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const h of hunks) {
    for (const line of Array.isArray(h?.lines) ? h.lines : []) {
      if (typeof line !== 'string') continue;
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
  }
  return { added, removed };
}

function diffCounts(oldText: string, newText: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const part of diffLines(oldText, newText)) {
    if (part.added) added += part.count ?? lineCount(part.value);
    else if (part.removed) removed += part.count ?? lineCount(part.value);
  }
  return { added, removed };
}

function lineCount(text: string): number {
  if (!text) return 0;
  const n = text.split('\n').length;
  return text.endsWith('\n') ? n - 1 : n;
}

/** Comparison key for a path: `/`-separated, Git Bash drive form folded, case-insensitive (Windows, macOS). */
export function pathKey(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^\/([a-zA-Z])\//, '$1:/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function dirName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut > 0 ? path.slice(0, cut) : path;
}

/** `cd dir` / `pushd dir` / `Set-Location dir` targets in a command, where its relative paths point. */
function cdTargets(command: string): string[] {
  const out: string[] = [];
  const re = /(?:^|[;&|\n(]\s*)(?:cd|pushd|Set-Location|sl)\s+(?:-[-\w]+\s+)*("[^"\n]+"|'[^'\n]+'|[^\s;&|)]+)/gi;
  for (const m of command.matchAll(re)) {
    const dir = m[1].replace(/^["']|["']$/g, '');
    if (dir && dir !== '-' && dir !== '~' && !dir.startsWith('$')) out.push(dir);
  }
  return out;
}

/** Characters that end a bare path: whitespace, quotes, brackets, and ASCII/CJK punctuation. */
const STOP = `\\s"'\`<>|*?()\\[\\]{},;:，。；：、（）【】《》「」！？`;
/** A bare path whose last segment has an extension: `out.docx`, `./a/b.py`, `D:\\x\\y.md`, `~/z.txt`, `/tmp/q.csv`. */
const BARE_PATH = new RegExp(
  `(?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\.{1,2}[\\\\/]|[\\\\/])?(?:[^${STOP}]+[\\\\/])*[^${STOP}\\\\/]+\\.[A-Za-z][A-Za-z0-9]{0,7}(?![\\w]|\\.\\w)`,
  'g',
);
/** Quoted or code-spanned text, which may hold a path with spaces. */
const QUOTED = /"([^"\n]{1,300})"|'([^'\n]{1,300})'|`([^`\n]{1,300})`/g;
const ENDS_WITH_EXT = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;

/** Path-like strings in `text`, most of them not files at all; the server sorts that out. */
function pathsIn(text: string): string[] {
  if (!text) return [];
  const clean = text
    // file:///C:/x → C:/x, file:///home/x → /home/x; other URLs aren't local files.
    .replace(/file:\/\/\/([A-Za-z]:)/gi, '$1')
    .replace(/file:\/\//gi, '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s)\]>"'`]*/gi, ' ');
  const found = new Set<string>();
  for (const m of clean.matchAll(QUOTED)) {
    const inner = (m[1] ?? m[2] ?? m[3]).trim();
    if (/\s/.test(inner) && ENDS_WITH_EXT.test(inner)) found.add(inner);
  }
  for (const m of clean.matchAll(/\]\(([^)\s]+)\)/g)) {
    try {
      found.add(decodeURI(m[1]));
    } catch {
      // Not valid percent-encoding; the bare match below still sees it.
    }
  }
  for (const m of clean.matchAll(BARE_PATH)) found.add(m[0]);
  return [...found];
}
