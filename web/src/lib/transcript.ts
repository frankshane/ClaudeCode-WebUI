import type { TranscriptEntry } from '../../../shared/protocol.ts';
import { collectChanges, type TurnChanges } from './changes.ts';

export interface ToolResult {
  text: string;
  isError: boolean;
  images: number;
  /** The tool's structured output, slimmed by the server (file patches, subagent totals); absent in old transcripts. */
  structured?: Record<string, any>;
}

export interface ToolItem {
  id: string;
  name: string;
  input: any;
  result?: ToolResult;
  /** Transcript of the subagent this tool spawned (Agent/Task). */
  children: Item[];
  /** How a background subagent ended, from the notification Claude Code sent back when it did. */
  notification?: TaskNotification;
}

export interface TaskNotification {
  toolUseId: string | null;
  /** completed / failed / killed… as Claude Code wrote it. */
  status: string;
  summary: string;
  /** The subagent's report. */
  result: string;
  tokens: number | null;
  toolUses: number | null;
  durationMs: number | null;
}

export interface UserFile {
  name: string;
  chars: number;
}

/** What a finished turn's footer offers: its reply to copy and where to fork. */
export interface TurnInfo {
  /** The assistant's text in this turn, blocks joined by blank lines ('' when it only ran tools). */
  text: string;
  /** uuid of the turn's last message; a fork keeps everything up to and including it. */
  forkPoint: string | null;
  /** ISO time of the turn's last assistant message, i.e. when its output finished; null if unknown. */
  time: string | null;
  /** Files the turn wrote or edited, and paths it mentioned that it may have generated. */
  changes: TurnChanges;
}

export type Item =
  /** forkPoint (user / command): uuid of the last message before this prompt (null = it's the first). at: when it was sent. */
  | {
      kind: 'user';
      key: string;
      text: string;
      /** data: URLs of attached images ('' when the transcript only kept a placeholder). */
      images: string[];
      files: UserFile[];
      forkPoint: string | null;
      at?: string;
    }
  | { kind: 'command'; key: string; name: string; args: string; forkPoint: string | null; at?: string }
  | { kind: 'command-output'; key: string; text: string }
  /** at: ISO timestamp of the assistant message the block came from. */
  | { kind: 'text'; key: string; text: string; at?: string }
  | { kind: 'thinking'; key: string; text: string; at?: string }
  | { kind: 'tool'; key: string; tool: ToolItem; at?: string }
  | { kind: 'result'; key: string; entry: TranscriptEntry; turn?: TurnInfo }
  /** Footer of a turn that has no result line (sessions restored from disk keep none). open = the last turn, maybe still running. */
  | { kind: 'turn-end'; key: string; turn: TurnInfo; open: boolean }
  | { kind: 'notice'; key: string; text: string; tone: 'muted' | 'warning' | 'error' };

const TOOL_USE_TYPES = new Set(['tool_use', 'server_tool_use', 'mcp_tool_use']);
const TOOL_RESULT_TYPES = new Set(['tool_result', 'web_search_tool_result', 'mcp_tool_result']);

/**
 * Turns raw transcript entries into render items. Messages carrying a
 * parent_tool_use_id belong to a subagent and are nested under that tool.
 */
