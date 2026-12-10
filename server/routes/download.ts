import type { Express, Request, Response } from "express";
import archiver from "archiver";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { ping as dbPing } from "../db";
import { getStorageAdapter } from "../storage-adapter";
import { requireGate } from "../middleware/gate";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { getClientInfo } from "./clientInfo";
import { logSafeError } from "../services/logSafeError";
import { inspectWindowsRelease } from "../releases/windows";
import { refreshWindowsSecurity } from "../releases/windowsSecurity";
import { openVerifiedWindowsArchive } from "../releases/windowsDownload";
import { WINDOWS_SECURITY_REFRESH_PATH } from "@shared/windowsRelease";
import { registerDesktopRoutes } from "../desktop/routes";
import {
  RUNTIME_STATE_DIRS,
  RUNTIME_STATE_TOP_LEVEL_DIRS,
  RUNTIME_STATE_FILE_PATTERNS,
} from "@shared/sourceZipExclusions";

const PROJECT_ROOT = path.resolve(process.cwd());
// A Developer / IT source ZIP is executable only when both Node entrypoints
// and the package/client bootstrap they depend on are present. Compiled
// Windows packages intentionally omit these files and must not advertise an
// incomplete archive whose generated launcher can never start.
const REQUIRED_SOURCE_ENTRY_FILES = [
  "package.json",
  "server/index.ts",
  "client/index.html",
  "client/src/main.tsx",
] as const;

function sourceExportAvailable(root: string): boolean {
  return REQUIRED_SOURCE_ENTRY_FILES.every((entry) =>
    fs.existsSync(path.join(root, ...entry.split("/"))),
  );
}

// Runtime-state exclusions (instance data whose leak would hand a
// customer this instance's contents) live in
// shared/sourceZipExclusions.ts, the single source of truth also used by
// the post-publish live probe (scripts/probe-live-portal.ts). Add new
// runtime-state exclusions THERE, not here, so the probe covers them
// automatically. Build junk below is not a leak class and stays local.
const EXCLUDE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".cache",
  ".local",
  ".upm",
  ".config",
  "coverage",
  ".vite",
  "tmp",
  ".replit_workspace",
  "attached_assets",
  ...RUNTIME_STATE_DIRS,
]);

// Top-level-only exclusions — see shared/sourceZipExclusions.ts for why
// these names are runtime roots ONLY at the project root.
const EXCLUDE_TOP_LEVEL_DIRS = new Set<string>([
  ...RUNTIME_STATE_TOP_LEVEL_DIRS,
  "releases",
  ".windows-build",
]);

const EXCLUDE_FILE_PATTERNS = [
  ...RUNTIME_STATE_FILE_PATTERNS,
  /\.log$/,
  /\.DS_Store$/,
];

const EXCLUDE_TOP_LEVEL_FILES = new Set(["LOCAL_SETUP.md", "setup.ps1", "Setup VizShift.cmd", "Start VizShift.cmd"]);

function shouldIncludeEntry(relativePath: string, isDir: boolean): boolean {
  const segments = relativePath.split(path.sep);
  if (EXCLUDE_TOP_LEVEL_DIRS.has(segments[0])) return false;
  for (const seg of segments) {
    if (EXCLUDE_DIRS.has(seg)) return false;
  }
  if (!isDir) {
    const base = path.basename(relativePath);
    for (const pat of EXCLUDE_FILE_PATTERNS) {
      if (pat.test(base)) return false;
    }
    if (segments.length === 1 && EXCLUDE_TOP_LEVEL_FILES.has(base)) return false;
  }
  return true;
}

function walk(dir: string, baseDir: string, archive: archiver.Archiver): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full);
    if (!shouldIncludeEntry(rel, entry.isDirectory())) continue;
    if (entry.isDirectory()) {
      walk(full, baseDir, archive);
    } else if (entry.isFile()) {
      archive.file(full, { name: rel });
    }
  }
}

function buildEnvFile(sessionSecret: string): string {
  return `# VizShift environment — ENTERPRISE (SQL Server) installs only.
# A local single-user install needs NO .env at all: with no configuration,
# VizShift boots against its embedded database and mints its own secrets.
# Replace the values in MSSQL_CONNECTION_STRING with your SQL Server
# instance details. SQL Server 2016 or later is required (ISJSON, CTEs,
# READPAST hint). DB_PROVIDER=mssql is required — enterprise mode is always
# explicit; a connection string without it is refused at boot rather than
# guessed at.
DB_PROVIDER=mssql
MSSQL_CONNECTION_STRING=Server=localhost,1433;Database=vizshift;User Id=vizshift;Password=ChangeMe!;Encrypt=true;TrustServerCertificate=true
SESSION_SECRET=${sessionSecret}
NODE_ENV=development

# Local object storage (uploaded QVD/QVW/QVF files live here).
# STORAGE_DRIVER defaults to 'local'; LOCAL_STORAGE_DIR defaults to ./data/storage.
# STORAGE_DRIVER=local
# LOCAL_STORAGE_DIR=./data/storage
`;
}

