// Starts CC WebUI in this console window and opens it in the browser. Ctrl+C or closing the window stops it.
// Double-click entry points: "CC WebUI.cmd" (Windows) and "CC WebUI.command" (macOS).
// Plain JavaScript on purpose: it has to run (and explain itself) even on a Node too old for .ts files.
//
// Usage: node desktop/launch.mjs [--port 9000] [--no-open] [--token] [--debug]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.title = 'CC WebUI';

const args = process.argv.slice(2);
const noOpen = args.includes('--no-open');
const serverArgs = args.filter((a) => a !== '--no-open');
if (!noOpen) serverArgs.push('--open');
const port = portFrom(args) ?? process.env.CCWEBUI_PORT ?? '8787';

main().catch(async (err) => {
  console.error(`\n  启动失败：${err instanceof Error ? err.message : err}\n`);
  await waitForEnter();
  process.exit(1);
});

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) {
    throw new Error(`需要 Node.js 22.18 或更高版本，当前是 ${process.versions.node}。请到 https://nodejs.org 安装新版本。`);
  }

  if (await alreadyRunning()) {
    console.log(`\n  CC WebUI 已经在运行（端口 ${port}）${noOpen ? '。' : '，已在浏览器中打开。'}\n`);
    if (!noOpen) openInBrowser(`http://127.0.0.1:${port}/`);
    setTimeout(() => process.exit(0), 2500);
    return;
  }

  if (!existsSync(join(root, 'node_modules', '@anthropic-ai', 'claude-agent-sdk'))) {
    run('首次运行，正在安装依赖（需要联网，可能要几分钟）…', 'npm install');
  }
  if (frontendStale()) run('前端代码有更新，正在重新构建…', 'npm run build');

  const server = spawn(process.execPath, [join(root, 'server', 'src', 'index.ts'), ...serverArgs], {
    cwd: root,
    stdio: 'inherit',
  });
  // Ctrl+C reaches the server too (same console); let it shut down and decide when we're done.
  process.on('SIGINT', () => {});
  process.on('SIGHUP', () => {});
  server.on('exit', async (code, signal) => {
    if (code && !signal) await waitForEnter();
    process.exit(code ?? 0);
  });
}

/** Runs an npm step in the project root, with its output in this window. */
function run(message, command) {
  console.log(`\n  ${message}\n`);
  const r = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true });
  if (r.status !== 0) throw new Error(`「${command}」失败（退出码 ${r.status}），详情见上面的输出`);
}

/** True when web/dist is missing or older than any frontend source (shared/ holds types the UI imports). */
function frontendStale() {
  const built = join(root, 'web', 'dist', 'index.html');
  if (!existsSync(built)) return true;
  const builtAt = statSync(built).mtimeMs;
  const sources = ['web/src', 'web/public', 'web/index.html', 'web/vite.config.ts', 'shared'].map((p) => join(root, p));
  return sources.some((p) => newestMtime(p) > builtAt);
}

function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  return readdirSync(path).reduce((max, name) => Math.max(max, newestMtime(join(path, name))), s.mtimeMs);
}

/** Whether a CC WebUI already answers on the port (a 401 means one started with --token). */
async function alreadyRunning() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/meta`, { signal: AbortSignal.timeout(1000) });
    const body = await res.json().catch(() => null);
    return (res.ok && typeof body?.version === 'string') || (res.status === 401 && body?.error === 'unauthorized');
  } catch {
    return false;
  }
}

function portFrom(argv) {
  const i = argv.findIndex((a) => a === '--port' || a.startsWith('--port='));
  if (i < 0) return undefined;
  return argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1];
}

/** Same as the server's --open: hands the URL to the default browser. */
function openInBrowser(url) {
  const [cmd, cmdArgs] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  // Verbatim, or Node escapes start's empty "" title into something cmd misreads.
  spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: true })
    .on('error', () => {})
    .unref();
}

/** Keeps the window open so an error can be read before it closes. */
function waitForEnter() {
  if (!process.stdin.isTTY) return Promise.resolve();
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin });
    process.stdout.write('  按回车键关闭此窗口…');
    rl.once('line', () => (rl.close(), done()));
    rl.once('close', done);
  });
}
