#!/usr/bin/env bash
# scripts/ci-local.sh — run the same gates locally that CI runs on every PR.
#
# Purpose: catch failures BEFORE pushing, so you don't burn an hour
# round-tripping through GitHub Actions for a `tsc` typo.
#
# Mirrors .github/workflows/ci.yml step-for-step where it makes sense.
# Skips:
#   - SARIF upload steps (GitHub-only)
#   - The container scan unless docker is available locally (slow + heavy)
#
# Override individual gates with env vars:
#   SKIP_TYPECHECK=1  SKIP_TESTS=1  SKIP_BUILD=1
#   SKIP_PREFLIGHT=1  SKIP_AUDIT=1  SKIP_SEMGREP=1  SKIP_TRIVY=1
#
# Exit code mirrors the worst gate result.

set -uo pipefail

# Pretty status helpers.
GREEN="\033[32m"; RED="\033[31m"; YELLOW="\033[33m"; DIM="\033[2m"; RST="\033[0m"
[[ -t 1 ]] || { GREEN=""; RED=""; YELLOW=""; DIM=""; RST=""; }

declare -a FAILED=()
declare -a SKIPPED=()

# Per-run private log dir (mode 700) so logs containing env values can't
# be read by other users on a shared dev box.
LOGDIR="$(mktemp -d -t vizshift-ci-local.XXXXXX)"
chmod 700 "$LOGDIR"
echo "Logs: $LOGDIR"


step() {
  local name="$1"; shift
  local skip_var="$1"; shift
  if [[ "${!skip_var:-0}" == "1" ]]; then
    echo -e "  ${YELLOW}SKIP${RST}  ${name}  ${DIM}(${skip_var}=1)${RST}"
    SKIPPED+=("${name}")
    return
  fi
  echo -e "  ${DIM}…${RST}     ${name}"
  local start=$SECONDS
  if "$@" > "$LOGDIR/${name//\//_}.log" 2>&1; then
    local elapsed=$((SECONDS - start))
    echo -e "  ${GREEN}PASS${RST}  ${name}  ${DIM}(${elapsed}s)${RST}"
  else
    local elapsed=$((SECONDS - start))
    echo -e "  ${RED}FAIL${RST}  ${name}  ${DIM}(${elapsed}s — see $LOGDIR/${name//\//_}.log)${RST}"
    FAILED+=("${name}")
  fi
}

echo "VizShift CI — local mirror"
echo "============================"
echo ""

step "tsc"            SKIP_TYPECHECK npm run check
# Mirror CI: full suite = server/shared (vitest.config.ts) + client
# (vitest.config.client.ts). Use the lockfile-pinned local binary,
# matching ci.yml. SKIP_TESTS skips both.
step "vitest:server"  SKIP_TESTS     ./node_modules/.bin/vitest run --config vitest.config.ts --reporter=dot
step "vitest:client"  SKIP_TESTS     ./node_modules/.bin/vitest run --config vitest.config.client.ts --reporter=dot
step "build"      SKIP_BUILD     npm run build
step "preflight"  SKIP_PREFLIGHT npx tsx scripts/preflight.ts \
  --skip=mssql-reachable-and-seeded,audit-chain-verify,metrics-endpoint,api-health-endpoint,anchor-cookie-readable,anchor-out-dir-writable
step "npm-audit"  SKIP_AUDIT     npm audit --omit=dev --audit-level=high

# Optional: semgrep + trivy if installed locally. Don't fail the run for
# missing-tool — those are CI-required, not dev-required.
if [[ "${SKIP_SEMGREP:-0}" != "1" ]] && command -v semgrep >/dev/null 2>&1; then
  step "semgrep"  _NEVER_SKIP    semgrep ci --config=p/owasp-top-ten --config=p/typescript --error
elif [[ "${SKIP_SEMGREP:-0}" != "1" ]]; then
  echo -e "  ${YELLOW}SKIP${RST}  semgrep  ${DIM}(not installed; \`pip install semgrep\` to enable)${RST}"
  SKIPPED+=("semgrep")
fi

if [[ "${SKIP_TRIVY:-0}" != "1" ]] && command -v trivy >/dev/null 2>&1; then
  step "trivy-fs" _NEVER_SKIP    trivy fs --scanners vuln,secret --severity HIGH,CRITICAL --exit-code 1 --ignore-unfixed .

  # Optional: image scan if Docker is available locally. Mirrors the
  # ci.yml `trivy-image` job. Skipped silently when Docker isn't
  # installed (most dev laptops will hit this branch).
  if [[ "${SKIP_TRIVY_IMAGE:-0}" != "1" ]] && command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    step "trivy-image-build" _NEVER_SKIP docker build -t vizshift:local-ci .
    step "trivy-image"       _NEVER_SKIP trivy image --severity HIGH,CRITICAL --exit-code 1 --ignore-unfixed vizshift:local-ci
  elif [[ "${SKIP_TRIVY_IMAGE:-0}" != "1" ]]; then
    echo -e "  ${YELLOW}SKIP${RST}  trivy-image  ${DIM}(docker not running; CI is authoritative)${RST}"
    SKIPPED+=("trivy-image")
  fi
elif [[ "${SKIP_TRIVY:-0}" != "1" ]]; then
  echo -e "  ${YELLOW}SKIP${RST}  trivy-fs  ${DIM}(not installed; brew install trivy)${RST}"
  SKIPPED+=("trivy-fs")
fi

echo ""
if (( ${#FAILED[@]} > 0 )); then
  echo -e "${RED}FAILED:${RST} ${FAILED[*]}"
  echo -e "${DIM}Logs in: $LOGDIR${RST}"
  exit 1
fi
if (( ${#SKIPPED[@]} > 0 )); then
  echo -e "${YELLOW}Skipped:${RST} ${SKIPPED[*]}"
fi
echo -e "${GREEN}All required gates passed.${RST}"
exit 0
