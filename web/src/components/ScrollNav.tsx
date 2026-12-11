import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronsDown, ChevronsUp, ChevronUp } from 'lucide-react';

/**
 * The jump buttons beside the conversation: first message, previous message, next message, the very end.
 * A message is a prompt or the whole reply that follows it; the transcript marks where each one starts
 * with `data-chat-record` (see ItemList). Jumps are instant, like Home/End, so repeated clicks step evenly.
 */

/** Room left above a message's first line when it's jumped to (the transcript's own top padding). */
const MARGIN = 8;
/** Sub-pixel slack: a message start this close to the top of the view counts as being there. */
const SLOP = 4;

/**
 * The buttons (2rem wide) sit 0.25rem outside the right edge of the 46rem transcript column, or 1rem from
 * the edge of the view when there's no room beside it. The percentage is of the conversation's width.
 */
const RIGHT = 'max(1rem, 50% - 25.25rem)';
/**
 * Right padding for the transcript column so its text clears the buttons: the usual 1.25rem while they fit
 * beside the column, growing to keep the text 4rem from the view's edge (1rem past the pinned buttons) once
 * they don't. The column's own edge is 50cqw - 23rem from the view's edge, so it needs 4rem minus that.
 */
export const CLEAR_OF_NAV = 'clamp(1.25rem, 27rem - 50cqw, 4rem)';

interface Edges {
  /** The transcript is taller than the view; otherwise there is nowhere to jump and the buttons hide. */
  overflow: boolean;
  atTop: boolean;
  atBottom: boolean;
}

export function ScrollNav(props: {
  scroller: RefObject<HTMLDivElement | null>;
  /** The chat's stick-to-bottom flag, set here so streaming output can't pull the view back after a jump up. */
  stick: RefObject<boolean>;
}) {
  const { scroller, stick } = props;
  const [edges, setEdges] = useState<Edges>({ overflow: false, atTop: true, atBottom: true });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const room = el.scrollHeight - el.clientHeight;
      const next = { overflow: room > 1, atTop: el.scrollTop <= 1, atBottom: room - el.scrollTop <= 2 };
      setEdges((s) => (s.overflow === next.overflow && s.atTop === next.atTop && s.atBottom === next.atBottom ? s : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    el.addEventListener('scroll', schedule, { passive: true });
    // The view resizing, or the transcript growing (streaming, a card opening), moves the edges too.
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    measure();
    return () => {
      el.removeEventListener('scroll', schedule);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [scroller]);

  const jump = (where: 'first' | 'prev' | 'next' | 'last') => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    let top: number;
    if (where === 'first') top = 0;
    else if (where === 'last') top = max;
    else {
      const starts = messageStarts(el);
      const target = reading(el, starts) + (where === 'prev' ? -1 : 1);
      // Before the first message: the very top; past the last one: its end.
      top = target < 0 ? 0 : target >= starts.length ? max : starts[target];
    }
    el.scrollTop = top;
    // The scroll event that recomputes this lands a frame later; output streaming in before then would
    // otherwise snap the view straight back to the bottom.
    stick.current = max - el.scrollTop < 2;
  };

  if (!edges.overflow) return null;
  return (
    <nav aria-label="消息跳转" className="absolute top-1/2 z-10 flex -translate-y-1/2 flex-col gap-2" style={{ right: RIGHT }}>
      <NavButton label="回到第一条消息" disabled={edges.atTop} onClick={() => jump('first')}>
        <ChevronsUp size={16} />
      </NavButton>
      <NavButton label="上一条消息" disabled={edges.atTop} onClick={() => jump('prev')}>
        <ChevronUp size={16} />
      </NavButton>
      <NavButton label="下一条消息" disabled={edges.atBottom} onClick={() => jump('next')}>
        <ChevronDown size={16} />
      </NavButton>
      <NavButton label="跳到最后" disabled={edges.atBottom} onClick={() => jump('last')}>
        <ChevronsDown size={16} />
      </NavButton>
    </nav>
  );
}

/** Scroll positions that put each message's first line at the top of the view, in order. */
function messageStarts(el: HTMLElement): number[] {
  const origin = el.getBoundingClientRect().top - el.scrollTop;
  return Array.from(el.querySelectorAll('[data-chat-record]'), (m) => m.getBoundingClientRect().top - origin - MARGIN);
}

/**
 * Index of the message being read, which previous/next step away from: the one whose first line is at the
 * top of the view (where a jump leaves it), else the one crossing a line a third of the way down, so a
 * message only showing its last few lines at the top doesn't count. -1 above the first message.
 */
function reading(el: HTMLElement, starts: number[]): number {
  const at = el.scrollTop;
  const exact = starts.findIndex((t) => Math.abs(t - at) <= SLOP);
  if (exact >= 0) return exact;
  const line = at + el.clientHeight / 3;
  return starts.findLastIndex((t) => t <= line);
}

function NavButton(props: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-panel text-muted shadow-card transition-colors hover:bg-sunken hover:text-fg disabled:pointer-events-none disabled:opacity-40"
    >
      {props.children}
    </button>
  );
}
