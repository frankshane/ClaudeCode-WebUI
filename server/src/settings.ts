import { chmod, copyFile, mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { SETTINGS_ENV_KEYS, type SettingsEnv, type SettingsEnvState } from '../../shared/protocol.ts';

/**
 * Reads and writes the gateway / model `env` entries of Claude Code's user settings file. Everything else in
 * the file (other settings, other env entries) is left as it was. A Claude Code process reads the file when it
 * starts, so a change applies to processes started afterwards.
 *
 * Which file is edited can be changed in the dialog; the choice is remembered in ~/.ccwebui/config.json until
 * changed again, so it survives restarts and holds for every browser.
 */

const CONFIG_FILE = join(homedir(), '.ccwebui', 'config.json');

/** Claude Code's user settings on this machine: the file the sessions this server starts will read. */
export function defaultSettingsPath(): string {
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json');
}

async function readConfig(): Promise<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function writeConfig(config: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(CONFIG_FILE), { recursive: true });
  await writeFile(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

/** The settings file being edited: the remembered choice, else the default. */
export async function settingsPath(): Promise<string> {
  const chosen = (await readConfig()).settingsPath;
  return typeof chosen === 'string' && chosen ? chosen : defaultSettingsPath();
}

/** The same file, following symlinks where the files exist. */
async function sameFile(a: string, b: string): Promise<boolean> {
  const real = (p: string) => realpath(p).catch(() => resolve(p));
  const [x, y] = await Promise.all([real(a), real(b)]);
  return process.platform === 'win32' || process.platform === 'darwin' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/**
 * Remembers which settings file to edit. `input` may name the file itself (any *.json) or the folder holding
 * settings.json, with a leading ~ for the home folder; null goes back to the default. The folder must exist;
 * the file may not yet (saving creates it), but if it does it must be valid JSON.
 */
export async function chooseSettingsPath(input: string | null): Promise<void> {
  const config = await readConfig();
  const raw = input?.trim() ?? '';
  if (!raw) {
    delete config.settingsPath;
    return writeConfig(config);
  }
  const expanded = raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\') ? homedir() + raw.slice(1) : raw;
  let path = resolve(expanded);
  const info = await stat(path).catch(() => null);
  if (info?.isDirectory()) path = join(path, 'settings.json');
  else if (!/\.json$/i.test(path)) {
    throw new Error(info ? '请填写 settings.json 文件的完整路径，或者它所在的文件夹' : `找不到这个文件夹：${path}`);
  }
  else if (!(await stat(dirname(path)).then((d) => d.isDirectory(), () => false))) throw new Error(`文件夹不存在：${dirname(path)}`);
  await readSettings(path); // refuses a file that isn't valid JSON
  // Picking the default spot is the same as not choosing: it keeps following CLAUDE_CONFIG_DIR.
  if (await sameFile(path, defaultSettingsPath())) delete config.settingsPath;
  else config.settingsPath = path;
  await writeConfig(config);
}

/** The parsed file; {} when it doesn't exist yet. Throws on invalid JSON rather than letting a save clobber it. */
async function readSettings(path: string): Promise<Record<string, any>> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
  if (!raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${path} 不是有效的 JSON，请先手动修好：${err instanceof Error ? err.message : err}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${path} 的内容不是一个 JSON 对象`);
  return parsed as Record<string, any>;
}

/** The values from the chosen file. A file that can't be read still reports where it is, so it can be changed. */
export async function readEnvSettings(): Promise<SettingsEnvState> {
  const path = await settingsPath();
  const defaultPath = defaultSettingsPath();
  const applies = await sameFile(path, defaultPath);
  const values = Object.fromEntries(SETTINGS_ENV_KEYS.map((k) => [k, ''])) as SettingsEnv;
  let env: unknown;
  try {
    env = (await readSettings(path)).env;
  } catch (err) {
    return { path, defaultPath, custom: !applies, applies, values, error: err instanceof Error ? err.message : String(err) };
  }
  for (const key of SETTINGS_ENV_KEYS) {
    const v = env && typeof env === 'object' ? (env as Record<string, unknown>)[key] : undefined;
    values[key] = typeof v === 'string' ? v : v == null ? '' : String(v);
  }
  return { path, defaultPath, custom: !applies, applies, values };
}

/**
 * Sets the given entries in `env` (trimmed; an empty value removes the entry). The previous file is copied to
 * <name>.ccwebui-backup, and the new one is written to a temp file and renamed over it, so a crash mid-write
 * can't leave a half-written settings file behind. Returns whether it's the file the sessions read.
 */
export async function writeEnvSettings(values: Partial<SettingsEnv>): Promise<boolean> {
  const chosen = await settingsPath();
  // A symlinked settings file (dotfiles kept elsewhere) is updated where it really lives, keeping the link.
  const path = await realpath(chosen).catch(() => chosen);
  const settings = await readSettings(path);
  const env: Record<string, unknown> =
    settings.env && typeof settings.env === 'object' && !Array.isArray(settings.env) ? { ...settings.env } : {};
  for (const key of SETTINGS_ENV_KEYS) {
    const value = values[key];
    if (typeof value !== 'string') continue;
    if (value.trim()) env[key] = value.trim();
    else delete env[key];
  }
  settings.env = env;
  await copyFile(path, `${path}.ccwebui-backup`).catch(() => {});
  // Keep the file's permissions; a new file (it holds a token) is readable by its owner only.
  const mode = await stat(path).then((s) => s.mode & 0o777, () => 0o600);
  const tmp = `${path}.ccwebui-${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode });
  await chmod(tmp, mode); // writeFile's mode is filtered through the umask
  await rename(tmp, path);
  return sameFile(chosen, defaultSettingsPath());
}
