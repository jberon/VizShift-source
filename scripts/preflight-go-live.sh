#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# VizShift — pre-go-live preflight check
#
# Reads `.env` (or whatever is in the current process env) and verifies every
# production boot guard PLUS every "must happen before go-live" item from
# docs/operator-handoff.md. Use this BEFORE flipping NODE_ENV=production
# so misconfiguration is caught in 5 seconds instead of a confusing crash.
#
# Usage:
#   ./scripts/preflight-go-live.sh                # reads ./.env
#   ./scripts/preflight-go-live.sh /path/to/.env  # reads a specific file
#   ENV_VAR1=... ENV_VAR2=... ./scripts/preflight-go-live.sh /dev/null
#                                                 # check live process env
#
# Exit codes:
#   0  — all guards pass; safe to flip NODE_ENV=production
#   1  — at least one BLOCKING guard fails (production refuses to boot)
#   2  — only WARNINGS (production boots but you're missing operational items
#        the customer committed to in docs/operator-handoff.md)
# -----------------------------------------------------------------------------
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${1:-$REPO_ROOT/.env}"

cyan()   { printf "\033[36m%s\033[0m\n" "$*"; }
green()  { printf "\033[32m  ✓ %s\033[0m\n" "$*"; }
yellow() { printf "\033[33m  ⚠ %s\033[0m\n" "$*"; }
red()    { printf "\033[31m  ✗ %s\033[0m\n" "$*" >&2; }
header() { printf "\n\033[1;36m▸ %s\033[0m\n" "$*"; }

BLOCKERS=0
WARNS=0

block() { red "$*"; BLOCKERS=$((BLOCKERS+1)); }
warn()  { yellow "$*"; WARNS=$((WARNS+1)); }
ok()    { green "$*"; }

