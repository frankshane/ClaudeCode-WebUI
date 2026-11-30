# 消息跳转按钮

对话区右侧的四个跳转按钮：回到第一条消息、上一条消息、下一条消息、跳到最后。本文记录这个功能的行为、实现方式和完整代码。

- 加入时间：2026-11-20
- 涉及文件：`web/src/components/ScrollNav.tsx`（新）、`web/src/components/Transcript.tsx`、`web/src/components/ChatView.tsx`
- 只改了前端，`npm run build` 后刷新页面即可，不需要重启服务

---

## 1. 功能描述

### 1.1 四个按钮

四个独立的小圆按钮，竖着排成一列，垂直居中，紧挨在对话内容的右边。从上到下：

| 图标 | 按钮 | 作用 |
|---|---|---|
| ⇈ | 回到第一条消息 | 滚到最顶上 |
| ˄ | 上一条消息 | 跳到上一条消息的第一行 |
| ˅ | 下一条消息 | 跳到下一条消息的第一行；已经在最后一条里时跳到末尾 |
| ⇊ | 跳到最后 | 跳到全部对话的最后一行；Claude 正在输出时会继续跟随新内容 |

跳转后，目标消息的第一行停在可视区顶部，上方留 8px（和对话区本身的上边距一致）。

### 1.2 什么算"一条消息"

- 用户的一次提问（包括斜杠命令）算一条。
- Claude 对它的整段回复算一条：文字、思考过程、工具调用卡片、统计行合在一起。
- 用户和 Claude 的消息不区分，按顺序一条一条跳。
- 子智能体（Agent/Task 工具）内部的对话不单独算，它属于所在的那段回复。
- Claude 正在流式输出、还没写进记录的回复，如果是一段新回复的开头，也算一条。

### 1.3 "上一条""下一条"从哪条算起

以"正在看的那条消息"为准，前后各走一条：

1. 第一行正好停在可视区顶部的那条，算正在看的（每次跳转后就是这样）。
2. 否则（手动滚动停在别处），取屏幕上方三分之一处那条线所在的消息。一条只在顶部露出最后几行的消息不算。

例子：

| 当前位置 | 上一条 | 下一条 |
|---|---|---|
| 刚跳到第 K 条（第一行在顶部） | 第 K−1 条 | 第 K+1 条 |
| 停在第 N+2 条长回复的中间，看不到它的第一行 | 第 N+1 条 | 第 N+3 条 |
| 顶部露出第 N+1 条的结尾，第 N+2 条的第一行在屏幕上方三分之一内 | 第 N+1 条 | 第 N+3 条 |
| 顶部是第 N+1 条，第 N+2 条的第一行在屏幕下部 | 第 N 条 | 第 N+2 条 |
| 在最底部，最后一段回复占满屏幕 | 最后那次提问 | （已禁用） |
| 在第一条消息之前 / 之后已无消息 | 顶部 | 末尾 |

### 1.4 显示与禁用

- 对话内容不满一屏时，四个按钮都不显示。
- 在最顶上时，"回到第一条""上一条"变灰；在最底部时，"下一条""跳到最后"变灰。
- 跳转是瞬间完成的，没有滚动动画，和按 Home/End 一样。连续点"上一条""下一条"时每次都从新位置算，不会因为动画还没走完而原地踏步。

### 1.5 位置

- 按钮的左边缘离对话内容的右边缘约 24–28px（宽窗口里也一样，不会离对话很远）。
- 窗口窄到旁边放不下按钮时，按钮靠窗口右边（留 1rem），对话内容的右边距相应加大（最多 4rem），按钮不会压在消息上。
- 浅色和深色主题都用现有的颜色变量（`bg-panel`、`border-line`、`text-muted`），自动适配。

### 1.6 Claude 正在输出时

对话区本来有"贴底跟随"：在底部时新内容到达会自动滚到最下面，用户往上滚动后停止跟随。

- 往上跳之后，新输出不会把视图拉回底部。
- 点"跳到最后"后恢复跟随。

---

## 2. 实现方式

### 2.1 整体结构

