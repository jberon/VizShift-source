#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# VizShift — one-command installer
#
# Goal: take a platform engineer from a fresh `git clone` (or unzipped
# source bundle) to a running VizShift instance in under 10 minutes, with
# zero hand-editing of .env.
#
# What it does:
#   1. Verifies prerequisites (node 20+, npm, openssl).
#   2. Asks which install shape you want:
#        LOCAL (default)  — embedded database, zero configuration. Skips
#                           straight to `npm install` and prints the start
#                           commands; no .env, no SQL Server, no migrations.
#        ENTERPRISE (sql) — continues with the steps below:
#          a. Creates .env from .env.example if missing, generating strong
#             values for SESSION_SECRET, SHARED_GATE_PASSWORD, and
#             MSSQL_SA_PASSWORD.
#          b. Asks how to run SQL Server: docker-compose (started for you)
#             or an external SQL Server (paste a connection string).
#          c. Runs `npm install`.
#          d. Runs the SQL Server migration (`scripts/mssql-migrate.ts`).
#          e. Prints next-step instructions (npm run dev / docker compose up).
#
# This installer ONLY targets the demo / single-VM / evaluation shape.
# For production use the Helm chart at deploy/helm/vizshift/
# and follow docs/operator-handoff.md.
# -----------------------------------------------------------------------------

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

cyan()   { printf "\033[36m%s\033[0m\n" "$*"; }
green()  { printf "\033[32m%s\033[0m\n" "$*"; }
yellow() { printf "\033[33m%s\033[0m\n" "$*"; }
red()    { printf "\033[31m%s\033[0m\n" "$*" >&2; }

step()   { printf "\n\033[1;36m▸ %s\033[0m\n" "$*"; }
fail()   { red "ERROR: $*"; exit 1; }

# ─── Step 1: prerequisites ──────────────────────────────────────────────────
step "Checking prerequisites"

command -v node    >/dev/null 2>&1 || fail "node 20+ is required (https://nodejs.org)"
command -v npm     >/dev/null 2>&1 || fail "npm is required (ships with node)"
command -v openssl >/dev/null 2>&1 || fail "openssl is required for secret generation"

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  fail "node 20+ required (found v$(node -v))"
fi
green "✓ node $(node -v), npm $(npm -v), openssl $(openssl version | awk '{print $2}')"

HAS_DOCKER=0
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  HAS_DOCKER=1
  green "✓ docker available ($(docker --version | awk '{print $3}' | tr -d ','))"
else
  yellow "• docker not detected (fine for local mode; enterprise mode then needs an external SQL Server)"
fi

# ─── Step 2: choose install mode ────────────────────────────────────────────
step "Choose install mode"
echo "  [1] Local (recommended) — embedded database, zero configuration."
echo "      One analyst on one machine. No .env, no SQL Server, no migrations."
echo "  [2] Enterprise / shared — SQL Server 2016+ (docker-compose or external)."
read -r -p "Choice [1]: " MODE_CHOICE
MODE_CHOICE="${MODE_CHOICE:-1}"

if [ "$MODE_CHOICE" = "1" ]; then
  step "Local mode: nothing to configure"
  echo "  • The embedded database creates and migrates itself on first start"
  echo "  • A session secret is minted automatically into the resolved local data directory"
  echo "  • No sign-in: local installs run in single-user mode and open straight into the app"

  step "Installing npm dependencies (this takes a couple of minutes)"
  npm install --no-audit --no-fund

  step "Done! One command starts VizShift"
  cat <<EOF

  Run the production build (recommended; builds itself on first start):
    $(green "npm start")

  Or the dev server (evaluation/hacking):
    $(green "npm run dev")

  Open in browser:
    $(green "http://localhost:5000")

  No sign-in, no account setup — you land straight in the app. Storage paths
  depend on the source runtime/configuration; do not assume database, uploads,
  and backups all live in ./data. Use the documented backup controls.

EOF
  exit 0
fi

# ─── Enterprise mode: generate .env if missing ──────────────────────────────
step "Generating .env"

if [ -f .env ]; then
  yellow "• .env already exists — leaving it as-is"
  yellow "  (delete .env first if you want a fresh install)"