# Load .env if it exists. We parse manually instead of `set -a; . "$ENV_FILE"`
# because real connection strings contain spaces (e.g. `User Id=sa`) and the
# shell will try to execute the part after the first space as a command.
if [ -f "$ENV_FILE" ] && [ "$ENV_FILE" != "/dev/null" ]; then
  cyan "Reading environment from: $ENV_FILE"
  while IFS= read -r line || [ -n "$line" ]; do
    # Skip blank lines and comments
    case "$line" in
      ''|\#*) continue ;;
    esac
    # Match KEY=VALUE (KEY must start with letter/underscore, then word chars)
    case "$line" in
      [A-Za-z_]*=*)
        key="${line%%=*}"
        value="${line#*=}"
        # Strip matching surrounding single or double quotes if present
        case "$value" in
          \"*\") value="${value#\"}"; value="${value%\"}" ;;
          \'*\') value="${value#\'}"; value="${value%\'}" ;;
        esac
        # Only export if not already set in the live env (live env wins so
        # `ENV_VAR=x ./preflight.sh` overrides .env, matching dotenv semantics)
        if [ -z "${!key+x}" ]; then
          export "$key=$value"
        fi
        ;;
    esac
  done < "$ENV_FILE"
else
  cyan "No .env file at $ENV_FILE — checking live process env only"
fi

# ─── Section 1: G9 boot guards (validateProductionSecrets) ─────────────────
header "1. Production boot guards (refuses to start otherwise)"

NODE_ENV="${NODE_ENV:-development}"
if [ "$NODE_ENV" = "production" ]; then
  ok "NODE_ENV=production"
else
  warn "NODE_ENV=$NODE_ENV (not production yet — flip when ready)"
fi

if [ -z "${SESSION_SECRET:-}" ] || [ "${SESSION_SECRET}" = "CHANGE_ME_to_a_long_random_value_at_least_32_chars" ]; then
  block "SESSION_SECRET unset or default — production refuses to boot (G9)"
elif [ "${#SESSION_SECRET}" -lt 32 ]; then
  block "SESSION_SECRET too short (${#SESSION_SECRET} chars; need ≥32) — production refuses to boot (G9)"
else
  ok "SESSION_SECRET set, ${#SESSION_SECRET} chars"
fi

if [ -z "${SHARED_GATE_PASSWORD:-}" ]; then
  block "SHARED_GATE_PASSWORD unset — production refuses to boot (G9)"
elif [ "${SHARED_GATE_PASSWORD}" = "vizshift" ]; then
  block "SHARED_GATE_PASSWORD=\"vizshift\" (default) — production refuses to boot (G9)"
elif [ "${#SHARED_GATE_PASSWORD}" -lt 12 ]; then
  block "SHARED_GATE_PASSWORD too short (${#SHARED_GATE_PASSWORD} chars; need ≥12) — production refuses to boot (G9)"
else
  ok "SHARED_GATE_PASSWORD set, ${#SHARED_GATE_PASSWORD} chars, not default"
fi

if [ -z "${MSSQL_CONNECTION_STRING:-}" ]; then
  block "MSSQL_CONNECTION_STRING unset — app cannot reach the database"
else
  ok "MSSQL_CONNECTION_STRING set"
fi

WORKER_MODE="${WORKER_MODE:-inline}"
PORTAL_ONLY="${PORTAL_ONLY:-false}"
if [ "$NODE_ENV" = "production" ] && [ "$WORKER_MODE" != "external" ] && [ "$WORKER_MODE" != "supervised" ] && [ "$PORTAL_ONLY" != "true" ]; then
  block "WORKER_MODE=$WORKER_MODE in production — production refuses to boot (Task #124). Set WORKER_MODE=supervised (app-managed worker child; npm run go-live sets it) or WORKER_MODE=external plus your own worker process."
else
  ok "WORKER_MODE=$WORKER_MODE"
fi

STORAGE_DRIVER="${STORAGE_DRIVER:-local}"
if [ "$STORAGE_DRIVER" = "s3" ] && [ "$NODE_ENV" = "production" ] && [ -z "${UPLOAD_MODE:-}" ]; then
  block "STORAGE_DRIVER=s3 in production but UPLOAD_MODE unset — production refuses to boot (Task #130). Set UPLOAD_MODE=server_mediated or presigned_put_with_sse_kms."
else
  ok "STORAGE_DRIVER=$STORAGE_DRIVER (UPLOAD_MODE=${UPLOAD_MODE:-n/a})"
fi

# ─── Section 2: Operator-handoff pre-go-live items ──────────────────────────
header "2. Operator-handoff items (docs/operator-handoff.md §1)"

SECRETS_PROVIDER="${SECRETS_PROVIDER:-env}"
if [ "$SECRETS_PROVIDER" = "vault" ]; then
  if [ -z "${VAULT_ADDR:-}" ] || [ -z "${VAULT_APPROLE_ROLE_ID:-}" ] || [ -z "${VAULT_APPROLE_SECRET_ID:-}" ]; then
    block "SECRETS_PROVIDER=vault but VAULT_ADDR / VAULT_APPROLE_ROLE_ID / VAULT_APPROLE_SECRET_ID missing"
  else
    ok "SECRETS_PROVIDER=vault, AppRole credentials present (handoff §1.5)"
  fi
elif [ "$SECRETS_PROVIDER" = "cyberark" ]; then
  ok "SECRETS_PROVIDER=cyberark (stub — verify with operator-handoff §1.5)"
else
  warn "SECRETS_PROVIDER=env — secrets in .env, not Vault. Required by handoff §1.5 before go-live."
fi

# KEK / HSM provider (Task #73). Provider names and env vars must match
# server/services/kek/provider.ts exactly: KEK_PROVIDER=azure needs
# AZURE_KEY_VAULT_URL + AZURE_KEY_NAME (+ optional AZURE_KEY_VERSION);
# KEK_PROVIDER=thales needs THALES_CIPHERTRUST_URL + THALES_KEY_NAME +
# THALES_API_TOKEN (+ optional THALES_KEY_VERSION).
KEK_PROVIDER="${KEK_PROVIDER:-local}"
case "$KEK_PROVIDER" in
  azure)
    if [ -z "${AZURE_KEY_VAULT_URL:-}" ] || [ -z "${AZURE_KEY_NAME:-}" ]; then
      block "KEK_PROVIDER=azure but AZURE_KEY_VAULT_URL / AZURE_KEY_NAME missing"
    else
      ok "KEK_PROVIDER=azure, key URI present (handoff §2.1)"
    fi
    ;;
  thales)
    if [ -z "${THALES_CIPHERTRUST_URL:-}" ] || [ -z "${THALES_API_TOKEN:-}" ] || [ -z "${THALES_KEY_NAME:-}" ]; then
      block "KEK_PROVIDER=thales but THALES_CIPHERTRUST_URL / THALES_API_TOKEN / THALES_KEY_NAME missing"
    else
      ok "KEK_PROVIDER=thales configured (handoff §2.1)"
    fi
    ;;
  local)
    warn "KEK_PROVIDER=local — envelope encryption uses a local DEK-wrapping key. Handoff §2.1 requires HSM (Azure Key Vault or Thales) before go-live."
    ;;
  azure_key_vault|thales_ciphertrust)
    block "KEK_PROVIDER=$KEK_PROVIDER is not a valid provider name — the server only accepts local|azure|thales and will refuse to start (see docs/encryption.md)"
    ;;
  *)
    warn "KEK_PROVIDER=$KEK_PROVIDER (unrecognized; verify against docs/encryption.md)"
    ;;