export function buildItems(entries: TranscriptEntry[]): Item[] {
  const buckets = new Map<string | null, TranscriptEntry[]>();
  for (const e of entries) {
    const parent = e.parent_tool_use_id ?? null;
    let list = buckets.get(parent);
    if (!list) buckets.set(parent, (list = []));
    list.push(e);
  }

  const tools = new Map<string, ToolItem>();
  /** uuid of the main thread's last message, where the final turn's fork point lies. */
  let lastMainMessage: string | null = null;
  const build = (list: TranscriptEntry[], nested: boolean, prefix: string): Item[] => {
    const items: Item[] = [];
    let lastMessage: string | null = null;
    list.forEach((e, i) => {
      const key = e.uuid ?? `${prefix}${i}`;
      const forkPoint = lastMessage;
      if ((e.type === 'user' || e.type === 'assistant') && e.uuid) lastMessage = e.uuid;
      if (e.type === 'assistant') {
        const content = e.message?.content;
        const at = typeof e.timestamp === 'string' ? e.timestamp : undefined;
        if (typeof content === 'string') {
          if (content.trim()) items.push({ kind: 'text', key, text: content, at });
          return;
        }
        (content ?? []).forEach((b: any, j: number) => {
          const k = `${key}:${j}`;
          if (b.type === 'text' && b.text?.trim()) items.push({ kind: 'text', key: k, text: b.text, at });
          else if (b.type === 'thinking' && b.thinking?.trim()) items.push({ kind: 'thinking', key: k, text: b.thinking, at });
          else if (TOOL_USE_TYPES.has(b.type)) {
            const tool: ToolItem = { id: b.id, name: b.name, input: b.input ?? {}, children: [] };
            tools.set(b.id, tool);
            items.push({ kind: 'tool', key: b.id, tool, at });
          }
        });
        if (e.error && typeof e.error === 'string') items.push({ kind: 'notice', key: `${key}:err`, text: `API 错误：${e.error}`, tone: 'error' });
      } else if (e.type === 'user') {
        const content = e.message?.content;
        const at = typeof e.timestamp === 'string' ? e.timestamp : undefined;
        const note = taskNotification(typeof content === 'string' ? content : (content ?? []).map((b: any) => (b.type === 'text' ? (b.text ?? '') : '')).join(''));
        if (note) {
          // A background subagent reporting back: its report belongs to its Agent call, and the turn goes on.
          const tool = note.toolUseId ? tools.get(note.toolUseId) : undefined;
          if (tool) tool.notification = note;
          if (!nested) items.push({ kind: 'notice', key, text: noticeText(note, tool), tone: note.status === 'failed' ? 'warning' : 'muted' });
          return;
        }
        if (typeof content === 'string') {
          if (!nested) items.push(...userTextItems(content, key, !!e.isSynthetic, [], forkPoint, at));
          return;
        }
        const texts: string[] = [];
        const images: string[] = [];
        for (const b of content ?? []) {
          if (TOOL_RESULT_TYPES.has(b.type)) {
            const tool = tools.get(b.tool_use_id);
            if (tool) tool.result = toolResult(b, e.tool_use_result);
          } else if (b.type === 'text') texts.push(b.text ?? '');
          else if (b.type === 'image') {
            images.push(b.source?.type === 'base64' ? `data:${b.source.media_type};base64,${b.source.data}` : '');
          }
        }
        if (!nested && (texts.length || images.length)) items.push(...userTextItems(texts.join('\n'), key, !!e.isSynthetic, images, forkPoint, at));
      } else if (e.type === 'result') {
        if (!nested) items.push({ kind: 'result', key, entry: e });
      } else if (e.type === 'system') {
        const item = systemItem(e, key);
        if (item) items.push(item);
      }
    });
    if (!nested) lastMainMessage = lastMessage;
    return items;
  };

  const main = build(buckets.get(null) ?? [], false, 'm');
  // Buckets appear in transcript order, so a subagent's own tools exist before its children are built.
  for (const [parent, list] of buckets) {
    if (parent === null) continue;
    const tool = tools.get(parent);
    if (tool) tool.children = build(list, true, `${parent}:`);
  }
  return addTurnFooters(main, lastMainMessage);
}

/**
 * Splits the main thread into turns (a prompt and everything up to the next one) and gives each turn
 * that produced output a footer: its result line when there is one, else a turn-end item.
 * A turn ends just before the next prompt, so that prompt's forkPoint is the turn's last message.
 */
function addTurnFooters(items: Item[], lastMessage: string | null): Item[] {
  const out: Item[] = [];
  let turn: {
    key: string;
    texts: string[];
    output: boolean;
    result: number | null;
    at: string | null;
    /** When the turn's prompt was sent, else when its first output arrived. */
    started: string | null;
    items: Item[];
  } | null = null;
  /** `next`: when the following prompt was sent, which bounds when this turn's files can have changed. */
  const close = (forkPoint: string | null, open: boolean, next: string | null) => {
    if (!turn?.output) return;
    const changes = collectChanges(turn.items, epoch(turn.started), epoch(next));
    const info: TurnInfo = { text: turn.texts.join('\n\n'), forkPoint, time: turn.at, changes };
    const result = turn.result === null ? null : out[turn.result];
    if (result?.kind === 'result') out[turn.result!] = { ...result, turn: info };
    else out.push({ kind: 'turn-end', key: `${turn.key}:end`, turn: info, open });
  };
  for (const item of items) {
    if (item.kind === 'user' || item.kind === 'command') {
      close(item.forkPoint, false, item.at ?? null);
      turn = { key: item.key, texts: [], output: false, result: null, at: null, started: item.at ?? null, items: [] };
    } else if (turn) {
      turn.items.push(item);
      if (item.kind === 'text') turn.texts.push(item.text);
      if (item.kind === 'text' || item.kind === 'thinking' || item.kind === 'tool') {
        turn.output = true;
        if (item.at) turn.at = item.at;
        turn.started ??= item.at ?? null;
      }
      if (item.kind === 'result') turn.result = out.length;
    }
    out.push(item);
  }
  close(lastMessage, true, null);
  return out;
}