else
  [ -f .env.example ] || fail ".env.example missing — wrong directory?"
  cp .env.example .env

  SESSION_SECRET="$(openssl rand -hex 32)"
  GATE_PW="$(openssl rand -base64 18 | tr -d '/+=' | head -c 18)"
  # SQL Server SA password complexity: >=8 chars, upper+lower+digit+special.
  # Build deterministically from random base64 + a fixed special char.
  SA_PW="$(openssl rand -base64 18 | tr -d '/+=' | head -c 18)Aa1!"

  # Replace placeholders in .env (portable sed for both GNU + BSD)
  if sed --version >/dev/null 2>&1; then
    SED_INPLACE=(sed -i)
  else
    SED_INPLACE=(sed -i '')
  fi

  "${SED_INPLACE[@]}" "s|^SESSION_SECRET=.*|SESSION_SECRET=${SESSION_SECRET}|" .env
  "${SED_INPLACE[@]}" "s|^MSSQL_SA_PASSWORD=.*|MSSQL_SA_PASSWORD=${SA_PW}|" .env
  "${SED_INPLACE[@]}" "s|^# SHARED_GATE_PASSWORD=.*|SHARED_GATE_PASSWORD=${GATE_PW}|" .env

  green "✓ .env created with generated secrets"
  green "  • SESSION_SECRET:        (64-char hex, in .env)"
  green "  • MSSQL_SA_PASSWORD:     ${SA_PW}"
  green "  • SHARED_GATE_PASSWORD:  ${GATE_PW}    ← needed to download source bundles"
fi

# ─── Step 3: pick the SQL Server source ─────────────────────────────────────
step "How do you want to run SQL Server?"

if grep -qE '^MSSQL_CONNECTION_STRING=.+' .env; then
  CURRENT_CONN="$(grep -E '^MSSQL_CONNECTION_STRING=' .env | head -1 | cut -d= -f2-)"
  yellow "• MSSQL_CONNECTION_STRING already set in .env — using it as-is"
  echo "  $CURRENT_CONN" | head -c 80; echo "…"
  DB_MODE="external"
else
  echo "  [1] Use docker-compose to spin up SQL Server 2022 (Developer edition, free) — recommended for demo"
  echo "  [2] Connect to an existing SQL Server I'll paste a connection string for"
  if [ "$HAS_DOCKER" -eq 0 ]; then
    yellow "  (option [1] requires docker, which I didn't find — defaulting to [2])"
    DB_CHOICE=2
  else
    read -r -p "Choice [1]: " DB_CHOICE
    DB_CHOICE="${DB_CHOICE:-1}"
  fi

  if [ "$DB_CHOICE" = "1" ]; then
    DB_MODE="docker"
    green "✓ Will use docker-compose (the app will reach SQL Server at mssql:1433)"
    # The compose file builds MSSQL_CONNECTION_STRING from MSSQL_SA_PASSWORD at
    # runtime — no need to write it to .env.
  else
    DB_MODE="external"
    echo
    echo "  Paste your SQL Server connection string. Two formats accepted:"
    echo "    ADO:  Server=host,1433;Database=vizshift;User Id=sa;Password=...;TrustServerCertificate=true;Encrypt=true"
    echo "    URL:  sqlserver://host:1433;database=vizshift;user=sa;password=...;encrypt=true"
    read -r -p "MSSQL_CONNECTION_STRING: " CONN_STR
    [ -n "$CONN_STR" ] || fail "Connection string is required"
    # Append to .env (don't sed-replace — preserves the example commented-out line above)
    # DB_PROVIDER=mssql is required: enterprise mode is always explicit, and a
    # connection string without it is refused at boot rather than guessed at.
    printf '\nDB_PROVIDER=mssql\nMSSQL_CONNECTION_STRING=%s\n' "$CONN_STR" >> .env
    green "✓ DB_PROVIDER=mssql + MSSQL_CONNECTION_STRING written to .env"
  fi
fi

# ─── Step 4: install npm deps ───────────────────────────────────────────────
step "Installing npm dependencies (this takes a couple of minutes)"
npm install --no-audit --no-fund

# ─── Step 5: validate connection + create DB (external mode) ───────────────
if [ "$DB_MODE" = "external" ]; then
  step "Validating the SQL Server connection"
  # setup-db.ts reads MSSQL_CONNECTION_STRING from .env (via server/loadEnv),
  # connects to master with friendly error messages, and creates the target
  # database if it doesn't exist. Fails fast here on a typo'd connection
  # string, before the migration runner.
  npx tsx scripts/setup-db.ts || fail "Fix the connection string in .env (MSSQL_CONNECTION_STRING) and re-run ./install.sh"
fi

# ─── Step 6: run migrations ─────────────────────────────────────────────────
step "Running SQL Server schema migrations"

