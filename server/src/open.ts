import { spawn } from 'node:child_process';
import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import type { FileStat, OpenFileResult } from '../../shared/protocol.ts';
import { SKIP_DIRS } from './files.ts';

/**
 * The files a turn changed: the UI lists them under the reply with "打开" / "打开文件夹". Paths come from the
 * transcript, so they are resolved and checked here, and opened with the OS's default handler.
 */

/** Most paths one stat request looks at; the UI sends a turn's mentions, which are rarely more than a few dozen. */
const MAX_STAT = 600;

/**
 * Resolves each of `paths` against each of `bases` (absolute paths ignore the bases) and returns the regular files
 * that exist, at most one per input, first base first. The first base is the project; relative bases are inside it.
 * Missing files and directories are left out.
 *
 * With `since`, a bare file name found under none of the bases ("report.docx", when the reply said "generated in
 * out2: report.docx, …") is also looked for in the bases' subfolders, among files modified since then.
 */
export async function statFiles(bases: string[], paths: string[], since?: number): Promise<FileStat[]> {
  const given = bases.filter((b) => typeof b === 'string' && b).map(toNative);
  const project = given.find((b) => isAbsolute(b));
  if (!project) return [];
  const roots = [...new Set(given.map((b) => (isAbsolute(b) ? b : resolve(project, b))))];
  const inputs: string[] = [];
  const jobs: Array<Promise<FileStat | null>> = [];
  let budget = MAX_STAT;
  for (const input of paths.slice(0, MAX_STAT)) {
    if (typeof input !== 'string' || !input || input.length > 1024) continue;
    const native = toNative(input);
    const candidates = isAbsolute(native) ? [native] : roots.map((root) => resolve(root, native));
    budget -= candidates.length;
    if (budget < 0) break;
    inputs.push(input);
    jobs.push(firstFile(input, candidates));
  }
  const found = await Promise.all(jobs);
  const out = found.filter((s): s is FileStat => s !== null);
  if (typeof since !== 'number' || !Number.isFinite(since)) return out;

  const bare = new Map<string, string>();
  inputs.forEach((input, n) => {
    if (!found[n] && !/[\\/]/.test(input) && extname(input)) bare.set(input.toLowerCase(), input);
  });
  return bare.size ? [...out, ...(await findRecent(roots, bare, since))] : out;
}

/** Folders the subfolder search looks into, how deep, and how many directory entries it reads at most. */
const SEARCH_DEPTH = 5;
const SEARCH_BUDGET = 20_000;
/** Directory listings are reused this long, so the cards of a long session loading at once share one walk. */
const LISTING_TTL = 4000;
const listings = new Map<string, { at: number; entries: Promise<Dirent[]> }>();

function listDir(dir: string): Promise<Dirent[]> {
  const now = Date.now();
  const hit = listings.get(dir);
  if (hit && now - hit.at < LISTING_TTL) return hit.entries;
  if (listings.size > 2000) for (const [k, v] of listings) if (now - v.at >= LISTING_TTL) listings.delete(k);
  const entries = readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[]);
  listings.set(dir, { at: now, entries });
  return entries;
}

/**
 * Files named one of `names` (lower-cased → as given) under `roots`, breadth first, modified since `since`
 * (with a little slack for timestamp rounding). Skips dependency, build and hidden folders.
 */
async function findRecent(roots: string[], names: Map<string, string>, since: number): Promise<FileStat[]> {
  const out: FileStat[] = [];
  const seen = new Set<string>();
  const queue = roots.map((dir) => ({ dir, depth: 0 }));
  let budget = SEARCH_BUDGET;
  while (queue.length && budget > 0 && out.length < 50) {
    const { dir, depth } = queue.shift()!;
    if (seen.has(dir)) continue;
    seen.add(dir);
    const entries = await listDir(dir);
    budget -= entries.length;
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < SEARCH_DEPTH && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) queue.push({ dir: path, depth: depth + 1 });
        continue;
      }
      const input = e.isFile() ? names.get(e.name.toLowerCase()) : undefined;
      if (!input) continue;
      const s = await stat(path).catch(() => null);
      if (s && s.mtimeMs >= since - 3000) out.push({ input, path, mtimeMs: s.mtimeMs, birthtimeMs: s.birthtimeMs });
    }
  }
  return out;
}

async function firstFile(input: string, candidates: string[]): Promise<FileStat | null> {
  for (const path of candidates) {
    const s = await stat(path).catch(() => null);
    if (s?.isFile()) return { input, path, mtimeMs: s.mtimeMs, birthtimeMs: s.birthtimeMs };
  }
  return null;
}

