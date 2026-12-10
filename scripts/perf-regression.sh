#!/usr/bin/env bash
# perf-regression.sh
# -----------------------------------------------------------------------------
# 5-minute smoke perf check, wired into CI on `main` only (NOT per-PR).
# Runs perf/k6/smoke.js against the app URL in $QS_BASE_URL and fails non-zero
# if any committed threshold is breached. The committed baseline lives in
# docs/performance-baseline.md; perf-regression.sh enforces a 20% guardrail
# on top of those numbers via k6 thresholds embedded in smoke.js.
#
# Usage (local):
#   QS_BASE_URL=http://localhost:5000 ./scripts/perf-regression.sh
#
# Usage (CI on main):
#   - run docker compose -f docker-compose.perf.yml up -d --build
#   - wait for app health
#   - QS_BASE_URL=http://app:5000 ./scripts/perf-regression.sh
#   - tear down
# -----------------------------------------------------------------------------
set -euo pipefail

QS_BASE_URL="${QS_BASE_URL:-http://localhost:5000}"
QS_USERNAME="${QS_USERNAME:-loadtest}"
QS_PASSWORD="${QS_PASSWORD:-loadtest-password}"
SUMMARY="${SUMMARY:-perf-regression-summary.json}"

if ! command -v k6 >/dev/null 2>&1; then
  echo "perf-regression: k6 not on PATH. Install from https://k6.io/docs/get-started/installation/" >&2
  exit 2
fi

echo "perf-regression: probing ${QS_BASE_URL}/api/health"
if ! curl -fsS "${QS_BASE_URL}/api/health" >/dev/null; then
  echo "perf-regression: app not reachable at ${QS_BASE_URL}" >&2
  exit 2
fi

echo "perf-regression: running smoke subset (5 min)"
QS_BASE_URL="${QS_BASE_URL}" \
QS_USERNAME="${QS_USERNAME}" \
QS_PASSWORD="${QS_PASSWORD}" \
k6 run \
  --summary-export="${SUMMARY}" \
  --tag git_sha="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)" \
  perf/k6/smoke.js

# k6 exits non-zero on any threshold breach; if we got here, baseline holds.
echo "perf-regression: PASSED — summary in ${SUMMARY}"
