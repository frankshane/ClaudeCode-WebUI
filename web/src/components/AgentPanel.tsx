import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, CircleCheck, LoaderCircle, RotateCcw, Square, X } from 'lucide-react';
import type { AgentTask, AgentTaskStatus } from '../../../shared/protocol.ts';
import { assignIdentities, type Identity } from '../lib/crew.ts';
import { duration, shortTokens } from '../lib/format.ts';
import { agentsMayAutoOpen, setAgentsOpen, stopTask, useStore } from '../lib/store.ts';
import { AGENT_TOOLS, agentReport } from '../lib/tools.ts';
import { lastWords, type Item, type ToolItem } from '../lib/transcript.ts';
import { Avatar, StaffIcon } from './AgentAvatar.tsx';
import { Markdown } from './Markdown.tsx';
import { ItemList } from './Transcript.tsx';

/**
 * The chat's "staff" window: every subagent the conversation sent out (and background commands), by nickname
 * and task title; clicking one shows what it was asked, what it did and what it reported. Opened from the round
 * button at the chat's top-right, or on its own when a subagent starts; while open, the conversation moves left
 * to make room for it.
 *
 * Subagents come from two places: the Agent tool calls in the transcript (so a session restored from disk
 * still lists them) and the live process's task messages (status, progress, stopping), matched by tool call.
 */

export interface Worker {
  id: string;
  /** Who: the subagent's nickname (see crew.ts); "后台命令" etc. for non-agent tasks. */
  name: string;
  /** Avatar nickname and color; subagents only. */
  identity: Identity | null;
  /** What kind of subagent: the name it was given, else its agent type (general-purpose, Explore…). */
  role: string | null;
  /** What: the task's short description. */
  title: string;
  agentType: string | null;
  kind: 'agent' | 'shell' | 'other';
  prompt: string | null;
  status: AgentTaskStatus;
  background: boolean;
  depth: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Run time the transcript recorded, for workers with no live timing. */
  durationMs: number | null;
  tokens: number;
  toolUses: number;
  lastTool: string | null;
  summary: string | null;
  error: string | null;
  task: AgentTask | null;
  tool: ToolItem | null;
}

// ---- data ----

/** The chat's workers, running ones first, then newest first. */
export function useWorkers(items: Item[], running: boolean): Worker[] {
  const tasks = useStore((s) => s.tasks);
  return useMemo(() => buildWorkers(items, tasks, running), [items, tasks, running]);
}

function buildWorkers(items: Item[], tasks: AgentTask[], running: boolean): Worker[] {
  const byTool = new Map(tasks.filter((t) => t.toolUseId).map((t) => [t.toolUseId!, t]));
  const used = new Set<string>();
  /** `sent`: when it was sent out (its message's time), which fixes the order nicknames are handed out in. */
  const out: Array<Worker & { order: number; sent: number }> = [];

  const visit = (list: Item[], depth: number) => {
    for (const item of list) {
      if (item.kind !== 'tool') continue;
      const { tool } = item;
      if (AGENT_TOOLS.has(tool.name)) {
        const task = byTool.get(tool.id) ?? null;
        if (task) used.add(task.taskId);
        const sent = item.at ? Date.parse(item.at) : NaN;
        out.push({ ...fromTool(tool, item.at, depth, task, running), order: out.length, sent: Number.isFinite(sent) ? sent : Infinity });
      }
      if (tool.children.length) visit(tool.children, AGENT_TOOLS.has(tool.name) ? depth + 1 : depth);
    }
  };
  visit(items, 1);
  for (const task of tasks) {
    if (used.has(task.taskId)) continue;
    // A subagent's own foreground commands are steps of its work (listed in its 执行过程), not workers.
    if (isShell(task) && !task.background) continue;
    out.push({ ...fromTask(task), order: out.length, sent: task.startedAt });
  }

  // Nicknames go out in the order subagents were sent, not the order the transcript nests them in: a subagent's
  // own subagent shows up there only once it reports back, and must not take the name of one sent after it.
  const agents = out.filter((w) => w.kind === 'agent').sort((a, b) => a.sent - b.sent || a.order - b.order);
  const names = assignIdentities(agents.map((w) => w.id));
  for (const w of agents) {
    w.identity = names.get(w.id) ?? null;
    if (w.identity) w.name = w.identity.name;
  }

  const live = (w: Worker) => Number(isLive(w.status));
  return out.sort((a, b) => live(b) - live(a) || (b.startedAt ?? 0) - (a.startedAt ?? 0) || b.order - a.order);
}

/**
 * Opens the window when a subagent starts, unless the user has opened or closed it by hand in this conversation.
 * Subagents already there when a conversation is opened (or still loading) don't count as starting.
 */
