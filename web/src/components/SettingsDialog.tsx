import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, FileCog, FolderOpen, Link2, Link2Off, LoaderCircle, Settings, X } from 'lucide-react';
import type { PickFolderResult, SettingsEnv, SettingsEnvKey, SettingsEnvState, SettingsSaveResult } from '../../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { afterSettingsSaved, closeSettings } from '../lib/store.ts';

/**
 * Edits the gateway and model entries of Claude Code's user settings (settings.json → env): the API address and
 * token, and which model id each alias (Fable / Haiku / Opus / Sonnet) maps to, with its display name.
 */

const FAMILIES = [
  { label: 'Fable', key: 'FABLE' },
  { label: 'Haiku', key: 'HAIKU' },
  { label: 'Opus', key: 'OPUS' },
  { label: 'Sonnet', key: 'SONNET' },
] as const;
type Family = (typeof FAMILIES)[number]['key'];

const modelKey = (f: Family) => `ANTHROPIC_DEFAULT_${f}_MODEL` as SettingsEnvKey;
const nameKey = (f: Family) => `ANTHROPIC_DEFAULT_${f}_MODEL_NAME` as SettingsEnvKey;

const inputCls =
  'h-9 w-full min-w-0 rounded-lg border border-line bg-bg px-2.5 font-mono text-[0.8125rem] transition-shadow outline-none placeholder:font-sans placeholder:text-muted/70 focus:border-accent/60 focus:ring-3 focus:ring-accent/12';