/**
 * A path as written in a transcript, made usable here: `~` expanded, and on Windows the Git Bash forms
 * `/c/Users/name` and `/tmp/…` turned into the real locations (Claude Code's Bash tool runs in Git Bash).
 */
function toNative(raw: string): string {
  let p = raw.trim();
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = homedir() + p.slice(1);
  if (process.platform === 'win32') {
    const drive = p.match(/^\/([a-zA-Z])(\/.*|$)/);
    if (drive) p = `${drive[1].toUpperCase()}:${drive[2] || '/'}`;
    else if (p === '/tmp' || p.startsWith('/tmp/')) p = tmpdir() + p.slice(4);
  }
  return isAbsolute(p) ? resolve(p) : p;
}

/**
 * Types whose default "open" runs them rather than showing them. Scripts open as text instead, so clicking
 * 打开 on a generated .py or .bat never executes it; programs and shortcuts aren't opened at all.
 */
const SCRIPTS: Record<string, ReadonlySet<string>> = {
  win32: new Set(['.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.py', '.pyw', '.sh', '.rb', '.pl', '.reg', '.inf']),
  darwin: new Set(['.command', '.tool', '.sh', '.terminal']),
};
const PROGRAMS: Record<string, ReadonlySet<string>> = {
  win32: new Set(['.exe', '.com', '.scr', '.msi', '.msp', '.msix', '.appx', '.cpl', '.lnk', '.pif', '.url', '.jar', '.appref-ms', '.application', '.gadget', '.msc', '.dll', '.sys']),
  darwin: new Set(['.app', '.pkg', '.mpkg', '.jar', '.workflow', '.prefpane']),
  linux: new Set(['.desktop', '.appimage', '.run', '.bin', '.jar']),
};

/**
 * Opens `path` with the default app for its type, or (`reveal`) shows it in the file manager: selected in
 * Explorer / Finder, or its folder on Linux. A file that no longer exists is revealed by opening its folder.
 */
export async function openFile(raw: string, reveal: boolean): Promise<OpenFileResult> {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, error: '路径为空' };
  const path = toNative(raw);
  if (!isAbsolute(path)) return { ok: false, error: '需要绝对路径' };
  const info = await stat(path).catch(() => null);
  const platform = process.platform;

  if (reveal) {
    if (info) return launch(revealCommand(path, info.isDirectory()));
    const parent = dirname(path);
    const dir = await stat(parent).catch(() => null);
    if (!dir?.isDirectory()) return { ok: false, error: '文件和所在文件夹都已不存在' };
    return launch(openCommand(parent));
  }

  if (!info) return { ok: false, error: '文件已不存在（可能被移动或删除了）' };
  if (!info.isFile()) return launch(openCommand(path));
  const ext = extname(path).toLowerCase();
  if (PROGRAMS[platform]?.has(ext)) return { ok: false, error: `不直接打开 ${ext} 文件（打开就会运行它），可以用「打开文件夹」找到它` };
  if (SCRIPTS[platform]?.has(ext)) return launch(textCommand(path));
  return launch(openCommand(path));
}

type Command = { cmd: string; args: string[]; verbatim?: boolean };

function openCommand(path: string): Command {
  // Explorer opens a file with its associated app, like a double-click; no cmd.exe, so no shell quoting to get wrong.
  if (process.platform === 'win32') return { cmd: 'explorer.exe', args: [`"${path}"`], verbatim: true };
  if (process.platform === 'darwin') return { cmd: 'open', args: [path] };
  return { cmd: 'xdg-open', args: [path] };
}

function revealCommand(path: string, isDir: boolean): Command {
  // Verbatim so a comma in the path can't split Explorer's /select argument; Windows paths can't contain `"`.
  if (process.platform === 'win32') return { cmd: 'explorer.exe', args: [`/select,"${path}"`], verbatim: true };
  if (process.platform === 'darwin') return { cmd: 'open', args: ['-R', path] };
  return { cmd: 'xdg-open', args: [isDir ? path : dirname(path)] };
}

function textCommand(path: string): Command {
  if (process.platform === 'win32') return { cmd: 'notepad.exe', args: [path] };
  if (process.platform === 'darwin') return { cmd: 'open', args: ['-t', path] };
  return { cmd: 'xdg-open', args: [path] };
}

/** Starts the command detached; resolves once it has spawned. Explorer's exit code is meaningless, so it isn't awaited. */
function launch({ cmd, args, verbatim }: Command): Promise<OpenFileResult> {
  return new Promise((done) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: verbatim });
    child.once('error', (err) => done({ ok: false, error: `无法启动 ${cmd}：${err.message}` }));
    child.once('spawn', () => {
      child.unref();
      done({ ok: true });
    });
  });
}
