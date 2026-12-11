import { useEffect, useMemo, useState } from 'react';
import { FileDiff, FolderOpen, LoaderCircle, SquareArrowOutUpRight } from 'lucide-react';
import type { FileStat, OpenFileResult } from '../../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { pathKey, type FileChange, type TurnChanges } from '../lib/changes.ts';
import { showNotice, useStore } from '../lib/store.ts';
import { FileIcon } from './FileIcon.tsx';

/** Rows shown before the rest fold behind a "展开" row. */
const FOLDED_AFTER = 6;
/** Slack around the turn's time window: file times and message stamps come from different clocks' rounding. */
const SLACK_MS = 3000;

/**
 * The files a finished turn created or changed, under its reply (Codex's "已编辑 N 个文件" card): what its file
 * tools touched, plus mentioned files a script generated meanwhile. Each row opens the file with its default
 * app or shows it in its folder.
 */
export function FileChanges({ changes }: { changes: TurnChanges }) {
  const cwd = useStore((s) => s.view?.cwd ?? '');
  const generated = useGenerated(changes, cwd);
  const [expanded, setExpanded] = useState(false);

  const files = useMemo(() => {
    const known = new Set(changes.files.map((f) => pathKey(f.path)));
    return [...changes.files, ...generated.filter((f) => !known.has(pathKey(f.path)))];
  }, [changes.files, generated]);
  if (files.length === 0) return null;

  const created = files.filter((f) => f.created).length;
  const counted = files.filter((f) => f.added !== null);
  const added = counted.reduce((n, f) => n + (f.added ?? 0), 0);
  const removed = counted.reduce((n, f) => n + (f.removed ?? 0), 0);
  const title =
    created === files.length ? `已生成 ${files.length} 个文件` : `已修改 ${files.length} 个文件${created ? `，其中 ${created} 个新建` : ''}`;
  const shown = expanded || files.length <= FOLDED_AFTER + 1 ? files : files.slice(0, FOLDED_AFTER);

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
      <div className="flex items-center gap-3 px-3.5 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sunken text-muted">
          <FileDiff size={18} />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{title}</div>
          {counted.length > 0 && <LineCounts added={added} removed={removed} className="text-xs" />}
        </div>
      </div>
      <ul className="border-t border-line/80 py-1">
        {shown.map((f) => (
          <FileRow key={f.path} file={f} cwd={cwd} />
        ))}
        {shown.length < files.length && (
          <li>
            <button
              className="w-full px-3.5 py-1.5 text-left text-xs text-muted transition-colors hover:bg-sunken/50 hover:text-fg"
              onClick={() => setExpanded(true)}
            >
              展开其余 {files.length - shown.length} 个文件
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function LineCounts({ added, removed, className = '' }: { added: number; removed: number; className?: string }) {
  return (
    <span className={`shrink-0 font-mono tabular-nums ${className}`}>
      <span className="text-green-600 dark:text-green-400">+{added}</span>{' '}
      <span className="text-red-600 dark:text-red-400">-{removed}</span>
    </span>
  );
}

const rowBtn =
  'flex h-7 shrink-0 items-center gap-1 rounded-lg border border-line px-2 text-xs text-muted transition-colors hover:bg-sunken hover:text-fg disabled:pointer-events-none disabled:opacity-60';

function FileRow({ file, cwd }: { file: FileChange; cwd: string }) {
  const [busy, setBusy] = useState<'open' | 'reveal' | null>(null);
  const { dir, name } = displayPath(file.path, cwd);

  const open = async (reveal: boolean) => {
    setBusy(reveal ? 'reveal' : 'open');
    try {
      const res = await api<OpenFileResult>('/fs/open', { method: 'POST', body: { path: file.path, reveal } });
      if (!res.ok) showNotice(`${reveal ? '打开文件夹' : '打开'}失败：${res.error}`);
    } catch (err) {
      showNotice(`${reveal ? '打开文件夹' : '打开'}失败：${err instanceof Error ? err.message : err}`);
    } finally {
      // The app takes a moment to come up; the spinner just acknowledges the click.
      setTimeout(() => setBusy(null), 600);
    }
  };

  return (
    <li className="group flex min-w-0 items-center gap-2 px-3.5 py-1.5 transition-colors hover:bg-sunken/40" title={file.path}>
      <span className="flex w-5 shrink-0 justify-center">
        <FileIcon path={file.path} />
      </span>
      <span className="flex min-w-0 flex-1 items-baseline text-sm">
        <span className="min-w-0 truncate text-muted">{dir}</span>
        <span className="max-w-full shrink-0 truncate">{name}</span>
        {file.created && <span className="ml-2 shrink-0 rounded bg-accent/10 px-1 text-[0.6875rem] text-accent-strong">新建</span>}
      </span>
      {file.added !== null && <LineCounts added={file.added} removed={file.removed ?? 0} className="text-xs @max-[30rem]:hidden" />}
      <button className={rowBtn} title="用系统默认的程序打开这个文件" disabled={busy !== null} onClick={() => void open(false)}>
        {busy === 'open' ? <LoaderCircle size={12} className="animate-spin" /> : <SquareArrowOutUpRight size={12} />}
        打开
      </button>
      <button className={rowBtn} title="在文件管理器里显示这个文件" disabled={busy !== null} onClick={() => void open(true)}>
        {busy === 'reveal' ? <LoaderCircle size={12} className="animate-spin" /> : <FolderOpen size={12} />}
        <span className="@max-[30rem]:hidden">打开文件夹</span>
      </button>
    </li>
  );
}

/** Splits a path for display: folder part (muted) and file name; relative to the project when it's inside it. */
function displayPath(path: string, cwd: string): { dir: string; name: string } {
  const slashed = path.replace(/\\/g, '/');
  const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const inside = root && pathKey(slashed).startsWith(pathKey(root) + '/');
  const shown = inside ? slashed.slice(root.length + 1) : slashed;
  const cut = shown.lastIndexOf('/');
  return { dir: shown.slice(0, cut + 1), name: shown.slice(cut + 1) };
}

/**
 * Files among the turn's mentions that exist and were modified while it ran (between its start and the next
 * turn's), as reported by the server. Needs the turn's start time; without it nothing can be attributed.
 */
function useGenerated(changes: TurnChanges, cwd: string): FileChange[] {
  const { mentions, bases, since, until } = changes;
  const request = useMemo(
    () => (since !== null && cwd && mentions.length > 0 ? JSON.stringify({ bases: [cwd, ...bases], paths: mentions, since: since - SLACK_MS }) : null),
    [cwd, bases, mentions, since],
  );
  const [found, setFound] = useState<FileStat[]>([]);

  useEffect(() => {
    if (!request) return setFound([]);
    let live = true;
    api<FileStat[]>('/fs/stat', { method: 'POST', body: JSON.parse(request) }).then(
      (stats) => live && setFound(stats),
      () => {}, // An older server, or offline: the tool-made changes still show.
    );
    return () => {
      live = false;
    };
  }, [request]);

  return useMemo(() => {
    if (since === null) return [];
    const seen = new Set<string>();
    const out: FileChange[] = [];
    for (const s of found) {
      if (s.mtimeMs < since - SLACK_MS || (until !== null && s.mtimeMs > until + SLACK_MS)) continue;
      const key = pathKey(s.path);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path: s.path, created: s.birthtimeMs > 0 && s.birthtimeMs >= since - SLACK_MS, added: null, removed: null });
    }
    return out;
  }, [found, since, until]);
}