const SETUP_PS1 = `# VizShift - Developer / IT source setup (not the self-contained Windows app)
# Usage:  Right-click setup.ps1 -> Run with PowerShell
#   (or) From PowerShell:  .\\setup.ps1
#
# Requires installed Node.js/npm and internet access for dependencies.
# The separate Windows package has a bundled runtime and VizShift.exe.
# Default (just press Enter): LOCAL source install — embedded database.
# Type 'sql' only for an enterprise/shared install against SQL Server.

$ErrorActionPreference = "Stop"
Write-Host ""
Write-Host "===========================================" -ForegroundColor Cyan
Write-Host "  VizShift - Developer / IT source setup" -ForegroundColor Cyan
Write-Host "===========================================" -ForegroundColor Cyan
Write-Host ""

# 1. Verify prerequisites ---------------------------------------------------
function Require-Cmd($name, $hint) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    Write-Host "[X] '$name' not found. $hint" -ForegroundColor Red
    exit 1
  }
  Write-Host "[OK] $name found" -ForegroundColor Green
}
Require-Cmd "node"   "Install a supported Node.js LTS release from https://nodejs.org/ (Windows package bundles its own runtime)."
Require-Cmd "npm"    "Comes with Node.js."
# Note: sqlcmd / SSMS are NOT required. Even in SQL Server mode, database
# creation and schema migrations run through Node.js scripts.

# 2. Choose install mode ------------------------------------------------------
Write-Host ""
Write-Host "Local install (recommended): embedded database, nothing to configure." -ForegroundColor Gray
Write-Host "SQL Server install: shared/multi-user deployments on your SQL Server 2016+." -ForegroundColor Gray
$mode = Read-Host "Press Enter for a local install, or type 'sql' for SQL Server"
$useSql = ($mode -eq "sql")

# 3. SQL Server only: configure connection + generate .env -------------------
if ($useSql) {
  if (Test-Path ".env") {
    Write-Host "  .env already exists - using its connection settings." -ForegroundColor DarkGray
  } else {
    $mssqlServer   = Read-Host "SQL Server host (e.g. localhost or sqlsrv01.your-company.example)"
    if (-not $mssqlServer) { $mssqlServer = "localhost" }
    $mssqlPort     = Read-Host "SQL Server port (default 1433)"
    if (-not $mssqlPort)   { $mssqlPort   = "1433" }
    $mssqlDb       = Read-Host "Database name (will be created if missing, default 'vizshift')"
    if (-not $mssqlDb)     { $mssqlDb     = "vizshift" }
    $mssqlUser     = Read-Host "SQL login (needs CREATE DATABASE rights, or pre-create the DB; default 'sa')"
    if (-not $mssqlUser)   { $mssqlUser   = "sa" }
    $mssqlPassSec  = Read-Host -AsSecureString -Prompt "Password for $mssqlUser"
    $mssqlPass     = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto(
      [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($mssqlPassSec))

    $bytes = New-Object Byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = -join ($bytes | ForEach-Object { $_.ToString("x2") })
    $gwBytes = New-Object Byte[] 18
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($gwBytes)
    $gatePw = ([Convert]::ToBase64String($gwBytes)) -replace '[+/=]', ''
    $cs = "Server=$mssqlServer,$mssqlPort;Database=$mssqlDb;User Id=$mssqlUser;Password=$mssqlPass;Encrypt=true;TrustServerCertificate=true"
    @"
# Enterprise mode is explicit — VizShift defaults to the embedded local
# database when DB_PROVIDER is unset (and refuses to guess if it finds a
# connection string without this line).
DB_PROVIDER=mssql
MSSQL_CONNECTION_STRING=$cs
SESSION_SECRET=$secret
# Download gate password — required for production boot; shown once below.
SHARED_GATE_PASSWORD=$gatePw
NODE_ENV=development
# STORAGE_DRIVER=local            # default; set to 's3' for S3-compatible buckets
# LOCAL_STORAGE_DIR=./data/storage  # default
"@ | Out-File -FilePath ".env" -Encoding ascii
    Write-Host "[OK] .env written" -ForegroundColor Green
    Write-Host "  Download gate password (save it in your password manager): $gatePw" -ForegroundColor Yellow
  }
} else {
  Write-Host ""
  Write-Host "Local install: nothing to configure." -ForegroundColor Green
  Write-Host "  - The embedded database creates and migrates itself on first start" -ForegroundColor Gray
  Write-Host "  - Source development state lives in .data; uploaded files in data\\storage" -ForegroundColor Gray
  Write-Host "  - Keep BOTH directories when upgrading or moving this source folder" -ForegroundColor Yellow
  Write-Host "  - No sign-in: single-user mode opens straight into the app" -ForegroundColor Gray
}

# 4. Locked dependency install ----------------------------------------------
Write-Host ""
Write-Host "Installing dependencies (this can take 5-10 minutes)..." -ForegroundColor Yellow
npm ci
if ($LASTEXITCODE -ne 0) {
  Write-Host "[X] Dependency installation failed. Source setup needs Node/npm, internet access and compatible native modules. The self-contained Windows package does not install dependencies." -ForegroundColor Red
  Write-Host "    If you're behind a corporate proxy, ask IT for its approved settings:" -ForegroundColor Yellow
  Write-Host "    npm config set proxy http://proxy.your-company.example:8080" -ForegroundColor Yellow
  Write-Host "    npm config set https-proxy http://proxy.your-company.example:8080" -ForegroundColor Yellow
  exit 1
}
Write-Host "[OK] Dependencies installed" -ForegroundColor Green

# 5. SQL Server only: validate connection + apply schema ---------------------
if ($useSql) {
  Write-Host ""
  Write-Host "Verifying SQL Server connection and creating the database..." -ForegroundColor Yellow
  npx tsx scripts/setup-db.ts
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[X] Could not reach SQL Server or create the database. Fix the issue reported above (edit .env if the connection string is wrong) and re-run setup.ps1." -ForegroundColor Red
    exit 1
  }

  Write-Host ""
  Write-Host "Applying the full SQL Server schema (all migrations)..." -ForegroundColor Yellow
  npx tsx scripts/mssql-migrate.ts
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[X] Schema apply failed. See the migration runner output above; it is safe to re-run setup.ps1 after fixing the reported issue." -ForegroundColor Red
    exit 1
  }
  Write-Host "[OK] Schema applied (fresh installs are stamped applied_by='fresh-install' in the migration ledger)" -ForegroundColor Green
}

# 6. Done -------------------------------------------------------------------
Write-Host ""
Write-Host "===========================================" -ForegroundColor Green
Write-Host "  Setup complete! Starting VizShift..." -ForegroundColor Green
if ($useSql) {
  Write-Host "  Open http://localhost:5000 -- you'll be guided through" -ForegroundColor Green
  Write-Host "  creating your administrator account on first launch." -ForegroundColor Green
  Write-Host "  Going to production later? One command finishes the boot-guard" -ForegroundColor DarkGray
  Write-Host "  setup:  npm run go-live   (then: npm start, behind HTTPS)" -ForegroundColor DarkGray
} else {
  Write-Host "  Open http://localhost:5000 -- no sign-in, no account setup:" -ForegroundColor Green
  Write-Host "  single-user mode opens straight into the app." -ForegroundColor Green
}
Write-Host "===========================================" -ForegroundColor Green
Write-Host "  Anything misbehaving later? Run the health check:" -ForegroundColor DarkGray
Write-Host "    npx tsx scripts/doctor.ts" -ForegroundColor DarkGray
Write-Host ""
# Invoke Node directly: npm dev/start lifecycle scripts use Unix shells.
# No Bash, execution-policy override, or Unix-style assignment is needed here.
$env:NODE_ENV = "development"
if (-not $useSql) { $env:HOST = "127.0.0.1" }
& node "node_modules/tsx/dist/cli.mjs" "server/index.ts"
`;