function epoch(iso: string | null | undefined): number | null {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A background subagent's final message, from its own transcript: its tool result is only the launch receipt,
 * and the report it sends back reaches the model as a notification, not as part of the tool call. For when that
 * notification isn't in the transcript: a live session doesn't stream it, only the saved file has it.
 */
export function lastWords(tool: ToolItem): string {
  const last = tool.children.findLast((c) => c.kind === 'text');
  return last?.kind === 'text' ? last.text : '';
}

/** Parses the `<task-notification>` message Claude Code adds to the conversation when a background task ends. */
function taskNotification(text: string): TaskNotification | null {
  const body = text.trim().match(/^<task-notification>([\s\S]*)<\/task-notification>$/)?.[1];
  if (body === undefined) return null;
  const tag = (name: string) => body.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? '';
  const num = (name: string) => {
    const n = Number(tag(name));
    return tag(name) && Number.isFinite(n) ? n : null;
  };
  return {
    toolUseId: tag('tool-use-id') || null,
    status: tag('status'),
    summary: tag('summary'),
    result: tag('result'),
    tokens: num('subagent_tokens'),
    toolUses: num('tool_uses'),
    durationMs: num('duration_ms'),
  };
}

function noticeText(note: TaskNotification, tool: ToolItem | undefined): string {
  const what = typeof tool?.input?.description === 'string' && tool.input.description ? `「${tool.input.description}」` : '';
  const how = note.status === 'completed' ? '已完成' : note.status === 'failed' ? '失败了' : note.status === 'killed' || note.status === 'stopped' ? '已停止' : note.status;
  return tool ? `后台子智能体${what}${how}` : note.summary || `后台任务${how}`;
}

function toolResult(block: any, structured: unknown): ToolResult {
  const content = block.content;
  let images = 0;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .map((c: any) => {
        if (c.type === 'text') return c.text;
        if (c.type === 'image') images++;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  } else if (content != null) text = JSON.stringify(content, null, 2);
  const slim = structured && typeof structured === 'object' && !Array.isArray(structured) ? (structured as Record<string, any>) : undefined;
  return { text, isError: !!block.is_error, images, ...(slim ? { structured: slim } : {}) };
}

/** Classifies a user text: real prompt, slash-command echo, command output, or noise to hide. */
/** How the server wraps a text-file attachment (see buildContent in server/src/live.ts). */
const ATTACHMENT_RE = /<attachment filename="([^"]*)">\n([\s\S]*?)\n<\/attachment>\n?/g;

function userTextItems(raw: string, key: string, synthetic: boolean, images: string[], forkPoint: string | null, at?: string): Item[] {
  const files: UserFile[] = [];
  const text = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(ATTACHMENT_RE, (_, name: string, body: string) => {
      files.push({ name, chars: body.length });
      return '';
    })
    .trim();
  if (!text && !images.length && !files.length) return [];
  if (text.startsWith('<local-command-caveat>')) return [];
  const cmd = text.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (cmd) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? '';
    return [{ kind: 'command', key, name: cmd[1].trim(), args: args.trim(), forkPoint, at }];
  }
  const out = text.match(/^<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>$/);
  if (out) {
    const body = stripAnsi(out[2]).trim();
    return body ? [{ kind: 'command-output', key, text: body }] : [];
  }
  if (/^\[Request interrupted by user/.test(text)) return [{ kind: 'notice', key, text: '已中断', tone: 'muted' }];
  if (synthetic) return [];
  // A prompt typed as "/name args" (live echo; on disk it's stored in the <command-name> form above).
  const slash = !images.length && !files.length && text.match(/^\/([\w:.-]+)(?:\s+([\s\S]*))?$/);
  if (slash) return [{ kind: 'command', key, name: slash[1], args: slash[2]?.trim() ?? '', forkPoint, at }];
  return [{ kind: 'user', key, text, images, files, forkPoint, at }];
}

function systemItem(e: any, key: string): Item | null {
  switch (e.subtype) {
    case 'compact_boundary':
      return { kind: 'notice', key, text: '— 上下文已压缩 —', tone: 'muted' };
    case 'local_command_output': {
      // Live, the CLI streams this output as assistant markdown; render the restored copy the same way.
      const text = stripAnsi(String(e.content ?? '')).trim();
      return text ? { kind: 'text', key, text } : null;
    }
    case 'informational':
      return e.content ? { kind: 'notice', key, text: e.content, tone: e.level === 'warning' ? 'warning' : 'muted' } : null;
    case 'notification':
      return e.text
        ? { kind: 'notice', key, text: e.text, tone: e.priority === 'high' || e.priority === 'immediate' ? 'warning' : 'muted' }
        : null;
    case 'api_retry': {
      const status = e.error_status ? `（${e.error_status}）` : '';
      const wait = Math.round((e.retry_delay_ms ?? 0) / 1000);
      return { kind: 'notice', key, text: `API 请求失败${status}，${wait} 秒后重试（第 ${e.attempt}/${e.max_retries} 次）`, tone: 'warning' };
    }
    case 'permission_denied':
      return { kind: 'notice', key, text: `已自动拒绝 ${e.tool_name}：${e.message}`, tone: 'warning' };
    case 'model_refusal_fallback':
    case 'model_refusal_no_fallback':
      return e.content ? { kind: 'notice', key, text: e.content, tone: 'warning' } : null;
    default:
      return null;
  }
}

export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}
