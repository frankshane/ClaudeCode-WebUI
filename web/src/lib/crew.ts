/**
 * Nicknames for subagents, taken from the Avengers films, each with its own avatar color. A subagent keeps its
 * nickname for good: the pick depends only on its tool call id and on the subagents sent out before it, so
 * reloading or reopening the session gives everyone the same name again.
 */

export interface Identity {
  /** Nickname shown in the UI: the character's English name. */
  name: string;
  /** Chinese name, for the avatar's tooltip. */
  zh: string;
  /** Avatar color (any CSS color); the avatar tints its background from it. */
  color: string;
}

/** Twelve hues that read on both the light and the dark theme. */
const C = {
  red: '#e5484d',
  orange: '#f0701f',
  gold: '#c9930c',
  lime: '#5e9e1a',
  green: '#2f9e5e',
  teal: '#119e8f',
  sky: '#0b95d6',
  blue: '#3e75e8',
  indigo: '#6366f1',
  violet: '#8e4ec6',
  pink: '#d6409f',
  brown: '#b07a50',
} as const;
const HUES = Object.keys(C).length;

/** Each character's color loosely follows their look; every hue is shared by two or three of them. */
const ROSTER: ReadonlyArray<readonly [string, string, string]> = [
  ['钢铁侠', 'Iron Man', C.red],
  ['美国队长', 'Captain America', C.blue],
  ['雷神', 'Thor', C.sky],
  ['绿巨人', 'Hulk', C.green],
  ['黑寡妇', 'Black Widow', C.pink],
  ['鹰眼', 'Hawkeye', C.violet],
  ['蜘蛛侠', 'Spider-Man', C.red],
  ['奇异博士', 'Doctor Strange', C.orange],
  ['黑豹', 'Black Panther', C.violet],
  ['惊奇队长', 'Captain Marvel', C.gold],
  ['蚁人', 'Ant-Man', C.brown],
  ['黄蜂女', 'Wasp', C.gold],
  ['猩红女巫', 'Scarlet Witch', C.pink],
  ['幻视', 'Vision', C.teal],
  ['猎鹰', 'Falcon', C.sky],
  ['冬兵', 'Winter Soldier', C.indigo],
  ['战争机器', 'War Machine', C.indigo],
  ['星爵', 'Star-Lord', C.orange],
  ['卡魔拉', 'Gamora', C.lime],
  ['火箭浣熊', 'Rocket', C.brown],
  ['格鲁特', 'Groot', C.lime],
  ['螳螂女', 'Mantis', C.green],
  ['星云', 'Nebula', C.blue],
  ['德拉克斯', 'Drax', C.teal],
  ['洛基', 'Loki', C.green],
  ['女武神', 'Valkyrie', C.sky],
  ['奥克耶', 'Okoye', C.red],
  ['舒里', 'Shuri', C.violet],
  ['王', 'Wong', C.gold],
  ['尼克·弗瑞', 'Nick Fury', C.indigo],
];

/**
 * Nicknames for `ids`, given in the order the subagents were sent out. Each starts from a spot in the roster
 * picked by hashing its id and takes the first name not yet used — skipping colors already used too, until all
 * twelve are taken — so the first twelve subagents of a conversation all look different. Past the roster's end,
 * names come round again with a number ("Iron Man 2").
 */
export function assignIdentities(ids: string[]): Map<string, Identity> {
  const out = new Map<string, Identity>();
  const names = new Map<string, number>();
  const colors = new Set<string>();
  for (const id of ids) {
    const start = hash(id) % ROSTER.length;
    let pick: readonly [string, string, string] | null = null;
    for (let k = 0; k < ROSTER.length && !pick; k++) {
      const c = ROSTER[(start + k) % ROSTER.length];
      if (names.has(c[0])) continue;
      if (colors.size < HUES && colors.has(c[2])) continue;
      pick = c;
    }
    pick ??= ROSTER[start];
    const [zh, en, color] = pick;
    const n = (names.get(zh) ?? 0) + 1;
    names.set(zh, n);
    colors.add(color);
    out.set(id, { name: n > 1 ? `${en} ${n}` : en, zh: n > 1 ? `${zh} ${n}` : zh, color });
  }
  return out;
}

/** FNV-1a: a small, stable string hash. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
