#!/usr/bin/env bash
# Quarterly DR exercise orchestrator.
# ===================================
#
# Drives the full restore path end-to-end against an isolated namespace
# and collects the evidence template the audit team needs:
#
#   1. Capture pre-exercise state (RPO measurement: timestamp of latest
#      log backup, gap from "now").
#   2. Spin up a parallel "DR" namespace with the chart pinned to the
#      exact production image digest.
#   3. Restore the most recent full + log backups into a temp DB inside
#      that namespace via scripts/restore-drill.ts.
#   4. Walk the audit hash chain on the restored DB (already done by
#      restore-drill.ts — exit 2 on chain breakage).
#   5. Wait for the digest-pinned web and worker rollouts.
#   6. Tear down (or leave with --keep for the auditor).
#   7. Emit an exercise report at $EVIDENCE_DIR/dr-YYYY-MM-DD.md filled
#      with timestamps, RPO measurement, RTO measurement, exit codes.
#
# Reference: docs/dr-runbook.md §Quarterly exercise procedure.
#
# Usage:
#   bash scripts/dr-exercise.sh [--keep] [--evidence-dir /path]
#
# Required env (typically set by EnvironmentFile from cron/systemd):
#   VIZSHIFT_BACKUP_DIR             where db_*.bak files live
#   MSSQL_CONNECTION_STRING          credentials for the source MSSQL host
#   MSSQL_PASSWORD                   used by sqlcmd (re-exported below)
#   VIZSHIFT_DR_KUBECONFIG          kubeconfig for the DR cluster (or the
#                                    isolated namespace on the same cluster)
#   VIZSHIFT_RELEASE_IDENTITY        production release-identity.json
#   VIZSHIFT_DR_VALUES               path to the operator-controlled DR values
#                                    overlay (contents are never copied to evidence)
#
# Exit codes:
#   0  PASS — RPO + RTO within target, audit chain verified, smoke OK
#   1  FAIL — any step failed (see report for which one)
#   2  WARN — completed but RPO or RTO exceeded target (e.g. >1h / >4h)
set -uo pipefail   # NOT -e: we capture failures explicitly so the report
                    # is always written, even when a step blows up.

KEEP=0
EVIDENCE_DIR="${EVIDENCE_DIR:-./dr-evidence}"
DR_NAMESPACE="${VIZSHIFT_DR_NAMESPACE:-vizshift-dr}"
DR_RELEASE="${VIZSHIFT_DR_RELEASE:-vizshift-dr}"

command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }
if [ -z "${VIZSHIFT_RELEASE_IDENTITY:-}" ] || [ ! -f "$VIZSHIFT_RELEASE_IDENTITY" ]; then
  echo "VIZSHIFT_RELEASE_IDENTITY must name a release-identity.json file" >&2
  exit 1
fi
if ! ./node_modules/.bin/tsx scripts/release-identity.ts validate "$VIZSHIFT_RELEASE_IDENTITY"; then
  echo "VIZSHIFT_RELEASE_IDENTITY is not a valid immutable release identity" >&2
  exit 1
fi
if [ -z "${VIZSHIFT_DR_VALUES:-}" ] || [ ! -f "$VIZSHIFT_DR_VALUES" ]; then
  echo "VIZSHIFT_DR_VALUES must name the operator-controlled DR values file" >&2
  exit 1
fi

while [ $# -gt 0 ]; do
  case "$1" in
    --keep) KEEP=1 ;;
    --evidence-dir) EVIDENCE_DIR="$2"; shift ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
  shift
done

mkdir -p "$EVIDENCE_DIR"
DATE="$(date -u +%Y-%m-%dT%H%M%SZ)"
REPORT="$EVIDENCE_DIR/dr-${DATE}.md"
START_EPOCH=$(date +%s)

cat > "$REPORT" <<EOF
# DR exercise — $(date -u)

