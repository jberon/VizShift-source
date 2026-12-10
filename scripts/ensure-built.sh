#!/usr/bin/env bash
# prestart hook: make `npm start` work from a fresh download without a
# separate manual `npm run build` step. Builds only when the production
# bundle is missing — an existing dist/ is left untouched so operators who
# built deliberately (or unpacked a prebuilt bundle) keep exactly what they
# shipped. Mirrors the ensure-deps.sh convention.
set -euo pipefail

if [ -f dist/index.cjs ]; then
  exit 0
fi

echo "ensure-built: dist/index.cjs missing — running 'npm run build' (first start only)..."
npm run build