export function useAutoOpen(workers: Worker[], loading: boolean): void {
  const sessionId = useStore((s) => s.view?.sessionId ?? null);
  const seen = useRef<{ session: string | null; loading: boolean; ids: Set<string> } | null>(null);
  useEffect(() => {
    const prev = seen.current;
    seen.current = { session: sessionId, loading, ids: new Set(workers.map((w) => w.id)) };
    if (!prev || prev.session !== sessionId || prev.loading || loading) return;
    const started = workers.some((w) => w.kind === 'agent' && isLive(w.status) && !prev.ids.has(w.id));
    if (started && !useStore.getState().agentsOpen && agentsMayAutoOpen()) setAgentsOpen(true, { byUser: false });
  }, [workers, sessionId, loading]);
}

function fromTool(tool: ToolItem, at: string | undefined, depth: number, task: AgentTask | null, running: boolean): Worker {
  const i = tool.input ?? {};
  const s = tool.result?.structured;
  const note = tool.notification;
  const agentType = task?.agentType ?? (typeof i.subagent_type === 'string' ? i.subagent_type : null) ?? (s?.agentType ?? null);
  const started = at ? Date.parse(at) : NaN;
  const role = (typeof i.name === 'string' && i.name.trim()) || agentType || 'general-purpose';
  const base: Worker = {
    id: tool.id,
    name: role,
    identity: null,
    role,
    // The CLI rewrites a task's description with progress ("Creating notes/hello.md"); the title stays what it was sent to do.
    title: (typeof i.description === 'string' && i.description) || task?.description || '',
    agentType,
    kind: 'agent',
    prompt: task?.prompt ?? (typeof i.prompt === 'string' ? i.prompt : null),
    status: toolStatus(tool, running),
    background: task?.background ?? (i.run_in_background === true || s?.status === 'async_launched' || !!note),
    depth: task?.depth ?? depth,
    startedAt: task?.startedAt ?? (Number.isFinite(started) ? started : null),
    endedAt: task?.endedAt ?? null,
    durationMs: typeof s?.totalDurationMs === 'number' ? s.totalDurationMs : (note?.durationMs ?? null),
    tokens: task?.tokens || (typeof s?.totalTokens === 'number' ? s.totalTokens : (note?.tokens ?? 0)),
    toolUses:
      task?.toolUses ||
      (typeof s?.totalToolUseCount === 'number' ? s.totalToolUseCount : (note?.toolUses ?? tool.children.filter((c) => c.kind === 'tool').length)),
    lastTool: task?.lastTool ?? null,
    summary:
      task?.summary ??
      (task && task.description !== i.description ? task.description : null) ??
      (s?.status === 'async_launched' && !note ? '已转到后台运行' : null),
    error: task?.error ?? (tool.result?.isError ? tool.result.text : null),
    task,
    tool,
  };
  if (task) base.status = task.status;
  return base;
}

function toolStatus(tool: ToolItem, running: boolean): AgentTaskStatus {
  const note = tool.notification?.status;
  if (note) return note === 'completed' ? 'completed' : note === 'failed' ? 'failed' : 'stopped';
  if (tool.result) return tool.result.isError ? 'failed' : 'completed';
  return running ? 'running' : 'stopped';
}

function isShell(task: AgentTask): boolean {
  return task.taskType.includes('bash') || task.taskType.includes('shell');
}

function fromTask(task: AgentTask): Worker {
  const shell = isShell(task);
  return {
    id: task.taskId,
    name: task.agentType ?? (shell ? '后台命令' : task.taskType.includes('workflow') ? '工作流' : task.taskType.includes('mcp') ? 'MCP 任务' : task.taskType),
    identity: null,
    role: task.agentType,
    title: task.description,
    agentType: task.agentType,
    kind: task.taskType.includes('agent') ? 'agent' : shell ? 'shell' : 'other',
    prompt: task.prompt,
    status: task.status,
    background: task.background,
    depth: task.depth,
    startedAt: task.startedAt,
    endedAt: task.endedAt,
    durationMs: null,
    tokens: task.tokens,
    toolUses: task.toolUses,
    lastTool: task.lastTool,
    summary: task.summary,
    error: task.error,
    task,
    tool: null,
  };
}

function isLive(status: AgentTaskStatus): boolean {
  return status === 'pending' || status === 'running' || status === 'paused';
}

function elapsed(w: Worker): number | null {
  if (w.task && w.startedAt !== null) return (w.endedAt ?? Date.now()) - w.startedAt;
  return w.durationMs;
}

/** Re-renders every second while `on`, so running workers' elapsed time keeps counting. */
function useTick(on: boolean): void {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [on]);
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// ---- the button ----

