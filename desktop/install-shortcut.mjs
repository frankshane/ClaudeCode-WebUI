// Creates "CC WebUI" shortcuts on the desktop and in the Start menu (Windows). Each one opens a console
// window running desktop/launch.mjs; Ctrl+C or closing that window stops the server.
//
// Usage: node desktop/install-shortcut.mjs [--remove]
// Run it again after moving the project folder or reinstalling Node.js elsewhere.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.error(
    process.platform === 'darwin'
      ? '只支持 Windows。macOS 请双击项目目录里的「CC WebUI.command」，或在项目目录里运行 npm run launch。'
      : '只支持 Windows。其他系统请在项目目录里运行 npm run launch。',
  );
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const icon = join(here, 'ccwebui.ico');
if (!existsSync(icon)) {
  console.error('缺少 desktop/ccwebui.ico，请先运行 node desktop/make-icon.mjs');
  process.exit(1);
}

// Paths travel as environment variables so spaces and non-ASCII characters need no quoting.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$places = @(
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('Programs')
)
foreach ($dir in $places) {
  $path = Join-Path $dir 'CC WebUI.lnk'
  if ($env:CCW_REMOVE -eq '1') {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path; "removed: $path" }
    continue
  }
  $link = $shell.CreateShortcut($path)
  $link.TargetPath = $env:CCW_NODE
  $link.Arguments = '"' + $env:CCW_LAUNCH + '"'
  $link.WorkingDirectory = $env:CCW_ROOT
  $link.IconLocation = $env:CCW_ICON + ',0'
  $link.Description = 'Claude Code 的本地网页界面'
  $link.Save()
  "created: $path"
}
`;

const r = spawnSync(
  'powershell.exe',
  ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
  {
    encoding: 'utf8',
    env: {
      ...process.env,
      CCW_NODE: process.execPath,
      CCW_LAUNCH: join(here, 'launch.mjs'),
      CCW_ROOT: root,
      CCW_ICON: icon,
      CCW_REMOVE: process.argv.includes('--remove') ? '1' : '0',
    },
  },
);
process.stdout.write(r.stdout);
if (r.status !== 0) {
  console.error(r.stderr);
  process.exit(1);
}
if (!process.argv.includes('--remove')) console.log('\n双击桌面或开始菜单里的「CC WebUI」即可启动。');
