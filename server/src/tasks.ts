import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentTask, AgentTaskStatus } from '../../shared/protocol.ts';

/** Finished tasks kept for the panel after they end, newest first. */
const KEEP_FINISHED = 30;

const LIVE: ReadonlySet<AgentTaskStatus> = new Set(['pending', 'running', 'paused']);

export function isLive(task: AgentTask): boolean {
  return LIVE.has(task.status);
}

/**
 * Folds the CLI's task messages into one row per task. Ambient/housekeeping tasks (skip_transcript,
 * live-update watchers) are dropped: they aren't work the user started and can't usefully be stopped.
 */
export class TaskTracker {
  private readonly tasks = new Map<string, AgentTask>();

  /** Applies one SDK message; returns true when the task list changed. */
  apply(msg: SDKMessage): boolean {
    if (msg.type !== 'system') return false;
    switch (msg.subtype) {
      case 'task_started': {
        if (msg.skip_transcript || msg.ambient) return false;
        const known = this.tasks.get(msg.task_id);
        this.tasks.set(msg.task_id, {
          taskId: msg.task_id,
          toolUseId: msg.tool_use_id ?? known?.toolUseId ?? null,
          taskType: msg.task_type ?? known?.taskType ?? 'task',
          agentType: msg.subagent_type ?? known?.agentType ?? null,
          description: msg.description || known?.description || '',
          prompt: msg.prompt ?? known?.prompt ?? null,
          status: 'running',
          background: msg.is_backgrounded ?? known?.background ?? false,
          depth: msg.spawn_depth ?? known?.depth ?? 1,
          startedAt: known?.startedAt ?? Date.now(),
          endedAt: null,
          tokens: known?.tokens ?? 0,
          toolUses: known?.toolUses ?? 0,
          lastTool: known?.lastTool ?? null,
          summary: known?.summary ?? null,
          error: null,
        });
        this.prune();
        return true;
      }
      case 'task_progress': {
        const t = this.tasks.get(msg.task_id);
        if (!t) return false;
        t.tokens = msg.usage.total_tokens;
        t.toolUses = msg.usage.tool_uses;
        if (msg.last_tool_name) t.lastTool = msg.last_tool_name;
        if (msg.summary) t.summary = msg.summary;
        if (msg.description) t.description = msg.description;
        if (msg.subagent_type) t.agentType = msg.subagent_type;
        return true;
      }
      case 'task_updated': {
        const t = this.tasks.get(msg.task_id);
        if (!t) return false;
        const p = msg.patch;
        if (p.status) t.status = p.status === 'killed' ? 'stopped' : p.status;
        if (p.description) t.description = p.description;
        // patch.end_time is not a plain epoch timestamp (a stopped task came out minutes long); time it here.
        if (p.error) t.error = p.error;
        if (p.is_backgrounded !== undefined) t.background = p.is_backgrounded;
        if (!isLive(t)) t.endedAt ??= Date.now();
        return true;
      }
      case 'task_notification': {
        const t = this.tasks.get(msg.task_id);
        if (!t) return false;
        t.status = msg.status;
        t.endedAt ??= Date.now();
        if (msg.summary) t.summary = msg.summary;
        if (msg.usage) {
          t.tokens = msg.usage.total_tokens;
          t.toolUses = msg.usage.tool_uses;
        }
        this.prune();
        return true;
      }
      case 'background_tasks_changed': {
        // The authoritative live set: anything we think is live but isn't listed has ended without a
        // notification we saw (e.g. one sent before we subscribed).
        const listed = new Set(msg.tasks.map((t) => t.task_id));
        let changed = false;
        for (const t of this.tasks.values()) {
          if (t.background && isLive(t) && !listed.has(t.taskId)) {
            t.status = 'completed';
            t.endedAt ??= Date.now();
            changed = true;
          }
        }
        return changed;
      }
      default:
        return false;
    }
  }

  /** Marks every task still live as stopped (the CLI process went away). */
  endAll(): boolean {
    let changed = false;
    for (const t of this.tasks.values()) {
      if (!isLive(t)) continue;
      t.status = 'stopped';
      t.endedAt ??= Date.now();
      changed = true;
    }
    return changed;
  }

  has(taskId: string): boolean {
    const t = this.tasks.get(taskId);
    return !!t && isLive(t);
  }

  /** Live tasks first, each group newest first. */
  list(): AgentTask[] {
    return [...this.tasks.values()]
      .map((t) => ({ ...t }))
      .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.startedAt - a.startedAt);
  }

  private prune(): void {
    const finished = [...this.tasks.values()].filter((t) => !isLive(t)).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
    for (const t of finished.slice(KEEP_FINISHED)) this.tasks.delete(t.taskId);
  }
}
