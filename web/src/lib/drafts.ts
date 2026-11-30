import type { Attachment } from '../../../shared/protocol.ts';

/**
 * Unsent composer text, kept per chat in localStorage so a reload, or a trip to another chat and back,
 * doesn't lose it. Attachments are kept per chat too, but only in memory: images would eat the storage quota.
 */

const KEY = 'ccwebui.drafts';
/** Drafts kept, newest first; older ones are dropped. */
const MAX_DRAFTS = 50;
/** Longer text isn't stored (localStorage holds ~5M characters for the whole site). */
const MAX_CHARS = 200_000;

type Stored = Record<string, { text: string; at: number }>;

function read(): Stored {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function loadDraft(key: string | null): string {
  if (!key) return '';
  const text = read()[key]?.text;
  return typeof text === 'string' ? text : '';
}

/** Stores the text under `key`, or forgets it when it's blank (sent or cleared). */
export function saveDraft(key: string | null, text: string): void {
  if (!key) return;
  const all = read();
  if (text.trim() && text.length <= MAX_CHARS) all[key] = { text, at: Date.now() };
  else if (key in all) delete all[key];
  else return;
  const kept = Object.entries(all)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_DRAFTS);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Quota exceeded: the draft just isn't kept.
  }
}

const attachmentDrafts = new Map<string, Attachment[]>();

export function loadAttachments(key: string | null): Attachment[] {
  return (key && attachmentDrafts.get(key)) || [];
}

export function saveAttachments(key: string | null, list: Attachment[]): void {
  if (!key) return;
  if (list.length) attachmentDrafts.set(key, list);
  else attachmentDrafts.delete(key);
}
