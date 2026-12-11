import { useEffect, useReducer, useState } from 'react';
import { Ban, Bot, CircleCheck, CircleX, Layers, ListTree, LoaderCircle, Pause, RotateCcw, Square, Terminal } from 'lucide-react';
import type { AgentTask } from '../../../shared/protocol.ts';
import { duration, shortTokens } from '../lib/format.ts';
import { stopTask, useStore } from '../lib/store.ts';

/**
 * Claude Code runs subagents and backgrounded commands alongside the conversation; this panel lists them
 * with what each is doing, and stops one on request. It sits under the composer, above the permission
 * prompts, and shows nothing while there is nothing to report.
 */
export function TaskPanel() {
  const tasks = useStore((s) => s.tasks);
  const live = tasks.filter(isLive).length;
  const finished = tasks.length - live;
  useTick(live > 0);
  if (tasks.length === 0) return null;

  return (
    <details className="group overflow-hidden rounded-xl border border-line bg-panel shadow-card" open>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm transition-colors hover:bg-sunken/40">
        <ListTree size={15} className="shrink-0 text-muted" />
        <span className="font-medium">子智能体</span>
        <span className="text-xs text-muted">
          {live > 0 && `${live} 个进行中`}
          {live > 0 && finished > 0 && ' · '}
          {finished > 0 && `${finished} 个已结束`}
        </span>
        <span className="flex-1" />
        <span className="text-xs text-faint group-open:hidden">展开</span>
      </summary>
      <ul className="scroll-thin max-h-60 overflow-y-auto border-t border-line/80">
        {tasks.map((task) => (
          <TaskRow key={task.taskId} task={task} />
        ))}
      </ul>
    </details>
  );
}

/** Re-renders every second while `on`, so running tasks' elapsed time keeps counting. */
function useTick(on: boolean): void {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [on]);
}

function isLive(task: AgentTask): boolean {
  return task.status === 'pending' || task.status === 'running' || task.status === 'paused';
}

/** Rewrites a raw description into a single line. */
const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

const STATUS: Record<AgentTask['status'], { label: string; className: string }> = {
  pending: { label: '等待中', className: 'text-muted' },
  running: { label: '进行中', className: 'text-accent-strong' },
  paused: { label: '已暂停', className: 'text-amber-700 dark:text-amber-400' },
  completed: { label: '已完成', className: 'text-green-600 dark:text-green-400' },
  failed: { label: '失败', className: 'text-red-600 dark:text-red-400' },
  stopped: { label: '已停止', className: 'text-muted' },
};

function StatusIcon({ status }: { status: AgentTask['status'] }) {
  const className = `mt-0.5 shrink-0 ${STATUS[status].className}`;
  if (status === 'running') return <LoaderCircle size={15} className={`${className} animate-spin`} />;
  if (status === 'pending') return <LoaderCircle size={15} className={className} />;
  if (status === 'paused') return <Pause size={15} className={className} />;
  if (status === 'completed') return <CircleCheck size={15} className={className} />;
  if (status === 'failed') return <CircleX size={15} className={className} />;
  return <Ban size={15} className={className} />;
}

/** Icon for what kind of task it is; the label distinguishes subagents further. */
function kindIcon(task: AgentTask): typeof Bot {
  if (task.taskType.includes('agent')) return Bot;
  if (task.taskType.includes('bash') || task.taskType.includes('shell')) return Terminal;
  return Layers;
}

/** What a task is, under its description: a subagent's type, or the kind of background task. */
function kindLabel(task: AgentTask): string {
  if (task.agentType) return task.agentType;
  if (task.taskType.includes('bash') || task.taskType.includes('shell')) return '后台命令';
  if (task.taskType.includes('workflow')) return '工作流';
  if (task.taskType.includes('mcp')) return 'MCP 任务';
  return task.taskType;
}

function TaskRow({ task }: { task: AgentTask }) {
  const [stopping, setStopping] = useState(false);
  const [replying, setReplying] = useState(false);
  const alive = isLive(task);
  const status = STATUS[task.status];
  const Kind = kindIcon(task);
  const elapsed = (task.endedAt ?? Date.now()) - task.startedAt;
  const facts = [duration(elapsed), task.tokens > 0 ? `${shortTokens(task.tokens)} tokens` : '', task.toolUses > 0 ? `${task.toolUses} 次工具调用` : ''].filter(Boolean);
  // While running, what it's doing; once it ends, how it ended.
  const note = alive ? (task.lastTool ? `正在使用 ${task.lastTool}` : task.summary) : (task.summary ?? task.error);

  const stop = () => {
    setStopping(true);
    stopTask(task.taskId);
    // The CLI answers with a task_notification; stop showing the spinner either way after a moment.
    setTimeout(() => setStopping(false), 4000);
  };

  /** Hands the task's prompt back to the composer, so a stopped or failed task can be started again. */
  const reply = () => {
    setReplying(true);
    const who = task.agentType ? `一个 ${task.agentType} 子智能体` : '一个子智能体';
    const text = `请在后台重新派${who}完成下面这个任务：\n\n${task.prompt}`;
    useStore.setState({ prefill: { text, nonce: Date.now() } });
    setTimeout(() => setReplying(false), 1500);
  };

  return (
    <li className="flex items-start gap-2 border-b border-line/60 px-3 py-2 text-sm last:border-b-0">
      <StatusIcon status={task.status} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate" title={task.description}>
            {oneLine(task.description, 90) || '（无描述）'}
          </span>
          <span className={`shrink-0 text-xs ${status.className}`}>{status.label}</span>
          {task.depth > 1 && <span className="shrink-0 text-xs text-faint">第 {task.depth} 层</span>}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
          <Kind size={12} className="shrink-0" />
          <span className="shrink-0">{kindLabel(task)}</span>
          {!task.background && <span className="shrink-0 text-faint">· 前台</span>}
          {facts.length > 0 && <span className="shrink-0 text-faint">· {facts.join(' · ')}</span>}
        </div>
        {note && <div className="mt-0.5 truncate text-xs text-faint" title={note}>{oneLine(note, 120)}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {alive && (
          <button
            className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-xs text-muted transition-colors hover:bg-sunken hover:text-fg disabled:opacity-50"
            title="停止这个任务：它不会再继续，也不再产生用量"
            disabled={stopping}
            onClick={stop}
          >
            {stopping ? <LoaderCircle size={12} className="animate-spin" /> : <Square size={11} />} 停止
          </button>
        )}
        {!alive && task.prompt && task.status !== 'completed' && (
          <button
            className="flex h-6 items-center gap-1 rounded-md border border-line px-2 text-xs text-muted transition-colors hover:bg-sunken hover:text-fg"
            title="把这个任务的原始任务描述放回输入框，确认后重新派一个"
            onClick={reply}
          >
            {replying ? <CircleCheck size={12} className="text-accent" /> : <RotateCcw size={12} />} 重派
          </button>
        )}
      </div>
    </li>
  );
}
