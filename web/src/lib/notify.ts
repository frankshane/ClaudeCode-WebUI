import { create } from 'zustand';
import type { LiveInfo, TranscriptEntry } from '../../../shared/protocol.ts';
import { baseName, sessionTitle } from './format.ts';
import { openSession, useStore } from './store.ts';

/**
 * Tells the user when Claude finishes a turn or stops to ask for approval: a system notification, an optional
 * chime, and the tab title. Every client hears every live session's status changes (the server broadcasts
 * them), so this covers sessions running in the background too. Nothing fires for the session on screen
 * while the page has focus; nothing fires at all once the page is closed (there's no service worker).
 */

const KEY = 'ccwebui.notify';
const BASE_TITLE = 'Claude Code';

type Permission = NotificationPermission | 'unsupported';

interface NotifyState {
  /** System notifications (they also need the browser's permission). */
  desktop: boolean;
  sound: boolean;
  permission: Permission;
}

function readPermission(): Permission {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

function loadPrefs(): Pick<NotifyState, 'desktop' | 'sound'> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { desktop: saved.desktop !== false, sound: saved.sound === true };
  } catch {
    return { desktop: true, sound: false };
  }
}

export const useNotify = create<NotifyState>(() => ({ ...loadPrefs(), permission: readPermission() }));

function savePrefs(patch: Partial<Pick<NotifyState, 'desktop' | 'sound'>>): void {
  useNotify.setState(patch);
  const { desktop, sound } = useNotify.getState();
  localStorage.setItem(KEY, JSON.stringify({ desktop, sound }));
}

/** Re-reads the permission, which the user can change in the browser's site settings at any time. */
export function refreshPermission(): void {
  useNotify.setState({ permission: readPermission() });
}

async function requestPermission(): Promise<void> {
  if (readPermission() !== 'default') return refreshPermission();
  try {
    await Notification.requestPermission();
  } catch {
    // Old Safari only takes the callback form; the permission is re-read below either way.
  }
  refreshPermission();
}

export function setDesktop(on: boolean): void {
  savePrefs({ desktop: on });
  if (on) void requestPermission();
}

export function setSound(on: boolean): void {
  savePrefs({ sound: on });
  // Plays a sample; being inside the click also lets the browser start audio for later chimes.
  if (on) chime('done');
}

/**
 * Called from a user gesture (sending a message): browsers only show the permission prompt, and only let
 * audio start, in response to one. Asks once, the first time it matters.
 */
export function primeNotifications(): void {
  const { desktop, sound } = useNotify.getState();
  if (desktop && readPermission() === 'default') void requestPermission();
  if (sound) unlockAudio();
}

// ---- watching live sessions ----

type Kind = 'done' | 'waiting';

/** A turn finished while the page wasn't being looked at; the title says so until it is. */
let unseen = false;
let started = false;

/** The page is on screen and has focus. */
function attended(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

export function initNotifications(): void {
  if (started) return;
  started = true;
  useStore.subscribe((state, prev) => {
    if (state.lives === prev.lives) return;
    for (const live of Object.values(state.lives)) {
      const was = prev.lives[live.liveId]?.status;
      if ((was === 'running' || was === 'waiting') && live.status === 'idle') notify('done', live);
      else if (live.status === 'waiting' && was !== 'waiting') notify('waiting', live);
    }
    updateTitle();
  });
  const onAttention = () => {
    if (!attended()) return;
    unseen = false;
    updateTitle();
    refreshPermission();
  };
  window.addEventListener('focus', onAttention);
  document.addEventListener('visibilitychange', onAttention);
  updateTitle();
}

function notify(kind: Kind, live: LiveInfo): void {
  const onScreen = useStore.getState().view?.liveId === live.liveId;
  if (attended() && onScreen) return;
  if (kind === 'done' && !attended()) unseen = true;
  const { desktop, sound, permission } = useNotify.getState();
  if (desktop && permission === 'granted') showNotification(kind, live, onScreen);
  if (sound) chime(kind);
}

function updateTitle(): void {
  const lives = Object.values(useStore.getState().lives);
  const state = lives.some((l) => l.status === 'waiting')
    ? '● 等待确认'
    : unseen
      ? '✓ 已完成'
      : lives.some((l) => l.status === 'running')
        ? '运行中…'
        : null;
  document.title = state ? `${state} · ${BASE_TITLE}` : BASE_TITLE;
}

function showNotification(kind: Kind, live: LiveInfo, onScreen: boolean): void {
  const s = useStore.getState();
  const info = s.sessions?.find((x) => x.sessionId === live.sessionId);
  const name = info ? sessionTitle(info) : onScreen ? firstPrompt(s.entries) : null;
  // Only the session on screen has its transcript and pending requests here; for the others, the name has to do.
  const detail = onScreen ? (kind === 'done' ? replySnippet(s.entries) : requestLabel(s.pending[0]?.toolName)) : null;
  const failed = kind === 'done' && onScreen && lastResultFailed(s.entries);
  const title = kind === 'waiting' ? 'Claude 需要你确认' : failed ? 'Claude 这一轮出错了' : 'Claude 已完成';
  const body = [`${baseName(live.cwd)} / ${name ?? '新会话'}`, detail].filter(Boolean).join('\n');
  try {
    // One per session: a newer one replaces an older one still on screen.
    const n = new Notification(title, { body, tag: live.sessionId });
    n.onclick = () => {
      window.focus();
      n.close();
      if (useStore.getState().view?.sessionId !== live.sessionId) openSession(live.cwd, live.sessionId);
    };
  } catch {
    // e.g. the permission was withdrawn a moment ago.
  }
}

function oneLine(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function textOf(entry: TranscriptEntry): string {
  const content = entry.message?.content;
  if (typeof content === 'string') return content;
  return (Array.isArray(content) ? content : [])
    .filter((b: any) => b.type === 'text')
    .map((b: any) => b.text ?? '')
    .join('\n');
}

/** The start of the last thing the main thread wrote. */
function replySnippet(entries: TranscriptEntry[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === 'user' && !e.parent_tool_use_id && typeof e.message?.content === 'string') return null;
    if (e.type !== 'assistant' || e.parent_tool_use_id) continue;
    const text = textOf(e);
    if (text.trim()) return oneLine(text);
  }
  return null;
}

function firstPrompt(entries: TranscriptEntry[]): string | null {
  const e = entries.find((x) => x.type === 'user' && !x.parent_tool_use_id && textOf(x).trim());
  return e ? oneLine(textOf(e), 40) : null;
}

function lastResultFailed(entries: TranscriptEntry[]): boolean {
  const r = entries.findLast((e) => e.type === 'result');
  return !!r && ((r as any).subtype !== 'success' || !!(r as any).is_error);
}

function requestLabel(toolName: string | undefined): string | null {
  if (!toolName) return null;
  if (toolName === 'AskUserQuestion') return '有问题需要你回答';
  if (toolName === 'ExitPlanMode') return '计划等待你批准';
  return `请求使用 ${toolName}`;
}

// ---- chime ----

let audio: AudioContext | null = null;

function unlockAudio(): AudioContext | null {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    return audio;
  } catch {
    return null;
  }
}

/** Two soft sine notes: rising when done, a repeated higher note when waiting for approval. */
function chime(kind: Kind): void {
  const ctx = unlockAudio();
  if (!ctx) return;
  const notes = kind === 'done' ? [659.25, 987.77] : [880, 880];
  const start = ctx.currentTime + 0.02;
  notes.forEach((freq, i) => {
    const t = start + i * 0.16;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.45);
  });
}
