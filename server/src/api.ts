import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { deleteSession, forkSession, listSessions, renameSession, tagSession } from '@anthropic-ai/claude-agent-sdk';
import { matchFiles } from './files.ts';
import { loadTranscript } from './history.ts';
import { openFile, statFiles } from './open.ts';
import type { LiveManager } from './live.ts';
import { cancelPick, pickFolder, type PickPurpose } from './picker.ts';
import { claudeCodeVersion, installPlugin, pluginCatalog, setPluginEnabled, uninstallPlugin, updateMarketplaces } from './plugins.ts';
import { searchSessions } from './search.ts';
import { chooseSettingsPath, readEnvSettings, writeEnvSettings } from './settings.ts';
import { SETTINGS_ENV_KEYS, type Meta, type PluginActionResult, type SettingsEnv, type SettingsSaveResult } from '../../shared/protocol.ts';

export function createApi(manager: LiveManager, version: string): Hono {
  const api = new Hono();
  const ccVersion = claudeCodeVersion();

  api.get('/meta', async (c) =>
    c.json<Meta>({ version, claudeCodeVersion: await ccVersion, home: homedir(), platform: process.platform }),
  );

  /** Sessions of one project (`dir`), or of every project when `dir` is omitted; newest first. */
  api.get('/sessions', async (c) => {
    const dir = c.req.query('dir') || undefined;
    const limit = Number(c.req.query('limit') ?? 1000);
    const offset = Number(c.req.query('offset') ?? 0);
    const sessions = await listSessions({ dir, limit, offset, includeProgrammatic: true });
    return c.json(sessions.filter((s) => s.cwd));
  });

  /**
   * A saved session's transcript, in the shape a live session's snapshot carries. Lets the UI show a session
   * without starting Claude Code for it; the process only starts once there's something to send.
   */
  api.get('/sessions/:id/transcript', async (c) => {
    return c.json(await loadTranscript(c.req.param('id'), c.req.query('dir') ?? ''));
  });

  api.post('/sessions/:id/rename', async (c) => {
    const { dir, title } = await c.req.json<{ dir: string; title: string }>();
    if (!title?.trim()) return c.json({ error: '标题不能为空' }, 400);
    await renameSession(c.req.param('id'), title.trim(), { dir });
    return c.json({ ok: true });
  });

  api.post('/sessions/:id/tag', async (c) => {
    const { dir, tag } = await c.req.json<{ dir: string; tag: string | null }>();
    await tagSession(c.req.param('id'), tag?.trim() || null, { dir });
    return c.json({ ok: true });
  });

  api.post('/sessions/:id/fork', async (c) => {
    const { dir, upToMessageId, title } = await c.req.json<{ dir: string; upToMessageId?: string; title?: string }>();
    const result = await forkSession(c.req.param('id'), { dir, upToMessageId, title });
    return c.json(result);
  });

  api.delete('/sessions/:id', async (c) => {
    const id = c.req.param('id');
    // Stop the process first so it can't recreate the file mid-delete.
    await manager.stopSession(id);
    await deleteSession(id, { dir: c.req.query('dir') });
    return c.json({ ok: true });
  });

  /** The gateway / model entries of Claude Code's user settings (settings.json → env). */
  api.get('/settings/env', async (c) => c.json(await readEnvSettings()));

  /** Changes which settings file is edited (remembered until changed again); null = the default. */
  api.post('/settings/path', async (c) => {
    const { path } = await c.req.json<{ path: string | null }>();
    try {
      await chooseSettingsPath(path);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
    return c.json(await readEnvSettings());
  });

  /**
   * Saves them, then restarts Claude Code processes so they pick the change up (a process only reads the file
   * at startup): idle ones close now and start again with the next message, busy ones once their work is done.
   */
  api.post('/settings/env', async (c) => {
    const { values } = await c.req.json<{ values: Partial<SettingsEnv> }>();
    const clean: Partial<SettingsEnv> = {};
    for (const key of SETTINGS_ENV_KEYS) {
      const v = values?.[key];
      if (typeof v === 'string') clean[key] = v;
    }
    // Only the file the sessions read is worth restarting them for.
    const applies = await writeEnvSettings(clean);
    return c.json<SettingsSaveResult>(applies ? { applies, ...manager.restartAll() } : { applies, closed: [], busy: 0 });
  });

  /** Full-text search; across every project when `dir` is omitted. */
  api.get('/search', async (c) => {
    return c.json(await searchSessions(c.req.query('dir') || undefined, c.req.query('q') ?? ''));
  });

  /** Installed plugins plus what the configured marketplaces offer. */
  api.get('/plugins', async (c) => c.json(await pluginCatalog()));

  /** Enables or disables a plugin in the user's settings; live sessions pick it up via reloadPlugins. */
  api.post('/plugins/toggle', async (c) => {
    const { id, enabled } = await c.req.json<{ id: string; enabled: boolean }>();
    await setPluginEnabled(id, enabled);
    return c.json(await pluginCatalog());
  });

  api.post('/plugins/install', async (c) => {
    const { id, acceptCommand } = await c.req.json<{ id: string; acceptCommand?: string }>();
    const result = await installPlugin(id, acceptCommand);
    return c.json<PluginActionResult>({ ...result, catalog: await pluginCatalog() });
  });

  api.post('/plugins/uninstall', async (c) => {
    const { id, scope } = await c.req.json<{ id: string; scope?: string }>();
    const result = await uninstallPlugin(id, scope);
    return c.json<PluginActionResult>({ ...result, catalog: await pluginCatalog() });
  });

  /** Refreshes marketplace catalogs from their sources (GitHub etc.). */
  api.post('/plugins/marketplaces/update', async (c) => {
    const result = await updateMarketplaces();
    return c.json<PluginActionResult>({ ...result, catalog: await pluginCatalog() });
  });

  /** `@` mention completion. */
  api.get('/files', async (c) => {
    const cwd = c.req.query('cwd');
    if (!cwd) return c.json({ error: 'cwd is required' }, 400);
    return c.json(await matchFiles(cwd, c.req.query('q') ?? ''));
  });

  api.get('/lives', (c) => c.json(manager.list()));

  /** Validates a directory the user typed in, expanding a leading `~`. */
  api.get('/fs/dir', async (c) => {
    const raw = (c.req.query('path') ?? '').trim();
    if (!raw) return c.json({ ok: false, error: '路径为空' });
    const expanded = raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\') ? homedir() + raw.slice(1) : raw;
    const path = resolve(expanded);
    try {
      const s = await stat(path);
      return s.isDirectory() ? c.json({ ok: true, path }) : c.json({ ok: false, error: '不是目录' });
    } catch {
      return c.json({ ok: false, error: '目录不存在' });
    }
  });

  /**
   * Which of the paths a turn mentioned are files on disk, resolved against `bases` when relative; the UI keeps
   * the ones modified during the turn to list them under the reply.
   */
  api.post('/fs/stat', async (c) => {
    const { bases, paths, since } = await c.req.json<{ bases?: string[]; paths?: string[]; since?: number }>();
    return c.json(await statFiles(Array.isArray(bases) ? bases : [], Array.isArray(paths) ? paths : [], typeof since === 'number' ? since : undefined));
  });

  /** Opens a file with its default app, or (`reveal`) shows it in Explorer / Finder. */
  api.post('/fs/open', async (c) => {
    const { path, reveal } = await c.req.json<{ path: string; reveal?: boolean }>();
    return c.json(await openFile(path, reveal === true));
  });

  /** Shows the OS folder dialog; the request stays open until the user picks, cancels, or DELETE closes it. */
  api.post('/fs/pick', async (c) => {
    const { id, near, purpose } = await c.req.json<{ id: string; near?: string; purpose?: PickPurpose }>();
    return c.json(await pickFolder(id, near || undefined, purpose === 'settings' ? 'settings' : 'project'));
  });

  api.delete('/fs/pick/:id', (c) => {
    cancelPick(c.req.param('id'));
    return c.json({ ok: true });
  });

  return api;
}