/** The round button at the chat's top-right; a badge counts the workers still running. */
export function AgentsButton({ workers }: { workers: Worker[] }) {
  const open = useStore((s) => s.agentsOpen);
  const live = workers.filter((w) => isLive(w.status)).length;
  return (
    <button
      className={`relative flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors ${
        open ? 'border-accent/40 bg-accent/12 text-accent-strong' : 'border-line bg-panel text-muted shadow-card hover:bg-sunken hover:text-fg'
      }`}
      title={open ? '收起子智能体窗口' : `子智能体${workers.length ? `（${workers.length} 个${live ? `，${live} 个进行中` : ''}）` : ''}`}
      aria-label="子智能体"
      aria-pressed={open}
      onClick={() => setAgentsOpen(!open)}
    >
      <StaffIcon />
      {live > 0 && (
        <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-semibold tabular-nums text-accent-fg ring-2 ring-bg">
          {live}
        </span>
      )}
    </button>
  );
}

// ---- the window ----

/** Width of the window; the chat keeps this much (plus a gap) clear on its right while it's open. */
export const AGENT_WINDOW_W = '22rem';

export function AgentWindow({ workers }: { workers: Worker[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = selected ? workers.find((w) => w.id === selected) : undefined;
  useTick(workers.some((w) => isLive(w.status)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (selected) setSelected(null);
      else setAgentsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected]);

  return (
    <section
      className="pop-in-down absolute top-14 right-4 z-20 flex max-h-[min(38rem,calc(100%-5rem))] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop"
      style={{ width: AGENT_WINDOW_W }}
      aria-label="子智能体"
    >
      {current ? <WorkerDetail worker={current} onBack={() => setSelected(null)} /> : <WorkerList workers={workers} onPick={setSelected} />}
    </section>
  );
}

function WindowHeader({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line/80 pr-1.5 pl-3">
      {children}
      <button className="ml-auto flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-sunken hover:text-fg" title="关闭（Esc）" onClick={() => setAgentsOpen(false)}>
        <X size={15} />
      </button>
    </div>
  );
}

function WorkerList({ workers, onPick }: { workers: Worker[]; onPick: (id: string) => void }) {
  const live = workers.filter((w) => isLive(w.status)).length;
  return (
    <>
      <WindowHeader>
        <span className="text-sm font-medium">子智能体</span>
        {workers.length > 0 && (
          <span className="text-xs text-muted">
            {workers.length} 个{live > 0 && ` · ${live} 个进行中`}
          </span>
        )}
      </WindowHeader>
      {workers.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <div className="text-sm text-muted">这个会话还没有派出子智能体</div>
          <div className="mt-1 text-xs leading-relaxed text-faint">Claude 把任务交给子智能体（或在后台运行命令）时，会在这里列出它们的名字和任务。</div>
        </div>
      ) : (
        <ul className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
          {workers.map((w) => (
            <li key={w.id}>
              <button className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-sunken/50" onClick={() => onPick(w.id)}>
                <Avatar identity={w.identity ?? undefined} status={w.status} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="shrink-0 text-sm font-medium">{w.name}</span>
                    {w.identity && w.role && <span className="min-w-0 truncate text-xs text-faint">{w.role}</span>}
                    <span className={`shrink-0 text-xs ${STATUS[w.status].className}`}>{STATUS[w.status].label}</span>
                    <WorkerTime worker={w} className="ml-auto shrink-0 pl-1 text-xs text-faint" />
                  </span>
                  <span className="block truncate text-xs text-muted" title={w.title}>
                    {oneLine(w.title) || '（无任务标题）'}
                  </span>
                </span>
                <ChevronRight size={14} className="shrink-0 text-faint transition-colors group-hover:text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function WorkerTime({ worker, className }: { worker: Worker; className: string }) {
  const ms = elapsed(worker);
  return ms === null ? null : <span className={`tabular-nums ${className}`}>{duration(ms)}</span>;
}

function WorkerDetail({ worker: w, onBack }: { worker: Worker; onBack: () => void }) {
  const live = isLive(w.status);
  const ms = elapsed(w);
  const facts = [
    // A nicknamed subagent shows its type in the header already.
    w.kind === 'agent' && !w.identity ? w.role : null,
    w.background ? '后台' : '前台',
    w.depth > 1 ? `第 ${w.depth} 层` : null,
    ms !== null ? duration(ms) : null,
    w.tokens > 0 ? `${shortTokens(w.tokens)} tokens` : null,
    w.toolUses > 0 ? `${w.toolUses} 次工具调用` : null,
  ].filter(Boolean);
  const activity = live ? (w.lastTool ? `正在使用 ${w.lastTool}` : w.summary) : null;
  const report =
    w.tool?.result && !w.tool.result.isError ? agentReport(w.tool.result.text) || w.tool.notification?.result || (w.status === 'completed' ? lastWords(w.tool) : '') : '';
  const outcome = !live ? (w.error ?? (w.kind !== 'agent' || !report ? w.summary : null)) : null;

  return (
    <>
      <WindowHeader>
        <button className="-ml-1.5 flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-sunken hover:text-fg" title="返回列表" onClick={onBack}>
          <ChevronLeft size={16} />
        </button>
        <Avatar identity={w.identity ?? undefined} size={24} status={w.status} />
        <span className="ml-0.5 shrink-0 text-sm font-medium">{w.name}</span>
        {w.identity && w.role && <span className="min-w-0 truncate text-xs text-faint">{w.role}</span>}
      </WindowHeader>
      <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        <div>
          <div className="text-sm leading-snug font-medium break-words">{oneLine(w.title) || '（无任务标题）'}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
            <span className={STATUS[w.status].className}>{STATUS[w.status].label}</span>
            {facts.map((f) => (
              <span key={f} className="before:mr-1.5 before:text-faint before:content-['·']">
                {f}
              </span>
            ))}
          </div>
          {activity && <div className="mt-1 truncate text-xs text-faint" title={activity}>{oneLine(activity)}</div>}
          <WorkerActions worker={w} />
        </div>

        {w.prompt && (
          <Section label="任务说明" defaultOpen={!w.tool?.children.length}>
            <div className="scroll-thin max-h-56 overflow-y-auto rounded-lg bg-sunken/60 px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-muted dark:bg-bg/70">
              {w.prompt}
            </div>
          </Section>
        )}

        {w.tool && w.tool.children.length > 0 && (
          <Section label={`执行过程（${w.tool.children.filter((c) => c.kind === 'tool').length} 次工具调用）`} defaultOpen={live}>
            <div className="text-[0.8125rem]">
              <ItemList items={w.tool.children} running={live} />
            </div>
          </Section>
        )}

        {report && (
          <Section label="结果" defaultOpen>
            <Markdown text={report} className="rounded-lg bg-sunken/60 px-3 py-2 text-[0.8125rem] dark:bg-bg/70" />
          </Section>
        )}
        {outcome && <div className={`text-xs break-words ${w.status === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>{outcome}</div>}
      </div>
    </>
  );
}


function Section({ label, defaultOpen = false, children }: { label: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button className="flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-fg" onClick={() => setOpen(!open)}>
        <ChevronRight size={13} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
        {label}
      </button>
      {open && <div className="mt-1.5">{children}</div>}
    </div>
  );
}

const actionBtn =
  'flex h-6 items-center gap-1 rounded-md border border-line px-2 text-xs text-muted transition-colors hover:bg-sunken hover:text-fg disabled:opacity-50';

/** Stop a running task; hand a stopped or failed subagent's prompt back to the composer to send it out again. */
function WorkerActions({ worker: w }: { worker: Worker }) {
  const [stopping, setStopping] = useState(false);
  const [replying, setReplying] = useState(false);
  const canStop = isLive(w.status) && w.task !== null;
  const canRetry = !isLive(w.status) && w.kind === 'agent' && !!w.prompt && w.status !== 'completed';
  if (!canStop && !canRetry) return null;

  const stop = () => {
    setStopping(true);
    stopTask(w.task!.taskId);
    // The CLI answers with a task_notification; stop showing the spinner either way after a moment.
    setTimeout(() => setStopping(false), 4000);
  };
  const retry = () => {
    setReplying(true);
    const who = w.agentType ? `一个 ${w.agentType} 子智能体` : '一个子智能体';
    useStore.setState({ prefill: { text: `请在后台重新派${who}完成下面这个任务：\n\n${w.prompt}`, nonce: Date.now() } });
    setTimeout(() => setReplying(false), 1500);
  };

  return (
    <div className="mt-2 flex gap-1.5">
      {canStop && (
        <button className={actionBtn} title="停止这个任务：它不会再继续，也不再产生用量" disabled={stopping} onClick={stop}>
          {stopping ? <LoaderCircle size={12} className="animate-spin" /> : <Square size={11} />} 停止
        </button>
      )}
      {canRetry && (
        <button className={actionBtn} title="把这个任务的原始说明放回输入框，确认后重新派一个" onClick={retry}>
          {replying ? <CircleCheck size={12} className="text-accent" /> : <RotateCcw size={12} />} 重派
        </button>
      )}
    </div>
  );
}

const STATUS: Record<AgentTaskStatus, { label: string; className: string }> = {
  pending: { label: '等待中', className: 'text-muted' },
  running: { label: '进行中', className: 'text-accent-strong' },
  paused: { label: '已暂停', className: 'text-amber-700 dark:text-amber-400' },
  completed: { label: '已完成', className: 'text-green-600 dark:text-green-400' },
  failed: { label: '失败', className: 'text-red-600 dark:text-red-400' },
  stopped: { label: '已停止', className: 'text-muted' },
};