esac

# SSO (Sprint #9 + #11)
HAS_OIDC="false"
HAS_SAML="false"
[ -n "${OIDC_ISSUER_URL:-}" ] && [ -n "${OIDC_CLIENT_ID:-}" ] && [ -n "${OIDC_CLIENT_SECRET:-}" ] && HAS_OIDC="true"
[ -n "${SAML_ENTRY_POINT:-}" ] && [ -n "${SAML_ISSUER:-}" ] && [ -n "${SAML_IDP_CERT:-}" ] && HAS_SAML="true"
if [ "$HAS_OIDC" = "true" ] || [ "$HAS_SAML" = "true" ]; then
  ok "SSO configured (OIDC=$HAS_OIDC SAML=$HAS_SAML) (handoff §1.4)"
else
  warn "Neither OIDC nor SAML configured — only local Passport accounts work. Handoff §1.4 requires SSO before go-live."
fi

# Local-account surface: open self-registration was removed (Task #279).
# Local accounts come only from first-run bootstrap, admin invite links, or
# SSO JIT provisioning — no env flag needed.
ok "No open self-registration (local accounts: bootstrap, admin invites, SSO JIT only)"

# AI provider (optional but verify)
AI_PROVIDER="${AI_PROVIDER:-openai}"
if [ -n "${OPENAI_API_KEY:-}" ] || [ -n "${AZURE_OPENAI_ENDPOINT:-}" ]; then
  ok "AI provider configured ($AI_PROVIDER) — verify it's a customer-controlled tenant (handoff §2.5)"
else
  warn "No AI provider configured — AI endpoints return AI_NOT_CONFIGURED. OK to skip if AI features unused."
fi

# ─── Section 3: Sidecar fleets (Task #143) ───────────────────────────────────
header "3. Sidecar fleets (postprocess + visual-fidelity)"

if [ -n "${POSTPROCESS_SERVICE_TOKEN:-}" ]; then
  ok "POSTPROCESS_SERVICE_TOKEN set — pbix-postprocess sidecar is enabled"
else
  warn "POSTPROCESS_SERVICE_TOKEN unset — pbix-postprocess sidecar disabled (jobs ship as 'completed' without theme/measure-naming postprocess; per Task #129 fail-closed gate, fine if intentional)"
fi
if [ -n "${VISUAL_FIDELITY_SERVICE_TOKEN:-}" ]; then
  ok "VISUAL_FIDELITY_SERVICE_TOKEN set — visual-fidelity sidecar is enabled"