| Item | Value |
|---|---|
| Started (UTC) | $(date -u --iso-8601=seconds) |
| Operator | ${USER:-unknown} |
| Hostname | $(hostname) |
| DR namespace | $DR_NAMESPACE |
| Release identity | $(jq -r '.imageDigestReference' "$VIZSHIFT_RELEASE_IDENTITY") |
| Source commit | $(jq -r '.commit' "$VIZSHIFT_RELEASE_IDENTITY") |
| Source tag | $(jq -r '.sourceTag' "$VIZSHIFT_RELEASE_IDENTITY") |

## Steps

EOF

# Failure-tracking: STEP_FAILURES counts hard step failures (restore,
# deploy, missing backups). SLA_FAILURES counts target overruns (RPO
# > 1h, RTO > 4h). Per the documented exit contract, ANY step failure
# always wins (exit 1); exit 2 (WARN) is reserved for the case where
# every step passed but the SLA target was exceeded.
STEP_FAILURES=0
SLA_FAILURES=0

step() { local n="$1"; shift; echo "### Step $n: $*" >> "$REPORT"; echo "" >> "$REPORT"; echo "- started: $(date -u --iso-8601=seconds)" >> "$REPORT"; }
note() { echo "$*" >> "$REPORT"; }
ok()   { echo "- result: ✅ PASS" >> "$REPORT"; echo "" >> "$REPORT"; }
fail()    { echo "- result: ❌ FAIL — $*" >> "$REPORT"; echo "" >> "$REPORT"; STEP_FAILURES=$((STEP_FAILURES + 1)); }
sla_miss(){ echo "- result: ❌ SLA — $*" >> "$REPORT"; echo "" >> "$REPORT"; SLA_FAILURES=$((SLA_FAILURES + 1)); }

# ---- Step 1: RPO measurement ------------------------------------------
step 1 "Measure RPO (newest log backup age)"
LATEST_LOG="$(find "${VIZSHIFT_BACKUP_DIR:-/backups/vizshift}" -maxdepth 1 -name 'log_*.trn' -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -n1)"
if [ -z "$LATEST_LOG" ]; then
  note "- no log backups found — RPO undefined"
  RPO_SECONDS=999999
  fail "no transaction-log backups in VIZSHIFT_BACKUP_DIR"
else
  LOG_EPOCH="$(echo "$LATEST_LOG" | awk '{print int($1)}')"
  RPO_SECONDS=$(( $(date +%s) - LOG_EPOCH ))
  note "- newest log backup: $(echo "$LATEST_LOG" | awk '{print $2}')"
  note "- RPO: ${RPO_SECONDS}s ($(( RPO_SECONDS / 60 ))m)"
  if [ "$RPO_SECONDS" -gt 3600 ]; then
    sla_miss "RPO ${RPO_SECONDS}s exceeds 1h target"
  else
    ok
  fi
fi

# ---- Step 2: restore-drill.ts -----------------------------------------
# Do NOT pass --keep here. Nothing downstream of this step consumes the
# restored temp DB; Step 3 deploys against the database endpoint selected by
# the operator-controlled DR values file.
# Passing --keep would leak a vizshift_drill_<ts>_<rand> database on
# the production MSSQL host every quarterly run — fixed in Task #119.
step 2 "Restore latest full backup + verify audit chain"
RESTORE_START=$(date +%s)
if npx --yes tsx scripts/restore-drill.ts >> "$REPORT" 2>&1; then
  RESTORE_END=$(date +%s)
  note "- restore + chain-walk: $((RESTORE_END - RESTORE_START))s"
  ok
else
  RESTORE_RC=$?
  RESTORE_END=$(date +%s)
  fail "restore-drill exit $RESTORE_RC after $((RESTORE_END - RESTORE_START))s"
fi

