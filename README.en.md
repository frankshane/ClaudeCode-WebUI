# CC WebUI

[简体中文](README.md) | **English**

A local web interface for using Claude Code in your browser, built on the [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript).

```text
Browser (React)  ⇄  WebSocket  ⇄  Local Node server (127.0.0.1 only)  ⇄  Agent SDK  →  Claude Code
```

Sessions, authentication, CLAUDE.md, settings, plugins, skills, and MCP reuse your local Claude Code configuration (`~/.claude`).
Continue a session from the terminal in the browser, or switch back to the terminal later.

Manage projects and conversations, select models, reasoning effort, and permission modes, and inspect tool activity, context usage, and per-turn cost estimates in one interface.

![CC WebUI home screen demo](docs/screenshots/homepage.gif)

## Contents

- [Requirements](#requirements)
- [Getting started](#getting-started)
- [Features](#features)
- [Security](#security)
- [Project structure](#project-structure)
- [Version compatibility](#version-compatibility)
- [Smoke test](#smoke-test)
- [Known limitations](#known-limitations)

## Requirements

- Node.js ≥ 22.18. The server runs TypeScript directly and does not require compilation.
- Claude Code must be authenticated on your machine. If `claude` works in your terminal, you are ready to go.

## Getting started

### Desktop launch (Windows)

Run this once in the project directory to create a "CC WebUI" shortcut on the desktop and in the Start menu:

```bash
npm install
npm run shortcut
```

After that, double-click the "CC WebUI" icon. It opens a console window that runs the server and opens the interface in your default browser.
**Closing the browser tab does not stop the server**; press Ctrl+C in the console window or close the window to stop it.

- On launch it checks dependencies and the build: it runs `npm install` if dependencies are missing and `npm run build` if the frontend source is newer than the last build, so you never need to rebuild by hand after editing code
- If the server is already running, double-clicking again only opens the interface in the browser instead of starting a second copy
- If startup fails (for example, the port is used by another program), the window stays open with the reason; press Enter to close it
- If you prefer not to create a shortcut, double-click `CC WebUI.cmd` in the project directory instead
- After moving the project folder or reinstalling Node.js elsewhere, run `npm run shortcut` again; remove the shortcut with `node desktop/install-shortcut.mjs --remove`
- The icon is generated from the in-app logo by `node desktop/make-icon.mjs`; rerun it after changing the logo

### Desktop launch (macOS)

Double-click `CC WebUI.command` in the project directory. It opens a Terminal window that runs the server and opens the interface in your default browser;
everything else works as on Windows (Ctrl+C or closing the Terminal window stops the server). To put a launcher on the desktop, hold ⌘⌥ and drag it there to create an alias.

- If you copied the project from Windows, delete `node_modules` and run `npm install` again: some dependencies (Claude Code, Vite, Tailwind) ship platform-specific binaries, and the Windows builds do not run on macOS
- If double-clicking reports a missing execute permission, run `chmod +x "CC WebUI.command"` once in the project directory

### Command line

```bash
npm install
npm run build     # Build the frontend
npm start         # Start the server
```

Open `http://127.0.0.1:8787` in your browser. No access token is required by default.

To require an access token, start the server with `npm start -- --token`. A token is generated on first use and saved to `~/.ccwebui/token`.
The terminal prints a link containing the token. Open it once and the browser remembers the token.

After changing frontend code, run `npm run build` again. After changing server code, restart `npm start`.

For development with frontend hot reload:

```bash
npm run dev       # Start the backend (8787) and Vite (5173); open the frontend link printed in the terminal
```

Optional arguments: `npm start -- --port 9000`, `--token` to enable token authentication, `--open` to open the browser after startup, and `--debug` to print the Claude Code process's stderr in the terminal.
The desktop launcher, `npm run launch -- …`, accepts the same arguments, plus `--no-open` to skip opening the browser.

Environment variables:

- `CCWEBUI_PORT`: server port. The Vite proxy follows this setting in development mode.
- `CCWEBUI_TOKEN`: enables token authentication and supplies a temporary token without changing the token file.

Run type checks with `npm run typecheck`.

## Features

### Home screen and project selection

Opening the page, choosing New session (`新会话`), or entering `/clear` shows the Claude Code logo and a large composer in the center of the page.
Choose a project folder above the composer. Sending the first message switches to the conversation layout.

### Composer and shortcuts

| Location | Control |
|---|---|
| Bottom-left `+` | Skills list, plugin management, and attachments. Selecting a skill inserts it at the beginning of the message. |
| Bottom-left 📎 | Attach images or text files. You can also paste or drag files into the composer. |
| Bottom-left permission button | Ask every time (default), accept edits automatically, plan mode, or full permissions. Full permissions bypasses all confirmations and shows a red notice above the composer. Auto mode is not offered: its classifier requests are not covered by Claude Code's new billing arrangement when using a third-party API gateway. |
| Bottom-right ring | Context window usage. Open it for a breakdown and a Compact button that sends `/compact`. The indicator turns yellow at 70% and red at 90%. |
| Bottom-right model button | Model and reasoning effort: Auto / Low / Medium / High / Extra High / Max. These can be changed during a conversation. |
| Send button | Enter to send, Shift+Enter for a new line. While Claude is working, the button becomes an interrupt control. |

Type `/` to open the command and skill menu; commands that only work in the terminal are hidden automatically.
Type `@` to browse project files. In Git repositories, suggestions respect `.gitignore`, and selecting a directory lets you browse further into it.

`/clear`, `/new`, `/model`, and `/effort` are handled by the web interface and stay in sync with the selectors at the bottom right.

### Models and reasoning effort

Click the model button at the bottom right of the composer to choose both the model and reasoning effort in one menu, without returning to the terminal.
Effort levels include Auto / Low / Medium / High / Extra High / Max; the available options depend on the model. You can adjust them during a conversation.
Changes made through `/model` and `/effort` are reflected in the selectors.

![Model and reasoning effort selection](docs/screenshots/model-and-reasoning.png)

### Context usage and compaction

The ring below the composer shows how much of the context window is in use. Open it to inspect the usage breakdown, used tokens, and window capacity,
and decide whether the conversation needs compaction. The indicator turns yellow at 70% and red at 90%.

The Compact (`压缩`) button sends `/compact`. It is available when the conversation has content and Claude is idle.

![Context usage below the composer](docs/screenshots/context-usage.png)

### Sidebar and session management

- Browse session history in a folder → session tree. Folders can be collapsed, hidden, or sorted by recent use or name.
  When sorted by recent use, opening a session or starting a new one in a folder does not move that folder; it only moves up when one of its sessions receives new messages.
- The folder button next to Workspace (`工作区`) opens the system folder picker: Explorer on Windows, Finder on macOS, and zenity or kdialog on Linux. It starts in the parent of the current project directory. If the window is hidden, use Reopen (`重新弹出`); if a picker is unavailable, enter the path manually. Open another folder (`打开其他文件夹…`) on the home screen works the same way.
- Each session's `…` menu supports renaming, tags, branching into a new session, and deletion with confirmation.
- Search with Ctrl+K across titles, tags, folder names, and full conversation text, with matching snippets highlighted.
- Switch between light and dark themes at the bottom left; the preference is remembered. Collapse the sidebar from the top left.
- An orange dot marks a running session. A yellow dot indicates that a session is waiting for your confirmation.

Shortcuts: Ctrl+K to search, Ctrl+Shift+O for a new session.

#### Delete an individual session

Choose Delete from a session's `…` menu to open a confirmation prompt. Confirming removes the corresponding conversation history from disk and cannot be undone.
The operation applies to the selected session, so you can remove conversations you no longer need.

![Deleting an individual session](docs/screenshots/delete-conversation.png)

### Conversations and content rendering

#### Markdown and tables

Responses stream into the conversation and support Markdown, syntax highlighting, and table rendering.
Tables appear as rows and columns directly in the conversation, while code is displayed in highlighted code blocks.

![Markdown tables in the conversation](docs/screenshots/markdown-tables.png)

#### Math formulas

LaTeX in responses is rendered with KaTeX: inline math as `$…$` or `\(…\)`, and `$$…$$` or `\[…\]` on their own lines as centered display math.
Formulas inside lists, quotes, and tables are rendered too; long display formulas scroll horizontally, and invalid formulas show their source in red.

To avoid treating amounts of money as math, a single `$` follows Pandoc's rules: there can be no space just inside the delimiters, and the closing `$` cannot be immediately followed by a digit or letter.
So text like "this turn $0.38, total $1.3", "$5-$10", and "$HOME/$USER" is shown as written. Content in code blocks and inline code is never treated as math;
write `\$` for a literal dollar sign.

#### SVG previews

Use the preview button at the top right of an SVG code block to switch between source code and the rendered result, without leaving the conversation.
Previews use an `<img>` element, so scripts inside the SVG do not execute and external resources are not loaded.

![SVG rendering and preview in the conversation](docs/screenshots/svg-preview.webp)

#### Tool call cards

Tool activity appears in separate cards so you can read the response and the execution details independently:

- Bash / PowerShell: terminal calls and output.
- Edit / Write: diffs for file changes.
- Read / Grep / Glob: file reads and searches.
- Subagents and task lists: nested execution details and task progress.

![Tool activity and terminal call cards](docs/screenshots/tool-calls.png)

#### CLI-style status messages

While Claude is working, the conversation displays Claude Code CLI-style status words alongside elapsed time, tokens, and reasoning effort,
for example: `✻ Cascading… (40s · ↓ 1.7k tokens · thinking with xhigh effort)`.

Two examples of the running status display:

![CLI-style running status, example one](docs/screenshots/thinking-status.png)

![CLI-style running status, example two](docs/screenshots/thinking-status-alt.png)

#### Token usage

After each turn, a statistics line shows input and output token counts, elapsed time, and the number of turns.
Hover over it for cache read and write details.

![Input and output token usage for each turn](docs/screenshots/token-usage.png)

#### Per-turn and cumulative costs

The statistics line shows both the current turn's cost and the cumulative cost for the session, so you can compare a single interaction with the conversation as a whole.
For example, a line may show 41.9k input tokens, 49 output tokens, 1.8 seconds, 1 turn, $0.005 for the turn, and $0.103 in total.

These are estimates based on API prices, not an actual bill. When you sign in with a subscription account, you are not billed per token.

![Per-turn and cumulative cost estimates](docs/screenshots/cost-tracking.png)

#### Message navigation

Four small round buttons sit in a column to the right of the conversation (shown once the conversation is taller than the screen). From top to bottom:

- Jump to the first message
- Previous message: jump to the first line of the previous message
- Next message: jump to the first line of the next message; from the last message, jump to the end
- Jump to the end: jump to the last line of the conversation; while Claude is responding, the view keeps following new output

A "message" is one prompt, or Claude's entire reply to it (text, tool calls, and the statistics line together).
Previous and next are relative to the message you are reading: the one whose first line is at the top after a jump, or, after scrolling manually, the one at the upper third of the screen.
For example, in the middle of a long reply, Previous goes to the message before it and Next to the message after it.
The first two buttons are disabled at the top and the last two at the bottom. In narrow windows the conversation shifts left so the buttons never cover text.

#### Editing, history, and system messages

- Edit and resend: hover over a previous prompt and click the pencil icon. This branches into a new session from just before that prompt and places the original text back in the composer. The original session is preserved.
- Each turn's statistics line ends with two buttons: Copy (copies the text of Claude's reply for that turn as Markdown, without tool calls or thinking)
  and Fork (copies the whole conversation up to that turn into a new session in the same working directory and opens it; the original session is preserved; hidden while Claude is working).
  Restored sessions have no statistics line, so these buttons appear on their own below each reply.
  To the left of the buttons is the time the turn finished (`14:32` for today, with "yesterday" or a date for earlier turns); hover for the full timestamp to the second.
- Each prompt also has a Copy button that copies its original text (Markdown preserved). Prompts with images or attachments get a leading line of placeholders such as `[图片]` and `[附件：filename]` (the image and file contents are not copied). Slash commands have no copy button.
- Slash-command output from history, such as `/context` tables, is displayed when a session is restored.
- API retries, automatic denials, and other system notices appear in the conversation.

### Permission modes and approvals

Choose Claude's permission mode directly below the composer: ask every time (default), accept edits automatically, plan mode, or full permissions.
Full permissions (`完全权限`) bypasses all confirmations and displays a red notice above the composer.

![Permission mode selection below the composer](docs/screenshots/permission-modes.png)

Operations requiring confirmation appear in an approval panel within the conversation:

- Tool calls: allow, always allow for this session, or deny. You can include instructions with a denial. Edit and Write show a diff.
- Claude's questions (`AskUserQuestion`): choose an option or enter your own answer.
- Plan approval: approve and automatically accept edits, approve with confirmation for each action, or provide feedback to revise the plan.

### Skills and plugins

#### Shared entry point

The `+` menu at the bottom left of the composer provides access to Skills, plugin management, and attachments, so you can select them directly from the conversation interface.

![Skills and plugins entry point](docs/screenshots/skills-and-plugins.png)

#### Choose a skill

Select a skill from the Skills list to insert it at the start of the message, then add your request and send it.
You can also type `/` to open the command and skill menu.

![Choosing a skill in the composer](docs/screenshots/skill-picker.png)

#### Plugin management and marketplaces

Manage plugins through `+` → Plugins (`插件`). Changes are written to your Claude Code user settings, also apply in the terminal, and reload automatically in the current session:

- Installed plugins: enable, disable, or uninstall.
- Marketplaces: browse plugins from configured marketplaces, sorted by install count, with search and installation support. Update marketplaces (`更新市场`) fetches the latest catalogs from GitHub and other sources and requires an internet connection.
- Some plugins require a marketplace-declared command to run locally during installation. The command is shown first and only runs after confirmation.

![Browsing a plugin marketplace and installing plugins](docs/screenshots/plugin-marketplace.png)

### Subagents and background tasks

When Claude dispatches a subagent (the Agent tool) or runs a command in the background, a Subagents (`子智能体`) panel appears above the composer, mirroring the terminal's background task list:

- Each row shows the task description, status (running / completed / failed / stopped), subagent type, elapsed time, token count, and number of tool calls.
  Running tasks show the tool currently in use; finished tasks show a result summary or error. Nested subagents are labeled with their depth.
- Running tasks can be stopped individually. A stopped task does no further work and incurs no further usage; any permission request it was waiting on is cancelled.
- Stopped or failed subagents have a Redispatch (`重派`) button that puts the original task back in the composer so you can send it and have Claude dispatch a new one.
- The composer's interrupt button only stops the current turn; background subagents keep running. Use Stop in the panel to end them.
- The panel keeps the 30 most recent finished tasks. Click its header to collapse it.

Claude Code does not offer an interface for pausing or waking a subagent from outside, so only Stop and Redispatch are available.

### Multiple sessions

Work continues in the background when you switch to another conversation. Disconnected clients reconnect automatically.
Idle Claude Code processes are reclaimed after a while and restored when you send another message.

Opening a past session only reads its history from disk and does not start a Claude Code process, so browsing old conversations costs nothing.
The process starts in the background once you begin typing (or add an attachment), and is usually ready by the time you press Send.
Until it starts, the `/` menu and model list reuse the most recently loaded ones, then switch to the project's own. New sessions (the home screen) still start a process immediately.

Unsent text in the composer is saved in the browser per session: it is restored after switching sessions or reloading the page.
All new sessions share one draft, so a half-written message survives changing the project folder on the home screen.
Attachments are kept per session only while the page is open and are not restored after a reload (images are too large for browser storage).

### Claude Code settings

The gear button next to the theme toggle at the bottom left of the sidebar opens a dialog for editing these `env` entries in the Claude Code settings file.

The top of the dialog shows the file being edited. By default it is the user settings file Claude Code reads on this computer (`~/.claude/settings.json`, or
`C:\Users\<username>\.claude\settings.json` on Windows; under `CLAUDE_CONFIG_DIR` if that is set). Click Change (`更改`) to pick another file:
enter a path (the file itself, such as `settings_k3.json`, or its folder; `~` is allowed), or use Choose folder (`选择文件夹…`) to open the system picker.
The choice is stored in `~/.ccwebui/config.json` and persists across server restarts and browsers until you change it; Reset to default (`恢复默认`) goes back to the default file.
If the selected file is not the one Claude Code actually reads, the dialog warns that editing it does not affect sessions here and saving will not restart processes.

Editable entries:

| Entry | Description |
|---|---|
| `ANTHROPIC_BASE_URL` | API endpoint (for example, a third-party gateway); must start with `http://` or `https://` |
| `ANTHROPIC_AUTH_TOKEN` | Auth token, hidden by default; click the eye icon to show it |
| `ANTHROPIC_DEFAULT_{FABLE,HAIKU,OPUS,SONNET}_MODEL` | The model ID for each of the four model aliases |
| `ANTHROPIC_DEFAULT_{FABLE,HAIKU,OPUS,SONNET}_MODEL_NAME` | The matching display name. Follows the model ID by default; edit it to customize, or click the broken-link icon to follow again |

- Only these entries are changed; all other settings and `env` entries in the file are left as they are. Leaving an entry empty removes it on save (Claude Code's default applies)
- Before saving, the original file is backed up to `settings.json.ccwebui-backup` (overwriting the previous backup). If the file is not valid JSON, saving is refused rather than overwriting it. Symlinked files are written through to their target, and existing file permissions are preserved
- Claude Code only reads settings at startup, so after saving, idle processes are closed immediately and restart with the new settings on the next message; busy sessions restart after their current work finishes, without interruption. The session you have open restarts right away, and the model list shows the new names

### Completion notifications

You are notified when Claude finishes a turn or stops to wait for you (a permission request, a question, or plan approval):

- System notifications appear in the OS notification center; clicking one brings this page to the front and opens that session. The browser asks for notification permission the first time you send a message
- The tab title shows `● 等待确认` when a session is waiting for you, `✓ 已完成` when a background session finished and you have not looked yet, and `运行中…` while a task is running
- A sound (off by default): two rising tones on completion, two identical high tones when confirmation is needed

There are no alerts for the session you are viewing while the page is in the foreground; other sessions running in the background still notify you. Notifications stop once the page is closed (no Service Worker is used).
The bell button at the bottom left of the sidebar toggles system notifications and sounds separately. If the browser has blocked notifications for this page, the menu tells you to re-enable them in the site settings.

## Security

- The server only listens on `127.0.0.1` and validates the Host header to protect against DNS rebinding.
- REST and WebSocket requests validate their origin using the browser's `Origin` and `Sec-Fetch-Site` headers. Requests from other websites are rejected, preventing them from invoking the local service through your browser.
- No access token is required by default, so any local program can access the port. If you share the computer or run software you do not trust, enable token authentication with `--token`.
- This service can execute commands as your user. Do not expose it directly to the public internet. Use an SSH tunnel or Tailscale for remote access.
- SVG previews use `<img>`; embedded scripts do not execute and external resources are not loaded.

## Project structure

```text
shared/protocol.ts        Shared frontend/backend message types
server/src/
  index.ts                HTTP + WebSocket server, access validation, message dispatch
  live.ts                 One Claude Code process per live session via Agent SDK query:
                          streaming, permissions, costs, and context usage
  api.ts                  REST APIs for sessions, reading history, renaming, tags, branching,
                          deletion, search, file suggestions, plugins, and settings
  history.ts              Read session history from disk and restore system messages
                          and cost totals omitted by the SDK
  search.ts               Full-text session search
  files.ts                @ file suggestions
  picker.ts               System folder picker, opened by the local server because
                          the browser cannot obtain a folder's full filesystem path
  tasks.ts                Track subagent and background task status (from Claude Code task events)
  plugins.ts              Plugin management through the bundled Claude CLI
  settings.ts             Read and write the API endpoint, token, and model mappings in the settings
                          file; remember the chosen settings file (~/.ccwebui/config.json)
  auth.ts / static.ts     Host, origin, and token validation / frontend static files
web/src/
  lib/store.ts            Frontend state (zustand) and WebSocket message handling
  lib/transcript.ts       Convert SDK messages into conversation entries
  lib/math.ts             Normalize math delimiters for remark-math (telling formulas from prices)
  lib/notify.ts           System notifications, sounds, and tab title for finished / waiting sessions
  lib/drafts.ts           Per-session composer drafts
  components/             UI components: ChatView, Composer, Sidebar, Transcript,
                          PermissionPanel, PluginsPanel, ContextMeter, and more
scripts/smoke.ts          End-to-end smoke test
desktop/
  launch.mjs              Desktop launcher: checks dependencies and build, prevents duplicate
                          instances, opens the browser
  install-shortcut.mjs    Creates desktop and Start menu shortcuts (Windows)
  make-icon.mjs           Generates ccwebui.ico from the logo
CC WebUI.cmd              Double-click launcher (Windows; same as npm run launch)
CC WebUI.command          Double-click launcher (macOS; same as npm run launch)
docs/screenshots/         Feature screenshots shared by both README versions
```

## Version compatibility

`@anthropic-ai/claude-agent-sdk` is pinned to `0.3.281`, which corresponds to Claude Code `2.1.281`.
The SDK bundles the matching Claude Code executable, used for both sessions and plugin commands. Upgrade them together.

## Smoke test

Once the server is running, use the following script for an end-to-end check. It calls Claude and incurs a small amount of usage:

```bash
node scripts/smoke.ts <port> <test-directory> [token]   # A token is only needed when the server uses --token
```

## Known limitations

- Context usage follows the terminal's `/context` accounting. At the start of a conversation, Claude Code slightly overestimates fixed overhead such as the system prompt and tool definitions, so the conversation-message portion may be near zero. The estimate approaches actual usage as the conversation grows.
- Historical session files do not store per-turn statistics. When restoring a session, earlier turns do not show token counts or costs.
- New sessions created in the web interface use `entrypoint: "ccwebui"` and appear in the terminal's `/resume` list. Web sessions created before September 29, 2026 used `sdk-ts` and are hidden by Claude Code's `/resume` list. Open those from the corresponding project directory with `claude --resume <session-id>`. The session ID is the `.jsonl` filename under `~/.claude/projects/<project>/`.
- Mobile and narrow-screen layouts are not implemented.
- The interface is currently available in Chinese only; this English README does not change the UI language.