else
  warn "VISUAL_FIDELITY_SERVICE_TOKEN unset — visual-fidelity sidecar disabled (no PBIX-vs-QVF visual diff; analysts review manually)"
fi

# Live reachability probe — only if SMOKE_BASE_URL is set (signals a
# running instance is available for an end-to-end check).
if [ -n "${SMOKE_BASE_URL:-}" ]; then
  PROBE_URL="${SMOKE_BASE_URL%/}/api/health"
  if command -v curl >/dev/null 2>&1; then
    HEALTH_JSON=$(curl -fsS --max-time 5 "$PROBE_URL" 2>/dev/null || echo "")
    if [ -z "$HEALTH_JSON" ]; then
      warn "/api/health unreachable at $PROBE_URL (will skip live sidecar probe)"
    else
      SC_STATUS=$(printf '%s' "$HEALTH_JSON" | grep -o '"sidecars":{"status":"[^"]*"' | head -1 | sed 's/.*"status":"//;s/"//' )
      case "${SC_STATUS:-}" in
        ok)             ok "live: sidecar fleets reachable" ;;
        not_configured) warn "live: sidecars reported not_configured by /api/health" ;;
        degraded)       warn "live: /api/health reports sidecars degraded — verify postprocess/visual-fidelity VMs" ;;
        *)              warn "live: could not parse sidecars from /api/health response" ;;
      esac
    fi

    # End-to-end conversion smoke
    if command -v npx >/dev/null 2>&1 && [ -f e2e/fixtures/tiny.qvf ]; then
      if SMOKE_BASE_URL="$SMOKE_BASE_URL" npx --yes tsx scripts/smoke-conversion.ts >/tmp/qs-smoke.log 2>&1; then
        ok "live: end-to-end conversion smoke passed (tiny.qvf → PBIX)"
      else
        warn "live: end-to-end conversion smoke FAILED (see /tmp/qs-smoke.log)"
      fi
    fi
  fi
else
  yellow "  (set SMOKE_BASE_URL=http://localhost:5000 to also run live /api/health + end-to-end conversion smoke)"
fi

# ─── Section 4: Operational items I can't verify from env alone ─────────────
header "4. Operational items requiring human verification (handoff §2)"

cat <<'EOF'
  ☐ HTTPS termination at nginx/F5 in front of port 5000 (handoff §1.7)
       — session cookie is Secure:true in prod; won't persist over plain HTTP
  ☐ S3 bucket policy denies non-SSE-KMS PutObject (Task #130, handoff §2.1)
  ☐ Audit-bucket-encryption hourly cronjob scheduled (Task #130)
  ☐ Nightly BACKUP DATABASE (sqlcmd) + storage rsync configured
  ☐ Signed DR exercise run + evidence archived (handoff §2.3, project #141)
  ☐ Per-org PHI policy commissioned in /admin/phi-policy (handoff §2.5)
  ☐ AD/Entra group → role mapping reviewed in /admin/group-role-mapping
  ☐ 60-day pilot scheduled (docs/pilot-charter.md, handoff §1.15)
  ☐ Signed go-live checklist on file (docs/go-live-signoff.pdf)
EOF

# ─── Summary ────────────────────────────────────────────────────────────────
header "Summary"

if [ "$BLOCKERS" -gt 0 ]; then
  red   "$BLOCKERS BLOCKING issue(s) — production WILL refuse to boot."
  [ "$WARNS" -gt 0 ] && yellow "$WARNS warning(s) — operational items per docs/operator-handoff.md"
  exit 1
elif [ "$WARNS" -gt 0 ]; then
  yellow "0 blocking issues. $WARNS warning(s) — operational items per docs/operator-handoff.md"
  yellow "Production will boot, but you have not satisfied every handoff §1 / §2 item yet."
  exit 2
else
  green "All checks passed. Safe to flip NODE_ENV=production."
  exit 0
fi