if [ "$DB_MODE" = "docker" ]; then
  yellow "• Starting SQL Server container first (docker compose up -d mssql)…"
  docker compose up -d mssql

  # Wait for healthcheck to flip to healthy (compose's healthcheck runs sqlcmd)
  yellow "• Waiting for SQL Server to be healthy (typically 30-60s)…"
  for i in $(seq 1 24); do
    STATUS="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q mssql)" 2>/dev/null || echo unknown)"
    if [ "$STATUS" = "healthy" ]; then
      green "✓ SQL Server is healthy"
      break
    fi
    sleep 5
    if [ "$i" = "24" ]; then
      fail "SQL Server didn't become healthy in 2 minutes. Check 'docker compose logs mssql'."
    fi
  done

  # Build connection string from .env's SA password and run migrations against
  # the host-port-mapped container (compose maps mssql internally on its own
  # network; we run the migration from the host, so reach it via localhost).
  SA_PW="$(grep -E '^MSSQL_SA_PASSWORD=' .env | head -1 | cut -d= -f2-)"
  export MSSQL_CONNECTION_STRING="Server=localhost,1433;Database=master;User Id=sa;Password=${SA_PW};TrustServerCertificate=true;Encrypt=true"

  # Create the vizshift database first (migrations assume it exists)
  yellow "• Creating vizshift database if it doesn't exist…"
  docker compose exec -T mssql /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$SA_PW" -No \
    -Q "IF DB_ID('vizshift') IS NULL CREATE DATABASE vizshift;" \
    || fail "Could not create vizshift database"

  export MSSQL_CONNECTION_STRING="Server=localhost,1433;Database=vizshift;User Id=sa;Password=${SA_PW};TrustServerCertificate=true;Encrypt=true"
fi

# On a fresh (empty) database the runner applies every migration with no
# approver env var (ledger records applied_by='fresh-install'); on a non-empty
# database, forward-only migrations still require MIGRATION_FORWARD_ONLY_APPROVER
# per MIGRATIONS_POLICY.md. The runner reads .env itself (server/loadEnv).
npx tsx scripts/mssql-migrate.ts || fail "Migration failed — see output above"
green "✓ Schema is up to date"

# ─── Step 7: next steps ─────────────────────────────────────────────────────
step "Done! Here's how to start VizShift"

if [ "$DB_MODE" = "docker" ]; then
  cat <<EOF

  Start the full stack (app + worker + SQL Server):
    $(green "docker compose up -d --build")

  Watch logs:
    $(green "docker compose logs -f app")

  Open in browser:
    $(green "http://localhost:5000")

  Stop:
    $(green "docker compose down")

  Wipe data and start fresh:
    $(green "docker compose down -v")

EOF
else
  cat <<EOF

  Start the dev server (good for evaluation):
    $(green "npm run dev")

  Or run the production build (builds automatically on first start):
    $(green "npm start")

  Going to production on this host? One command finishes the boot-guard
  setup (generates secrets, sets WORKER_MODE=supervised, flips
  NODE_ENV=production) and prints anything left to do:
    $(green "npm run go-live")

  Open in browser:
    $(green "http://localhost:5000")

EOF
fi

cat <<EOF
  First-login notes:
    • First administrator: open VizShift in your browser — a fresh, empty
      database shows a one-time setup screen that creates the admin account
      right in the UI (it disappears permanently once the first user exists).
      Headless/automated installs can run instead:
        npx tsx server/cli.ts create-admin     (from source)
        node dist/cli.cjs create-admin         (from a production build)
      There is no open self-registration — additional users come from admin
      invite links (/admin/users) or SSO just-in-time provisioning.
    • The download gate password is in .env as SHARED_GATE_PASSWORD.
    • AI features are off until you paste an OPENAI_API_KEY into the
      admin UI at /admin/ai or set it in .env.
    • Going to production on a single host: run  npm run go-live  — it
      patches .env to pass the production boot guard (the app then runs
      and supervises its own conversion worker) and prints the one manual
      step left: HTTPS in front.
    • For production scale-out, use the Helm chart at
      deploy/helm/vizshift/ and follow docs/operator-handoff.md.
    • Something not working, now or later? Run the one-pass health check:
        npx tsx scripts/doctor.ts
      It verifies Node, dependencies, .env completeness, SQL Server
      reachability, migrations, and storage — with a fix for each failure.

EOF
green "Welcome to VizShift."
