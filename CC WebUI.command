#!/bin/bash
# Double-click in Finder to start CC WebUI in its own Terminal window (Ctrl+C or closing it stops the server).
# macOS counterpart of "CC WebUI.cmd"; the same as running `npm run launch` in this folder.
cd "$(dirname "$0")" || exit 1
printf '\033]0;CC WebUI\007'

# Node installed through nvm or Homebrew may not be on PATH yet, depending on how the shell was set up.
if ! command -v node >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
  export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install it from https://nodejs.org and try again."
  read -r -p "Press Enter to close this window..." _
  exit 1
fi

exec node desktop/launch.mjs "$@"