const LOCAL_SETUP_MD = `# VizShift — Developer / IT source setup

This is **source code**, not the self-contained Windows application. It does
not contain a runtime, installed dependencies, or the compiled application.
Source setup needs a supported Node.js LTS release, npm, internet access for
locked dependencies, and any native build prerequisites if prebuilt modules
are unavailable. Unix npm lifecycle commands also require Bash.

For the no-developer-tools experience, choose **Windows x64 package** on Run
Locally when a verified package is available. Extract it and open
\`VizShift.exe\`. It is unsigned: follow your organization's approval policy,
not instructions to bypass security warnings. See \`docs/windows-desktop.md\`.

## Source setup — local development

The embedded database needs no database server. SQL Server is a separate,
explicit enterprise/shared install.

**Windows source:** install Node.js/npm first, then use \`Setup VizShift.cmd\`
(or \`.\\setup.ps1\`, if PowerShell is permitted by your organization's policy).
This downloads dependencies and runs the development server directly, not the
Unix npm launch lifecycle. Later use \`Start VizShift.cmd\`. The console stays
open; open http://127.0.0.1:5000 after it reports the server is listening.
If your organization blocks scripts or native modules, ask IT for approval;
do not change execution policy or bypass operating-system protections.

**macOS / Linux source** with Node.js, npm, Bash and internet access:

\`\`\`
npm start
\`\`\`

This installs dependencies and builds the production bundle on first run.
Local single-user mode needs no account. Keep it private: bind to loopback;
shared and enterprise installs require their existing security configuration.

- Source development DB, session secret and backups: \`.data/\`.
- Source production DB, session secret and backups: the per-user VizShift
  data directory (Windows \`%APPDATA%\\VizShift\`; see \`docs/database.md\`).
- Source uploads and generated files: \`data/storage/\` in the source folder,
  unless \`LOCAL_STORAGE_DIR\` is explicitly configured. Preserve BOTH the
  database directory and object storage when upgrading or moving.
- The packaged Windows app uses one stable per-user workspace for both DB
  and storage. Replacing its extracted application folder does not replace
  that workspace. Do not copy a source DB over an established workspace.

Use **Settings → Local backups** for the existing backup controls. Database
backups do not substitute for keeping uploaded/generated files. Restore only
with the application stopped. Core conversion runs locally; optional AI or
connectors can contact external services and send configured data.

## Enterprise / shared install (SQL Server 2016 or later)

Multi-user installs target your on-prem SQL Server cluster (Express works
for evaluation). Run \`.\\setup.ps1\` and type \`sql\` when asked — it prompts
for the connection, writes \`.env\`, creates the database, and applies every
migration. Or set it up manually:

### Prerequisites
- Node.js 20 LTS — https://nodejs.org/
- SQL Server 2016 or later (Express edition works for evaluation) — https://www.microsoft.com/sql-server/sql-server-downloads
- (optional) Git — https://git-scm.com/download/win

No \`sqlcmd\` or SSMS required — database creation and migrations run through
Node.js scripts.

### Steps
1. \`npm install\`
2. Provision a SQL Server database (any name; \`vizshift\` is the default) and a SQL login with read/write rights on it.
3. Create \`.env\` with:
   \`\`\`
   DB_PROVIDER=mssql
   MSSQL_CONNECTION_STRING=Server=YOUR_HOST,1433;Database=vizshift;User Id=YOUR_LOGIN;Password=YOUR_PASSWORD;Encrypt=true;TrustServerCertificate=true
   SESSION_SECRET=<run: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
   NODE_ENV=development
   # STORAGE_DRIVER=local            # default; 's3' uses S3_* vars below
   # LOCAL_STORAGE_DIR=./data/storage  # default
   \`\`\`
   \`DB_PROVIDER=mssql\` is required — enterprise mode is always explicit.
   VizShift defaults to the embedded local database and refuses to guess if
   it finds a connection string without that line (protecting existing data
   in both directions).
   Both ADO-style (\`Server=...;Database=...;User Id=...;Password=...\`) and
   URL-style (\`sqlserver://user:pass@host:1433/dbname?encrypt=true\`) are accepted.
4. Create the database (skip if a DBA already provisioned it):
   \`\`\`
   npx tsx scripts/setup-db.ts
   \`\`\`
   This validates the connection string with friendly errors and creates the
   database named in it if missing.
5. Apply the schema (all migrations):
   \`\`\`
   npm run db:push
   \`\`\`
   On a fresh (empty) database this applies every migration in
   \`migrations/mssql/\` with no extra env vars — the migration ledger records
   \`applied_by='fresh-install'\`. On a non-empty database, forward-only
   migrations require \`MIGRATION_FORWARD_ONLY_APPROVER\` per
   \`MIGRATIONS_POLICY.md\`.
6. \`npm run dev\`
7. Open http://localhost:5000

### About the SQL Server schema
- The schema is a sequence of migrations in \`migrations/mssql/\` — \`0001_initial.sql\` (the base DDL) plus follow-on migrations. Applied migrations are tracked in the \`__schema_migrations\` ledger with SHA-256 drift detection; \`npm run db:push\` is idempotent and applies only what's missing.
- All UUID primary keys use \`UNIQUEIDENTIFIER DEFAULT NEWID()\`.
- JSON columns use \`NVARCHAR(MAX)\` with \`CHECK (ISJSON(col)=1)\` (SQL Server 2016+).
- Where Postgres' multi-cascade FK behavior would create ambiguous cascade paths in SQL Server, the secondary FK is demoted to \`ON DELETE NO ACTION\` and the storage layer cleans those rows up explicitly inside the same transaction. Each demotion is annotated inline in the SQL file.

## Enabling AI features (OpenAI)

The AI Assistant chat, Migration Advisor, and Risk Analyzer call OpenAI.
VizShift uses **your organization's own OpenAI account** — there is no
connection to any Replit-managed OpenAI tenant. Add to \`.env\`:

\`\`\`
OPENAI_API_KEY=sk-...your OpenAI key...
# Optional — only if your account uses a non-default endpoint (e.g. Azure OpenAI proxy):
# OPENAI_BASE_URL=https://your-azure-openai.openai.azure.com/openai/v1
\`\`\`

If \`OPENAI_API_KEY\` is unset, the AI endpoints return a clean
\`AI_NOT_CONFIGURED\` response and the rest of the platform works
unchanged. The key is read on every request, so rotation does not
require a server restart.

## Create your first administrator (enterprise installs only)

**Local installs skip this entirely** — single-user mode has no sign-in and
no accounts; you land straight in the app.

On an enterprise/shared install (SQL Server), a fresh install starts with an
empty database. **You do not need the terminal for this.** The first time
you open VizShift in a browser, it detects the empty database and shows a
one-time setup screen that creates your administrator account in the UI.
Submit it and you're signed in and taken straight to the **Go-Live
Cockpit** at \`/go-live\`, which auto-detects what's already configured and
walks you through everything still required for production.

The setup screen disappears for good the instant the first account exists,
so it can't be used to create extra admins later.

### Headless / automated installs (optional)

If you're provisioning without a browser (CI, golden-image bake, kiosk
deploy), create the first admin from the project folder instead:

\`\`\`
npx tsx server/cli.ts create-admin          # from source (dev)
node dist/cli.cjs create-admin              # from a production build
\`\`\`

It prompts for a username, optional email, and a hidden password (or accept
\`--username\`, \`--email\`, \`--password\` flags for fully non-interactive runs).

## Verify your install (recommended smoke tests)

\`\`\`
npx tsx scripts/doctor.ts      # one-pass health check: Node, .env, DB, migrations, storage
npx tsx scripts/preflight.ts   # includes audit-chain-verify
npm audit --omit=dev           # expected: 0 critical / 0 high
\`\`\`

If anything misbehaves — now or later — run the doctor first: it prints a
green/red checklist with a specific fix for each failing item.

For an at-scale rollout, exercise the two concurrency guarantees against
your hardware before go-live:

- **Audit chain (G5):** drive a few hundred concurrent audited actions
  (parallel uploads or any mutating route), then re-run \`preflight.ts\` —
  the SHA-256 hash chain must verify clean. Write-side is serialized via
  \`sp_getapplock @LockOwner='Transaction'\`.
- **Worker claim safety:** run with \`WORKER_COUNT=4\`, enqueue 100 jobs,
  and confirm exactly 100 distinct \`worker_id\` claims in
  \`conversion_jobs\` — the claim CTE uses \`WITH (UPDLOCK, READPAST, ROWLOCK)\`.

## Going to production

The steps above bring up an evaluation install. When you're ready to serve
real users from this host, one command patches \`.env\` to pass the
production boot guard:

\`\`\`
npm run go-live
npm start
\`\`\`

\`go-live\` generates any missing secrets (SESSION_SECRET, and the download
gate password — printed once), sets \`WORKER_MODE=supervised\` so the app
runs and supervises its own conversion worker (no second service to
manage), flips \`NODE_ENV=production\`, and lists anything it can't decide
for you. Re-run it any time; it never overwrites a good value. Production
marks the session cookie \`Secure\`, so put your HTTPS reverse proxy in
front of port 5000 before sign-in.

For the full enterprise rollout — HSM-backed encryption, Vault/CyberArk
secrets, SSO, scale-out workers (\`WORKER_MODE=external\`), disaster
recovery — the **Go-Live Cockpit** (\`/go-live\`) is your checklist;
its full operator companion is \`docs/operator-handoff.md\`.

## Notes
- Behind a corporate proxy? Set \`npm config set proxy http://proxy.your-company.example:8080\` (and the https-proxy variant).
`;