export function SettingsDialog() {
  const [loaded, setLoaded] = useState<SettingsEnvState | null>(null);
  const [values, setValues] = useState<SettingsEnv | null>(null);
  /** What saving would write if nothing were edited: the file as loaded, with following names filled in. */
  const [baseline, setBaseline] = useState<SettingsEnv | null>(null);
  /** Display names still following their model id (see the *_MODEL_NAME rule). */
  const [linked, setLinked] = useState<Record<Family, boolean>>({ FABLE: true, HAIKU: true, OPUS: true, SONNET: true });
  const [showToken, setShowToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  /** Shows a freshly read file (on opening, or after switching to another one). */
  const show = (state: SettingsEnvState) => {
    setLoaded(state);
    setSaved(null);
    if (state.error) {
      setValues(null);
      setBaseline(null);
      setError(`读取设置失败：${state.error}`);
      return;
    }
    setError(null);
    setValues(state.values);
    // A name that's empty or equal to its model id follows it; anything else was set on purpose.
    const v = state.values;
    const follows = (f: Family) => !v[nameKey(f)] || v[nameKey(f)] === v[modelKey(f)];
    const initial = { FABLE: follows('FABLE'), HAIKU: follows('HAIKU'), OPUS: follows('OPUS'), SONNET: follows('SONNET') };
    setLinked(initial);
    setBaseline(trimAll(withFollowingNames(v, initial)));
  };

  useEffect(() => {
    api<SettingsEnvState>('/settings/env').then(show, (err) => setError(`读取设置失败：${err instanceof Error ? err.message : err}`));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeSettings();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);


  const set = (key: SettingsEnvKey, value: string) => {
    setValues((v) => (v ? { ...v, [key]: value } : v));
    setSaved(null);
  };

  const baseUrl = values?.ANTHROPIC_BASE_URL.trim() ?? '';
  const urlError = baseUrl && !/^https?:\/\/[^\s/]+/i.test(baseUrl) ? 'API 地址要以 http:// 或 https:// 开头' : null;
  const next = values ? trimAll(withFollowingNames(values, linked)) : null;
  const dirty = !!baseline && !!next && Object.keys(next).some((k) => next[k as SettingsEnvKey] !== baseline[k as SettingsEnvKey]);

  const save = async () => {
    if (!next || urlError) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api<SettingsSaveResult>('/settings/env', { method: 'POST', body: { values: next } });
      setBaseline(next);
      setValues(next);
      afterSettingsSaved(result.closed);
      setSaved(savedMessage(result));
    } catch (err) {
      setError(`保存失败：${err instanceof Error ? err.message : err}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/25 px-4 py-[8vh] backdrop-blur-[2px]" onMouseDown={closeSettings}>
      <div
        className="pop-in pop-in-down w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-panel shadow-pop"
        role="dialog"
        aria-label="Claude Code 设置"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <Settings size={18} className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Claude Code 设置</div>
            <div className="mt-0.5 text-xs text-muted">编辑 Claude Code 设置文件里 env 的这几项，文件里的其他内容保持不变</div>
          </div>
          <button className="rounded-md p-1 text-muted transition-colors hover:bg-sunken hover:text-fg" title="关闭（Esc）" onClick={closeSettings}>
            <X size={17} />
          </button>
        </div>

        {loaded && <SettingsFile state={loaded} locked={dirty} onChanged={show} />}

        {!values ? (
          <div className="flex items-center justify-center gap-2 px-5 py-12 text-sm text-muted">
            {error ? <span className="text-red-600 dark:text-red-400">{error}</span> : <><LoaderCircle size={16} className="animate-spin" /> 正在读取…</>}
          </div>
        ) : (
          <div className="space-y-6 px-5 py-5">
            <section className="space-y-3">
              <h3 className="text-xs font-medium tracking-wide text-muted">连接</h3>
              <Field label="API 地址" envKey="ANTHROPIC_BASE_URL" error={urlError}>
                <input
                  className={inputCls}
                  placeholder="留空 = 使用 Anthropic 官方地址"
                  spellCheck={false}
                  value={values.ANTHROPIC_BASE_URL}
                  onChange={(e) => set('ANTHROPIC_BASE_URL', e.target.value)}
                />
              </Field>
              <Field label="认证令牌" envKey="ANTHROPIC_AUTH_TOKEN">
                <div className="relative">
                  <input
                    className={`${inputCls} pr-9`}
                    type={showToken ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="留空 = 不设置"
                    value={values.ANTHROPIC_AUTH_TOKEN}
                    onChange={(e) => set('ANTHROPIC_AUTH_TOKEN', e.target.value)}
                  />
                  <button
                    className="absolute top-1/2 right-1.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-colors hover:bg-sunken hover:text-fg"
                    title={showToken ? '隐藏' : '显示'}
                    onClick={() => setShowToken(!showToken)}
                  >
                    {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </Field>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-medium tracking-wide text-muted">模型映射</h3>
              <div className="grid grid-cols-[4rem_1fr_1fr_1.75rem] items-center gap-x-2 gap-y-2">
                <span />
                <span className="text-xs text-muted">模型 ID</span>
                <span className="text-xs text-muted">显示名称</span>
                <span />
                {FAMILIES.map(({ label, key }) => {
                  const model = values[modelKey(key)];
                  const follows = linked[key];
                  return (
                    <ModelRow
                      key={key}
                      label={label}
                      family={key}
                      model={model}
                      name={follows ? model : values[nameKey(key)]}
                      follows={follows}
                      onModel={(v) => set(modelKey(key), v)}
                      onName={(v) => {
                        set(nameKey(key), v);
                        setLinked((l) => ({ ...l, [key]: false }));
                      }}
                      onRelink={() => {
                        setLinked((l) => ({ ...l, [key]: true }));
                        setSaved(null);
                      }}
                    />
                  );
                })}
              </div>
              <p className="pt-1 text-xs leading-relaxed text-muted">
                分别对应 <code className="font-mono">ANTHROPIC_DEFAULT_&lt;模型&gt;_MODEL</code> 和{' '}
                <code className="font-mono">…_MODEL_NAME</code>。显示名称默认跟随模型 ID，直接修改即可改成自定义的，点
                <Link2Off size={12} className="mx-0.5 inline align-[-2px]" />
                恢复跟随。任何一项留空，保存时会从 settings.json 里删除这一项，使用 Claude Code 的默认值。
              </p>
            </section>
          </div>
        )}

        <div className="flex items-center gap-3 border-t border-line bg-sunken/40 px-5 py-3">
          <div className="min-w-0 flex-1 text-xs leading-relaxed">
            {error && values ? (
              <span className="text-red-600 dark:text-red-400">{error}</span>
            ) : saved ? (
              <span className="text-green-700 dark:text-green-400">{saved}</span>
            ) : dirty ? (
              <span className="text-muted">有未保存的修改</span>
            ) : null}
          </div>
          <button className="h-8 rounded-lg px-3 text-sm text-muted transition-colors hover:bg-sunken hover:text-fg" onClick={closeSettings}>
            {saved && !dirty ? '关闭' : '取消'}
          </button>
          <button
            className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-strong disabled:opacity-40"
            disabled={!dirty || saving || !!urlError}
            onClick={() => void save()}
          >
            {saving && <LoaderCircle size={14} className="animate-spin" />}
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

/** What gets saved: a display name that follows its model id is that id. */
function withFollowingNames(v: SettingsEnv, linked: Record<Family, boolean>): SettingsEnv {
  const out = { ...v };
  for (const { key } of FAMILIES) if (linked[key]) out[nameKey(key)] = v[modelKey(key)];
  return out;
}

function trimAll(v: SettingsEnv): SettingsEnv {
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()])) as SettingsEnv;
}

/**
 * Which settings file the dialog edits: the default (Claude Code's user settings on this machine) or one the
 * user chose, by typing its path (or its folder's) or picking the folder. The server remembers the choice.
 */
function SettingsFile(props: { state: SettingsEnvState; locked: boolean; onChanged: (state: SettingsEnvState) => void }) {
  const { state, locked, onChanged } = props;
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(state.path);
  const [busy, setBusy] = useState<'pick' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The folder dialog on screen, closed if this dialog goes away first. */
  const pickId = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (pickId.current) api(`/fs/pick/${pickId.current}`, { method: 'DELETE' }).catch(() => {});
    },
    [],
  );

  const choose = async (path: string | null) => {
    setBusy('apply');
    setError(null);
    try {
      onChanged(await api<SettingsEnvState>('/settings/path', { method: 'POST', body: { path } }));
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const pick = async () => {
    const id = crypto.randomUUID();
    pickId.current = id;
    setBusy('pick');
    setError(null);
    try {
      const r = await api<PickFolderResult>('/fs/pick', { method: 'POST', body: { id, near: state.path, purpose: 'settings' } });
      if (pickId.current !== id) return;
      pickId.current = null;
      setBusy(null);
      if (r.status === 'picked') await choose(r.path);
      else if (r.status === 'unavailable') setError(`${r.reason}，请直接填写路径`);
    } catch (err) {
      if (pickId.current === id) setError(`无法打开文件夹选择窗口：${err instanceof Error ? err.message : err}，请直接填写路径`);
      pickId.current = null;
      setBusy(null);
    }
  };

  const startEditing = () => {
    setInput(state.path);
    setError(null);
    setEditing(true);
  };

  return (
    <div className="border-b border-line px-5 py-3.5">
      <div className="grid grid-cols-[6.5rem_1fr] items-start gap-x-3">
        <span className="flex items-center gap-1.5 pt-1.5 text-sm">
          <FileCog size={14} className="text-muted" /> 设置文件
        </span>
        {!editing ? (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded-lg bg-sunken/60 px-2.5 py-1.5 font-mono text-[0.8125rem]" title={state.path}>
                {state.path}
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ${
                  state.custom ? 'bg-accent/12 text-accent-strong' : 'bg-sunken text-muted'
                }`}
              >
                {state.custom ? '自定义' : '默认'}
              </span>
              <button
                className="h-8 shrink-0 rounded-lg border border-line px-3 text-sm transition-colors hover:bg-sunken disabled:opacity-40"
                disabled={locked}
                title={locked ? '先保存或撤销下面的修改，再换文件' : '换一个 settings.json 文件，换好后会一直记住'}
                onClick={startEditing}
              >
                更改
              </button>
            </div>
            {!state.applies && (
              <p className="mt-1.5 rounded-md bg-amber-500/12 px-2 py-1.5 text-xs leading-relaxed text-amber-700 dark:text-amber-400">
                CC WebUI 启动的 Claude Code 读取的是 <span className="font-mono break-all">{state.defaultPath}</span>
                ，所以改这个文件不会影响这里的会话，保存后也不会重启进程。
              </p>
            )}
          </div>
        ) : (
          <div className="min-w-0 space-y-2">
            <div className="flex items-center gap-2">
              <input
                autoFocus
                className={inputCls}
                spellCheck={false}
                placeholder="settings.json 的完整路径，或它所在的文件夹"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && input.trim() && !busy) void choose(input);
                }}
              />
              <button
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-sm transition-colors hover:bg-sunken disabled:opacity-40"
                disabled={!!busy}
                onClick={() => void pick()}
              >
                {busy === 'pick' ? <LoaderCircle size={14} className="animate-spin" /> : <FolderOpen size={14} />}
                选择文件夹…
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              可以填文件本身（例如 <span className="font-mono">settings_k3.json</span>），也可以只填文件夹（使用其中的 settings.json）；
              开头的 <span className="font-mono">~</span> 表示用户目录。选好后会一直记住，直到再次更改。
            </p>
            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex items-center gap-2">
              {state.custom && (
                <button
                  className="h-8 rounded-lg px-2 text-xs text-muted transition-colors hover:bg-sunken hover:text-fg disabled:opacity-40"
                  disabled={!!busy}
                  title={state.defaultPath}
                  onClick={() => void choose(null)}
                >
                  恢复默认
                </button>
              )}
              <div className="flex-1" />
              <button className="h-8 rounded-lg px-3 text-sm text-muted transition-colors hover:bg-sunken hover:text-fg" onClick={() => setEditing(false)}>
                取消
              </button>
              <button
                className="flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-sunken disabled:opacity-40"
                disabled={!input.trim() || !!busy}
                onClick={() => void choose(input)}
              >
                {busy === 'apply' && <LoaderCircle size={14} className="animate-spin" />}
                使用这个文件
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function savedMessage({ applies, closed, busy }: SettingsSaveResult): string {
  if (!applies) return '已保存。这个文件不是 CC WebUI 启动的 Claude Code 读取的设置文件，所以没有重启进程。';
  const parts = ['已保存。'];
  if (closed.length) parts.push(`已重启 ${closed.length} 个空闲的 Claude Code 进程，下一条消息起使用新设置。`);
  if (busy) parts.push(`${busy} 个正在工作的会话会在当前任务完成后重启并使用新设置。`);
  if (!closed.length && !busy) parts.push('之后启动的会话都会使用新设置。');
  return parts.join('');
}

function Field(props: { label: string; envKey: string; error?: string | null; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[6.5rem_1fr] items-start gap-x-3">
      <span className="pt-1">
        <span className="block text-sm">{props.label}</span>
        <span className="block truncate font-mono text-[0.625rem] text-muted" title={props.envKey}>
          {props.envKey.replace('ANTHROPIC_', '')}
        </span>
      </span>
      <span className="min-w-0">
        {props.children}
        {props.error && <span className="mt-1 block text-xs text-red-600 dark:text-red-400">{props.error}</span>}
      </span>
    </label>
  );
}

function ModelRow(props: {
  label: string;
  family: Family;
  model: string;
  name: string;
  follows: boolean;
  onModel: (v: string) => void;
  onName: (v: string) => void;
  onRelink: () => void;
}) {
  const { label, family, model, name, follows } = props;
  return (
    <>
      <span className="text-sm">{label}</span>
      <input
        className={inputCls}
        title={modelKey(family)}
        placeholder="留空 = 默认"
        spellCheck={false}
        value={model}
        onChange={(e) => props.onModel(e.target.value)}
      />
      <input
        className={`${inputCls} ${follows ? 'text-muted' : ''}`}
        title={nameKey(family)}
        placeholder={follows ? '跟随模型 ID' : '留空 = 不设置'}
        spellCheck={false}
        value={name}
        onChange={(e) => props.onName(e.target.value)}
      />
      {follows ? (
        <span className="flex h-7 w-7 items-center justify-center text-accent/80" title="显示名称跟随模型 ID（直接修改即可自定义）">
          <Link2 size={15} />
        </span>
      ) : (
        <button
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-sunken hover:text-fg"
          title="恢复跟随模型 ID"
          onClick={props.onRelink}
        >
          <Link2Off size={15} />
        </button>
      )}
    </>
  );
}