```
Transcript.tsx                     ScrollNav.tsx                         ChatView.tsx
──────────────                     ─────────────                         ────────────
ItemList 给每条消息的第一项     →   点击时读取所有 [data-chat-record]   ←   把 ScrollNav 放在滚动区右侧，
包一层 data-chat-record 的 div      元素的位置，算出跳转目标并滚动          传入滚动容器 ref 和贴底标志 ref；
DraftView 开始新回复时也带标记                                            内容列右边距给按钮让位
```

消息起点用 DOM 属性标记，不在 JS 里维护一份位置表。点击时现量现算，所以工具卡片展开或收起、图片加载、流式输出导致的高度变化都不影响准确性。

### 2.2 标记消息起点（Transcript.tsx）

- `ItemList` 增加 `records` 属性，只有主对话的列表打开它，子智能体内部的嵌套列表不打开。
- `recordStart()` 判断一项是不是一条消息的开头：提问项（`user`、`command`）一定是；其他项如果是第一项，或者紧跟在提问后面，就是一段回复的开头。
- 是开头的项外面包一层 `<div data-chat-record="user|claude">`，其余项照常渲染。外层 `space-y-3` 的间距作用在这层 div 上，所以布局不变。
- 有两种项当前不显示：正在进行的这一轮的轮尾栏，以及本地斜杠命令的统计行。原来它们在 `ItemView` / `ResultLine` 里返回 `null`，现在挪到 `ItemList` 里用 `isHidden()` 统一过滤掉。这样它们既不会成为一个空的消息起点，也不会多出一段间距。
- `draftStartsRecord()` 判断流式输出中的草稿是否开始了一段新回复（前面最后一个可见项是提问），是的话 `DraftView` 的根元素带上 `data-chat-record="claude"`。

### 2.3 计算跳转目标（ScrollNav.tsx）

- `messageStarts(el)`：把每个 `[data-chat-record]` 元素的位置换算成"让它停在顶部所需的 scrollTop"，即元素在内容中的纵坐标减去 8px。
- `reading(el, starts)`：找出正在看的那条消息的序号（规则见 1.3）。先找第一行离当前 scrollTop 不超过 4px 的那条；找不到就取 scrollTop + 可视高度/3 这条线以上最后一个起点。在第一条之前返回 −1。
- `jump(where)`：
  - first → `scrollTop = 0`
  - last → `scrollTop = 最大值`
  - prev / next → 目标序号 = `reading() ∓ 1`；小于 0 时到顶部，超出最后一条时到末尾，否则到该消息的起点。
  - 直接给 `scrollTop` 赋值，不用 `behavior: 'smooth'`。

为什么用"上方三分之一"而不是"顶部那条线"：只看顶部那条线时，如果屏幕顶上只露出上一条消息的最后几行、下面大半屏是新的一条，按"上一条"会跳过眼前这条，用户会觉得跳多了。为什么还要先判断"第一行正好在顶部"：跳到一条很短的消息（比如一句提问）后，三分之一那条线已经落在下一条里，不先判断的话再按"下一条"会跳过一条。

### 2.4 按钮的显示与禁用状态

`useEffect` 里对滚动容器做两件事：

- 监听 `scroll` 事件。
- 用 `ResizeObserver` 观察滚动容器本身（窗口大小变化）和内容列（内容变高）。

两种情况都用 `requestAnimationFrame` 合并成每帧最多测一次，算出三个布尔值 `overflow`、`atTop`、`atBottom`。值不变时返回原对象，避免无谓的重新渲染。

### 2.5 与"贴底跟随"的配合

ChatView 里的 `stick` 标志控制贴底：内容变化时，`stick` 为真就滚到底；`onScroll` 根据离底部是否小于 80px 更新它。

问题在于：给 `scrollTop` 赋值后，`scroll` 事件要到下一帧才触发。如果这中间正好来了一段流式输出，`stick` 还是旧值（真），视图会被立刻拉回底部，跳转就白做了。