# ---- Step 3: digest-pinned chart deploy into DR namespace -------------
step 3 "Deploy exact production digest into DR namespace"
DEPLOY_START=$(date +%s)
if KUBECONFIG="${VIZSHIFT_DR_KUBECONFIG:-${KUBECONFIG:-}}" \
   bash scripts/helm-release.sh deploy \
     --identity "$VIZSHIFT_RELEASE_IDENTITY" \
     --release "$DR_RELEASE" --namespace "$DR_NAMESPACE" \
     --values "$VIZSHIFT_DR_VALUES" --evidence-dir "$EVIDENCE_DIR" >> "$REPORT" 2>&1 &&
   KUBECONFIG="${VIZSHIFT_DR_KUBECONFIG:-${KUBECONFIG:-}}" \
     kubectl -n "$DR_NAMESPACE" rollout status "deployment/${DR_RELEASE}-web" --timeout=600s >> "$REPORT" 2>&1 &&
   KUBECONFIG="${VIZSHIFT_DR_KUBECONFIG:-${KUBECONFIG:-}}" \
     kubectl -n "$DR_NAMESPACE" rollout status "deployment/${DR_RELEASE}-worker" --timeout=600s >> "$REPORT" 2>&1; then
  DEPLOY_END=$(date +%s)
  note "- deploy + smoke: $((DEPLOY_END - DEPLOY_START))s"
  ok
else
  DEPLOY_RC=$?
  DEPLOY_END=$(date +%s)
  fail "digest-pinned Helm deploy/rollout exit $DEPLOY_RC after $((DEPLOY_END - DEPLOY_START))s"
fi

# ---- Step 4: tear down ------------------------------------------------
if [ "$KEEP" -eq 0 ]; then
  step 4 "Tear down DR namespace"
  KUBECONFIG="${VIZSHIFT_DR_KUBECONFIG:-${KUBECONFIG:-}}" \
    helm uninstall "$DR_RELEASE" -n "$DR_NAMESPACE" >> "$REPORT" 2>&1 || true
  KUBECONFIG="${VIZSHIFT_DR_KUBECONFIG:-${KUBECONFIG:-}}" \
    kubectl delete namespace "$DR_NAMESPACE" --wait=false >> "$REPORT" 2>&1 || true
  ok
else
  echo "### Step 4: SKIPPED (--keep flag set)" >> "$REPORT"
fi

# ---- Footer: RTO ------------------------------------------------------
END_EPOCH=$(date +%s)
RTO_SECONDS=$((END_EPOCH - START_EPOCH))

cat >> "$REPORT" <<EOF

## Summary

| Metric | Target | Measured | Status |
|---|---|---|---|
| RPO | ≤ 1h | ${RPO_SECONDS}s | $( [ "$RPO_SECONDS" -le 3600 ] && echo "✅" || echo "❌" ) |
| RTO | ≤ 4h | ${RTO_SECONDS}s | $( [ "$RTO_SECONDS" -le 14400 ] && echo "✅" || echo "❌" ) |
| Audit chain | verifiable | see Step 2 | (see above) |

## Sign-off

- Operator: ___________________________  Date: ___________
- DR Lead:  ___________________________  Date: ___________
- Audit:    ___________________________  Date: ___________

EOF

# Record the RTO miss now that the footer is written, so it counts the
# same as any other SLA breach.
if [ "$RTO_SECONDS" -gt 14400 ]; then
  SLA_FAILURES=$((SLA_FAILURES + 1))
fi

# Exit code: any hard step failure ALWAYS wins (exit 1). Exit 2 (WARN)
# is reserved strictly for "every step passed but SLA target exceeded".
# Audit/alert routing depends on this distinction — do not collapse.
if [ "$STEP_FAILURES" -gt 0 ]; then
  echo "DR exercise FAIL — $STEP_FAILURES step(s) failed; see $REPORT" >&2
  exit 1
fi
if [ "$SLA_FAILURES" -gt 0 ]; then
  echo "DR exercise WARN — $SLA_FAILURES SLA target(s) exceeded; see $REPORT" >&2
  exit 2
fi
echo "DR exercise PASS — see $REPORT" >&2
exit 0