const SETUP_CMD = `@echo off
REM Developer / IT source setup; requires installed Node.js/npm and internet access.
REM Organization script policy is respected. No execution-policy bypass.
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0setup.ps1"
pause
`;

const START_CMD = `@echo off
REM Developer / IT source launcher, not the self-contained Windows package.
cd /d "%~dp0"
if not exist "node_modules\\tsx\\dist\\cli.mjs" (
  echo Run Setup VizShift.cmd first. Source setup requires Node.js and npm.
  pause
  exit /b 1
)
echo Starting the source development server. Keep this console open.
echo After the server reports it is listening, open http://127.0.0.1:5000
set "NODE_ENV=development"
set "HOST=127.0.0.1"
node "node_modules\\tsx\\dist\\cli.mjs" "server/index.ts"
pause
`;

export function registerDownloadRoutes(
  app: Express,
  options: { windowsReleaseDir?: string; sourceRoot?: string } = {},
): void {
  registerDesktopRoutes(app);

  // This contains public release metadata only; artifact bytes retain the
  // same authentication AND shared-download gate as the developer source ZIP.
  app.get("/api/download/windows-info", requireAuth, async (_req: Request, res: Response) => {
    const release = await inspectWindowsRelease(options.windowsReleaseDir);
    res.setHeader("Cache-Control", "no-store");
    res.json(release.info);
  });

  // The global /api CSRF check also protects this POST. Neither a client path
  // nor a submitted audit/lockfile is accepted; only the operator-installed ZIP.
  app.post(WINDOWS_SECURITY_REFRESH_PATH, requireAuth, requireMinRole("admin"), async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      // Fail closed before the operation if its administrative intent cannot
      // be audited. The result is a separate durable, identity-bound receipt.
      await appendAuditLog({
        jobId: null, action: "governance_record_updated",
        details: { op: "windows_security_recheck_requested" },
        ...getClientInfo(req),
      });
    } catch (error) {
      console.error("[download] Windows security request audit failed:", logSafeError(error));
      res.status(503).json({ error: "The security recheck request could not be recorded. No check was started." });
      return;
    }
    try {
      await refreshWindowsSecurity(options.windowsReleaseDir);
      res.json((await inspectWindowsRelease(options.windowsReleaseDir)).info);
    } catch (error) {
      console.error("[download] Windows security recheck failed:", logSafeError(error));
      res.status(503).json({ error: "The package security recheck could not complete. Check the current download status before retrying." });
    }
  });

  app.get("/api/download/windows", requireAuth, requireGate, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const release = await inspectWindowsRelease(options.windowsReleaseDir);
    if (!release.info.available || !release.filePath) {
      res.status(503).json({
        code: "WINDOWS_PACKAGE_UNAVAILABLE",
        error: release.info.unavailableReason === "security"
          ? release.info.security.message
          : "A verified Windows package is not available yet. The Developer / IT source download remains available.",
        security: release.info.security,
      });
      return;
    }
    try {
      await appendAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: { op: "windows_package", version: release.info.version, sha256: release.info.sha256 },
        ...getClientInfo(req),
      });
    } catch (auditErr) {
      // Same portal-availability contract as source downloads, never raw errors.
      console.error("[download] Windows package audit failed (continuing):", logSafeError(auditErr));
    }
    try {
      const stream = await openVerifiedWindowsArchive(release);
      if (res.destroyed) { stream.destroy(); return; }
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Content-SHA256", release.info.sha256!);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Length", release.info.sizeBytes!);
      res.setHeader("Content-Disposition", `attachment; filename="${release.info.fileName!}"`);
      res.on("close", () => stream.destroy());
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    } catch {
      res.status(503).json({ error: "The package changed or could not be read. Please refresh the download status." });
    }
  });

  app.get("/api/download/source", requireAuth, requireGate, async (req: Request, res: Response) => {
    const sourceRoot = options.sourceRoot ?? PROJECT_ROOT;
    // Keep this check inside the authenticated + shared-gate route chain:
    // callers must not gain an anonymous checkout-layout oracle.
    if (!sourceExportAvailable(sourceRoot)) {
      res.status(503).json({
        code: "SOURCE_EXPORT_UNAVAILABLE",
        error:
          "The Developer / IT source export is unavailable in this packaged application. Use a full VizShift source checkout.",
      });
      return;
    }
    // Task #416: audit the source-zip pull. BEST-EFFORT by design: the
    // PORTAL_ONLY public portal must keep serving this gate-protected
    // download even if the DB/audit chain is unavailable (see the
    // in-memory-session note in middleware/auth.ts), so a chain failure
    // logs a sanitized line instead of blocking the response.
    try {
      const clientInfo = getClientInfo(req);
      await appendAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: { op: "source_zip" },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
        userId: clientInfo.userId,
        username: clientInfo.username,
      });
    } catch (auditErr) {
      console.error(
        "[download] source-zip audit failed (continuing):",
        logSafeError(auditErr),
      );
    }
    const date = new Date().toISOString().slice(0, 10);
    const filename = `vizshift-source-${date}.zip`;

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    const archive = archiver("zip", { zlib: { level: 9 } });

    archive.on("warning", (err) => {
      if (err.code !== "ENOENT") {
        console.error("Archive warning:", err);
      }
    });

    archive.on("error", (err) => {
      console.error("Archive error:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to create archive" });
      } else {
        res.end();
      }
    });

    archive.pipe(res);

    archive.append(LOCAL_SETUP_MD, { name: "LOCAL_SETUP.md" });
    archive.append(SETUP_PS1, { name: "setup.ps1" });
    archive.append(SETUP_CMD, { name: "Setup VizShift.cmd" });
    archive.append(START_CMD, { name: "Start VizShift.cmd" });

    walk(sourceRoot, sourceRoot, archive);

    await archive.finalize();
  });

  app.get("/api/health", async (_req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    // Sprint #12: deepen from a pure liveness probe to a true readiness
    // probe so the Docker HEALTHCHECK / preflight / load-balancer probes
    // catch a wedged DB pool. We use a tiny `SELECT 1` with a 2-second
    // wall clock — long enough to ride out a momentary contention spike,
    // short enough not to wedge the probe itself.
    let dbStatus: "ok" | "down" = "ok";
    let dbError: string | null = null;
    try {
      await Promise.race([
        dbPing(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("db probe timeout")), 2000)),
      ]);
    } catch (e) {
      dbStatus = "down";
      // Never echo the raw driver error to this PUBLIC endpoint — tedious
      // connection errors embed the DB host:port (info disclosure). Log the
      // full detail server-side; the body gets a generic category only.
      const raw = e instanceof Error ? e.message : String(e);
      console.error(`[health] db probe failed: ${raw}`);
      dbError = raw === "db probe timeout" ? "probe timeout" : "connection failed";
    }

    // Sprint #13: also probe the storage adapter so the LB drains a node
    // when uploads/downloads would fail. Each adapter implements a cheap,
    // side-effect-free `ping()` (see server/storage-adapter/types.ts).
    let storageStatus: "ok" | "down" = "ok";
    let storageDetail: string | null = null;
    try {
      type PingResult = { ok: boolean; detail?: string };
      const r: PingResult = await Promise.race([
        getStorageAdapter().ping(),
        new Promise<PingResult>((_, rej) =>
          setTimeout(() => rej(new Error("storage probe timeout")), 2000),
        ),
      ]);
      storageStatus = r.ok ? "ok" : "down";
      // Same public-endpoint rule as the DB probe: adapter detail can embed
      // filesystem paths / bucket names / raw SDK errors — log it, don't echo it.
      if (r.detail) console.error(`[health] storage probe detail: ${r.detail}`);
      storageDetail = r.ok ? null : "probe failed";
    } catch (e) {
      storageStatus = "down";
      const raw = e instanceof Error ? e.message : String(e);
      console.error(`[health] storage probe failed: ${raw}`);
      storageDetail = raw === "storage probe timeout" ? "probe timeout" : "probe failed";
    }

    // Task #127: optional AI deployment probe. Only runs when AI is
    // configured (non-configured AI is the default; we'd rather not
    // make `/health` lie about a never-set-up subsystem). The probe
    // is `ai`-keyed in `checks` so LBs can scrape it independently;
    // an `ai.status === "down"` does NOT downgrade `overall` because
    // AI is non-essential to core conversion (a third-party OpenAI
    // hiccup must not drain the cluster).
    let aiStatus: "ok" | "down" | "not_configured" = "not_configured";
    let aiDetail: string | null = null;
    let aiProvider: string | null = null;
    try {
      const { isAiConfigured, pingAiProvider } = await import(
        "../services/openaiClient"
      );
      if (isAiConfigured()) {
        type AiPing = { ok: boolean; provider: string | null; detail: string };
        const r: AiPing = await Promise.race([
          pingAiProvider(),
          new Promise<AiPing>((_, rej) =>
            setTimeout(() => rej(new Error("ai probe timeout")), 5000),
          ),
        ]);
        aiStatus = r.ok ? "ok" : "down";
        // Public endpoint: provider ping detail can embed the Azure endpoint
        // URL / deployment name / raw SDK errors. Log raw, echo a category.
        if (r.detail) console.error(`[health] ai probe detail: ${r.detail}`);
        aiDetail = r.ok ? null : "probe failed";
        aiProvider = r.provider;
      }
    } catch (e) {
      aiStatus = "down";
      const raw = e instanceof Error ? e.message : String(e);
      console.error(`[health] ai probe failed: ${raw}`);
      aiDetail = raw === "ai probe timeout" ? "probe timeout" : "probe failed";
    }

    // Task #143 — sidecar fleet reachability probe. Same rule as the
    // AI probe above: we surface fleet status under `checks.sidecars`
    // so LBs / dashboards can scrape it independently, but a sidecar
    // fleet being `stale` does NOT downgrade `overall` because:
    //   (a) `completed_unverified` already covers the failure mode
    //       (jobs ship a PBIX, audit row tags the gap, reverts to
    //       `completed` on sidecar reconnect — see Task #129);
    //   (b) draining the API node when only the sidecar VM is down
    //       would block uploads / downloads / analyst review for a
    //       failure class the API itself isn't experiencing.
    let sidecarsStatus: "ok" | "degraded" | "not_configured" = "not_configured";
    let sidecarsDetail: {
      pbixPostprocess?: { enabled: boolean; stale: boolean };
      visualFidelity?: { enabled: boolean; stale: boolean };
    } | null = null;
    try {
      const { storage } = await import("../storage");
      type SnapPart = { enabled: boolean; stale: boolean };
      type Snap = { pbixPostprocess: SnapPart; visualFidelity: SnapPart };
      const snap: Snap = await Promise.race([
        storage.getSidecarStatus() as Promise<Snap>,
        new Promise<Snap>((_, rej) =>
          setTimeout(() => rej(new Error("sidecar probe timeout")), 2000),
        ),
      ]);
      const ppEnabled = snap.pbixPostprocess.enabled;
      const vfEnabled = snap.visualFidelity.enabled;
      if (!ppEnabled && !vfEnabled) {
        sidecarsStatus = "not_configured";
      } else {
        const anyStale =
          (ppEnabled && snap.pbixPostprocess.stale) ||
          (vfEnabled && snap.visualFidelity.stale);
        sidecarsStatus = anyStale ? "degraded" : "ok";
      }
      sidecarsDetail = {
        pbixPostprocess: {
          enabled: snap.pbixPostprocess.enabled,
          stale: snap.pbixPostprocess.stale,
        },
        visualFidelity: {
          enabled: snap.visualFidelity.enabled,
          stale: snap.visualFidelity.stale,
        },
      };
    } catch (e) {
      sidecarsStatus = "degraded";
      sidecarsDetail = { pbixPostprocess: { enabled: false, stale: true } };
      // Don't surface raw error to LB body — already counted in detail.
      void e;
    }

    // Task #250 — security-posture surface. Coarse + non-downgrading
    // (like ai/sidecars): reviewers/LBs see which controls are enforced
    // vs operator-pending without draining the node. Pure/sync, no probe,
    // no secret narrative (id + title + status only).
    const { securityPostureForHealth } = await import(
      "../services/securityPosture"
    );
    const security = securityPostureForHealth();

    // Task #309 — proxy signal for locked-down hospital networks: shows
    // whether outbound AI traffic will route through a corporate proxy
    // (HTTP_PROXY/HTTPS_PROXY present and wired at boot). Presence only,
    // never the proxy URL (it can embed credentials).
    const { outboundProxyStatus } = await import("../proxySupport");

    // Task #318 — local-install surface: tells the UI this is a zero-config
    // sqlite install and whether THIS boot created the database from scratch
    // (first launch), so the client can greet the user instead of showing a
    // silently empty app. Presence flags only — never filesystem paths (the
    // first-launch console notice prints those, server-side only).
    let local: { mode: boolean; firstLaunch: boolean } = {
      mode: false,
      firstLaunch: false,
    };
    try {
      const { resolveDbProvider } = await import("../db/provider");
      if (resolveDbProvider() === "sqlite") {
        const { isLocalFirstLaunch } = await import("../db/sqliteBoot");
        local = { mode: true, firstLaunch: isLocalFirstLaunch() };
      }
    } catch {
      // Ambiguous provider config is reported by the DB layer; health stays up.
    }

    const overall = dbStatus === "ok" && storageStatus === "ok" ? "ok" : "degraded";
    res.status(overall === "ok" ? 200 : 503).json({
      local,
      status: overall,
      app: "vizshift",
      version: "1.0.0",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      node: process.version,
      checks: {
        db: { status: dbStatus, error: dbError },
        storage: { status: storageStatus, detail: storageDetail },
        ai: { status: aiStatus, provider: aiProvider, detail: aiDetail, proxy: outboundProxyStatus() },
        sidecars: { status: sidecarsStatus, detail: sidecarsDetail },
        security,
      },
    });
  });

  app.options("/api/health", (_req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.sendStatus(204);
  });

  app.get("/api/download/env", (_req: Request, res: Response) => {
    const secret = crypto.randomBytes(32).toString("hex");
    const body = buildEnvFile(secret);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", 'attachment; filename=".env"');
    res.send(body);
  });
}