所以 `jump()` 在设置 `scrollTop` 后立刻同步更新 `stick.current`：只有落在底部时才为真。下一帧的 `onScroll` 会再按 80px 的规则修正一次。

### 2.6 位置计算

对话内容列宽 46rem，居中；按钮宽 2rem。

- **按钮的 right**：`max(1rem, 50% - 25.25rem)`
  - 内容列右边缘离对话区右边缘 `50% - 23rem`，按钮再往外 0.25rem、自身宽 2rem，所以按钮右边缘离对话区右边缘 `50% - 23rem - 0.25rem - 2rem = 50% - 25.25rem`。
  - 不能小于 1rem（离窗口边、滚动条留点距离）。对话区宽度小于 52.5rem 时取 1rem。
- **内容列的右内边距**：`clamp(1.25rem, 27rem - 50cqw, 4rem)`
  - 按钮被挤到窗口边时占据离右边缘 1rem–3rem 的位置，文字要再留 1rem，即文字右边缘离对话区右边缘至少 4rem。
  - 内容列自身右边缘离对话区右边缘 `50cqw - 23rem`（`cqw` 是外层 `@container` 的宽度），所以需要的内边距是 `4rem - (50cqw - 23rem) = 27rem - 50cqw`。
  - 最小 1.25rem（原来的 `px-5`），最大 4rem（内容列已占满宽度时）。
  - 这个内边距随宽度连续变化，跨过阈值时布局不会突然跳一下。它不管按钮是否显示都加上，否则"加内边距 → 内容变高 → 出现滚动 → 显示按钮"可能来回切换。

两个值都定义在 `ScrollNav.tsx`（`RIGHT`、`CLEAR_OF_NAV`），后者导出给 ChatView 用，改尺寸只需改一处。

### 2.7 修改过程

第一版和现在有两处不同，都是按使用反馈改的：

1. 第一版"上一条"在一条长消息中间时先回到这条消息自己的开头，再按才到前一条。实际使用时，停在第 N+2 条中间按"上一条"只回到了第 N+2 条开头，不符合预期；"下一条"在下一条的开头已经出现在屏幕上部时，也只是把它挪到顶部。改成 1.3 节的"正在看的那条消息"规则。
2. 第一版四个按钮在一个竖长条里，贴着窗口右边缘。改成四个独立的圆按钮，位置紧挨对话内容。

---

## 3. 代码

### 3.1 `web/src/components/ScrollNav.tsx`（新文件，完整）

```tsx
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
```

### 3.2 `web/src/components/Transcript.tsx`（改动部分）

`ItemList` 标记消息起点，并统一过滤不显示的项：

```tsx
/**
 * `records`: wrap the first item of each message (a prompt, or the reply that follows it) in a
 * `data-chat-record` element for the chat's jump buttons. Only the main thread does, not a subagent's.
 */
export function ItemList(props: { items: Item[]; running: boolean; editable?: boolean; records?: boolean }) {
  const { items, running, editable = false, records = false } = props;
  const shown = items.filter((item) => !isHidden(item, running));
  return (
    <div className="space-y-3">
      {shown.map((item, n) => {
        const role = records ? recordStart(shown, n) : null;
        return role ? (
          <div key={item.key} data-chat-record={role}>
            <ItemView item={item} running={running} editable={editable} />
          </div>
        ) : (
          <ItemView key={item.key} item={item} running={running} editable={editable} />
        );
      })}
    </div>
  );
}

const isPrompt = (item: Item) => item.kind === 'user' || item.kind === 'command';

/** 'user' at a prompt, 'claude' at the first item after one (or at the very top), null inside a message. */
function recordStart(items: Item[], n: number): 'user' | 'claude' | null {
  if (isPrompt(items[n])) return 'user';
  return n === 0 || isPrompt(items[n - 1]) ? 'claude' : null;
}

/** Whether a streaming draft below `items` begins a new reply, rather than continuing the last one. */
export function draftStartsRecord(items: Item[], running: boolean): boolean {
  const last = items.findLast((item) => !isHidden(item, running));
  return !last || isPrompt(last);
}

/** Items that draw nothing right now; left out so they neither add a gap nor start a message. */
function isHidden(item: Item, running: boolean): boolean {
  // The last turn may still be streaming; its footer waits until it's done.
  if (item.kind === 'turn-end') return item.open && running;
  // Local slash commands (/context, /usage…) answer instantly; a footer is just noise.
  if (item.kind === 'result') {
    const e = item.entry as any;
    return e.subtype === 'success' && !e.is_error && !!e.local_command;
  }
  return false;
}
```

