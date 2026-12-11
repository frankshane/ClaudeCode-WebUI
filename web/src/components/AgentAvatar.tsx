import { createContext, useContext } from 'react';
import { Ban, Check, LoaderCircle, Pause, Terminal, X } from 'lucide-react';
import type { AgentTaskStatus } from '../../../shared/protocol.ts';
import type { Identity } from '../lib/crew.ts';

/** Nicknames of the chat's subagents by tool call id, so the transcript's Agent cards can show them too. */
export const CrewContext = createContext<ReadonlyMap<string, Identity>>(new Map());

export function useIdentity(toolId: string): Identity | undefined {
  return useContext(CrewContext).get(toolId);
}

/** A person in a collar and tie: the "staff" the conversation hands work to. Drawn on lucide's 24px grid. */
export function StaffIcon({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="7" r="3.6" />
      <path d="M4.5 21v-1.2c0-3.3 2.5-5.8 5.6-5.8h3.8c3.1 0 5.6 2.5 5.6 5.8V21" />
      <path d="m9.9 14 2.1 2.3 2.1-2.3" />
      <path d="M12 16.3l-1.3 3.3L12 21.3l1.3-1.7Z" fill="currentColor" strokeWidth={1.2} />
    </svg>
  );
}

/**
 * A subagent's round avatar in its color (a terminal for background commands, which have no nickname), with an
 * optional status badge at its lower right.
 */
export function Avatar({ identity, size = 28, status }: { identity?: Identity; size?: number; status?: AgentTaskStatus }) {
  const color = identity?.color;
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center rounded-full border ${color ? '' : 'border-line bg-sunken text-muted'}`}
      style={{
        width: size,
        height: size,
        ...(color && {
          color,
          backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`,
          borderColor: `color-mix(in srgb, ${color} 35%, transparent)`,
        }),
      }}
      title={identity ? `${identity.name}（${identity.zh}）` : undefined}
    >
      {identity ? <StaffIcon size={Math.round(size * 0.6)} /> : <Terminal size={Math.round(size * 0.5)} />}
      {status && <StatusBadge status={status} />}
    </span>
  );
}

const BADGE: Record<AgentTaskStatus, string> = {
  pending: 'bg-panel text-muted',
  running: 'bg-panel text-accent-strong',
  paused: 'bg-amber-500 text-white',
  completed: 'bg-green-600 text-white dark:bg-green-500',
  failed: 'bg-red-600 text-white dark:bg-red-500',
  stopped: 'bg-faint text-white',
};

function StatusBadge({ status }: { status: AgentTaskStatus }) {
  const icon =
    status === 'running' || status === 'pending' ? (
      <LoaderCircle size={10} strokeWidth={3} className={status === 'running' ? 'animate-spin' : ''} />
    ) : status === 'completed' ? (
      <Check size={8} strokeWidth={4} />
    ) : status === 'failed' ? (
      <X size={8} strokeWidth={4} />
    ) : status === 'paused' ? (
      <Pause size={7} strokeWidth={4} />
    ) : (
      <Ban size={8} strokeWidth={3.5} />
    );
  return (
    <span className={`absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full ring-2 ring-panel ${BADGE[status]}`}>
      {icon}
    </span>
  );
}
