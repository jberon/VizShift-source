#!/usr/bin/env bash
set -euo pipefail

# Friendly preflight: a too-old Node fails much later with cryptic
# esbuild/vite errors — catch it here with a clear next step instead.
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "${NODE_MAJOR}" -lt 20 ]; then
  echo ""
  echo "VizShift needs Node.js 20 or newer (found: $(node -v 2>/dev/null || echo 'none'))."
  echo "Install Node 20 LTS from https://nodejs.org/ and re-run:  npm start"
  echo ""
  exit 1
fi

dev_tools_ready() {
  [ -x node_modules/.bin/tsx ] &&
    [ -x node_modules/.bin/tsc ] &&
    [ -x node_modules/.bin/vite ]
}

if dev_tools_ready; then
  exit 0
fi

# predev runs before the dev command's NODE_ENV=development assignment.
# Include tools explicitly without changing global production install settings.
echo "ensure-deps: development tools missing — running 'npm install --include=dev'..."
npm install --include=dev --no-audit --no-fund

if ! dev_tools_ready; then
  echo "ensure-deps: required development tools (tsx, tsc, vite) are still missing after installation. Check npm's install output and executable-link settings." >&2
  exit 1
fi