`ItemView` 和 `ResultLine` 里原来对应的两处 `return null` 删掉了（判断已经在 `isHidden` 里）：

```diff
     case 'turn-end':
-      // The last turn may still be streaming; its footer waits until it's done.
-      if (item.open && running) return null;
       return (
```

```diff
   const ok = e.subtype === 'success' && !e.is_error;
-  // Local slash commands (/context, /usage…) answer instantly; a footer is just noise.
-  if (ok && e.local_command) return null;
   const tokens = turnTokens(e.usage);
```

`DraftView` 开始新回复时带上标记：

```tsx
/** `record`: the draft begins a new reply, so it marks a message start (see ItemList). */
export function DraftView({ draft, record = false }: { draft: Draft; record?: boolean }) {
  const blocks = draft.blocks.slice(draft.consumed).filter(Boolean);
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-3" data-chat-record={record ? 'claude' : undefined}>
      {/* …原有内容不变… */}
```

### 3.3 `web/src/components/ChatView.tsx`（改动部分）

导入：

```tsx
import { CLEAR_OF_NAV, ScrollNav } from './ScrollNav.tsx';
import { DraftView, draftStartsRecord, ItemList } from './Transcript.tsx';
```

原有的贴底逻辑（未改动，`ScrollNav` 会读写其中的 `stick`）：

```tsx
  // Stick to the bottom while the user hasn't scrolled up.
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, draft, pending]);
```

滚动区外面加了一层 `@container relative` 的容器，用来放按钮、给 `cqw` 提供参照；内容列加右内边距，主列表打开 `records`，草稿传入 `record`：

```tsx
      <div className="@container relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          className="scroll-thin flex-1 overflow-y-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {/* In narrow windows the jump buttons don't fit beside the column, so it makes room on its right. */}
          <div className="mx-auto max-w-[46rem] space-y-3 px-5 pt-2 pb-6" style={{ paddingRight: CLEAR_OF_NAV }}>
            {loading && entries.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
                <LoaderCircle size={16} className="animate-spin" /> 正在加载会话…
              </div>
            ) : (
              <ItemList items={items} running={running} editable={!!view.sessionId} records />
            )}
            {draft && <DraftView draft={draft} record={draftStartsRecord(items, running)} />}
            {live && running && pending.length === 0 && <StatusLine live={live} todo={todo} />}
          </div>
        </div>
        <ScrollNav scroller={scroller} stick={stick} />
      </div>
```

---

## 4. 测试

在一个 40 条消息的历史会话里用浏览器实测（Playwright，可视区高 574px）：

- 每次跳转后，可视区顶部正好是目标消息的第一行；按钮在顶部、底部的禁用状态正确；对话不满一屏时按钮隐藏。
- 停在一条 1327px 高的长回复中间（看不到它的第一行）：上一条 → 前一条，下一条 → 后一条。
- 下一条消息的第一行在屏幕顶部往下 100px 处：下一条 → 再下一条，上一条 → 前一条。
- 下一条消息的第一行在屏幕 70% 处：下一条 → 它本身。
- 从顶部连点 8 次"下一条"依次到第 1–8 条，再连点 8 次"上一条"依次回到第 7–0 条。
- 从最底部连点 3 次"上一条"：最后那次提问、再往前两条。
- 窗口宽 1200、1600px 时按钮离内容 28px，900px 时 24px，都不重叠；浅色、深色主题都检查过；控制台无报错或警告。
- `npm run typecheck`、`npm run build` 通过。

没有实际测过：Claude 正在流式输出时的跳转（需要真的发消息），只按 2.5 节的分析处理了。
