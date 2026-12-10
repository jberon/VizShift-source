// VizShift doctor — one-command preflight health check for on-prem installs.
//
// Runs every check an operator would otherwise discover one support ticket
// at a time, and prints a single green/red checklist:
//
//   1. Node.js version (>= 20 recommended, >= 18 minimum).
//   2. Dependencies installed (node_modules present).
//   3. Env config completeness — .env / platform env: MSSQL_CONNECTION_STRING,
//      SESSION_SECRET length, SHARED_GATE_PASSWORD strength, S3 vars when
//      STORAGE_DRIVER=s3, AI configuration (informational).
//   4. SQL Server reachability (friendly triage via setup-db's
//      explainConnectError — bad login vs TLS vs unreachable host).
//   5. Target database exists and the login can use it.
//   6. Migration status — applied vs pending vs SHA-drifted against
//      migrations/mssql/ (drift = an applied file changed on disk).
//   7. Local storage directory writable (when STORAGE_DRIVER=local).
//
// Read-only except for the storage probe: it creates the storage directory
// if missing (the app would create it anyway) and writes+deletes a temp file.
// Never prints secret VALUES — only presence/length verdicts.
//
// Usage:
//   npx tsx scripts/doctor.ts
//
// Exit codes:
//   0  no failures (warnings allowed)
//   1  at least one check failed (each failure explains what to fix)

import "../server/loadEnv";
import { existsSync, mkdirSync, writeFileSync, unlinkSync, statSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import BetterSqlite3 from "better-sqlite3";
// NOTE: doctor imports db.mssql directly ON PURPOSE — it is intrinsically-
// mssql config-probe tooling for the enterprise branch; the sqlite branch
// below never touches it.
import { loadMssqlConfig } from "../server/db.mssql";
import { resolveDbProvider, type DbProvider } from "../server/db/provider";
import { resolveDataDir } from "../server/db/dataDir";
import { resolveSqlitePath } from "../server/db.sqlite";
import { integrityCheck } from "./sqlite-backup";
import { SQLITE_MIGRATIONS_DIR } from "./sqlite-migrate";
import {
  connect,
  execSql,
  explainConnectError,
  escapeStringLiteral,
} from "./setup-db";
import {
  loadOnDiskMigrations,
  computeApplyPlan,
  LEDGER_TABLE,
  MIGRATIONS_DIR,
  type LedgerRow,
} from "./mssql-migrate";

export type CheckStatus = "pass" | "warn" | "fail" | "info";

export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
}

/** Node >= 20 pass, 18–19 warn (EOL / untested), < 18 fail. */
export function checkNodeVersion(version: string): CheckResult {
  const major = Number.parseInt(version.replace(/^v/, "").split(".")[0] ?? "", 10);
  const name = "Node.js version";
  if (Number.isNaN(major)) {
    return { name, status: "warn", detail: `could not parse "${version}"` };
  }
  if (major >= 20) {
    return { name, status: "pass", detail: `${version} (>= 20)` };
  }
  if (major >= 18) {
    return {
      name,
      status: "warn",
      detail: `${version} — VizShift is tested on Node 20+; upgrade recommended`,
    };
  }
  return {
    name,
    status: "fail",
    detail: `${version} is too old — install Node.js 20 LTS or newer`,
  };
}

/**
 * Pure env-completeness checks. Mirrors validateProductionSecrets()'s rules
 * as WARNINGS here (dev runs are allowed to be lax; production boot enforces
 * them hard). Never includes secret values in the detail text.
 */
export function checkEnvConfig(
  env: Record<string, string | undefined>,
  provider: DbProvider | null = "mssql",
): CheckResult[] {
  const results: CheckResult[] = [];

  if (provider === "sqlite") {
    // Local (sqlite) mode: no SQL Server, no login, no shared gate.
    results.push({
      name: "Database provider",
      status: "pass",
      detail: "sqlite (embedded, zero-config) — no connection string required",
    });
    if (env.MSSQL_CONNECTION_STRING) {
      results.push({
        name: "MSSQL_CONNECTION_STRING",
        status: "info",
        detail:
          "set but UNUSED — DB_PROVIDER=sqlite (remove it, or set DB_PROVIDER=mssql to use it)",
      });
    }
  } else if (env.MSSQL_CONNECTION_STRING) {
    results.push({
      name: "MSSQL_CONNECTION_STRING",
      status: "pass",
      detail: "set",
    });
  } else {
    results.push({
      name: "MSSQL_CONNECTION_STRING",
      status: "fail",
      detail:
        "not set — add it to .env (ADO format: Server=host,1433;Database=vizshift;" +
        "User Id=...;Password=...;TrustServerCertificate=true;Encrypt=true)",
    });
  }

  const session = env.SESSION_SECRET;
  if (!session) {
    results.push({
      name: "SESSION_SECRET",
      status: provider === "sqlite" ? "pass" : "warn",
      detail:
        provider === "sqlite"
          ? "not set — local mode auto-mints a PERSISTENT secret into <dataDir>/session-secret (0600) on first boot; sessions survive restarts"
          : "not set — auto-generated at boot in dev (sessions reset on restart); " +
            "production requires a fixed value of 32+ characters",
    });
  } else if (session.length < 32) {
    results.push({
      name: "SESSION_SECRET",
      status: "warn",
      detail: `only ${session.length} characters — production requires 32+`,
    });
  } else {
    results.push({ name: "SESSION_SECRET", status: "pass", detail: "set (32+ characters)" });
  }

  const gate = env.SHARED_GATE_PASSWORD;
  if (provider === "sqlite") {
    results.push({
      name: "SHARED_GATE_PASSWORD",
      status: "info",
      detail: "not used — the shared gate is disabled in local single-user mode",
    });
  } else if (!gate || gate === "vizshift") {
    results.push({
      name: "SHARED_GATE_PASSWORD",
      status: "warn",
      detail:
        "unset or default — fine for evaluation; production refuses to boot " +
        "without a custom value of 12+ characters",
    });
  } else if (gate.length < 12) {
    results.push({
      name: "SHARED_GATE_PASSWORD",
      status: "warn",
      detail: `only ${gate.length} characters — production requires 12+`,
    });
  } else {
    results.push({ name: "SHARED_GATE_PASSWORD", status: "pass", detail: "set (12+ characters)" });
  }

  const driver = (env.STORAGE_DRIVER || "local").toLowerCase();
  if (driver === "s3") {
    const missing = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]
      .filter((k) => !env[k]);
    results.push(
      missing.length === 0
        ? { name: "S3 storage config", status: "pass", detail: "all required S3 vars set" }
        : {
            name: "S3 storage config",
            status: "fail",
            detail: `STORAGE_DRIVER=s3 but missing: ${missing.join(", ")}`,
          },
    );
  }

  const aiConfigured = Boolean(
    env.OPENAI_API_KEY || env.AZURE_OPENAI_ENDPOINT || env.AI_PROVIDER,
  );
  results.push({
    name: "AI features",
    status: "info",
    detail: aiConfigured
      ? "AI env vars present (also configurable in the admin UI at /admin/ai)"
      : "not configured — optional; set OPENAI_API_KEY in .env or the admin UI at /admin/ai",
  });

  return results;
}

/**
 * Local (sqlite) database health: file present, integrity, migration
 * ledger vs migrations/sqlite/, session-secret permissions, backup age.
 * Read-only — opens the database with `readonly: true` and never mkdirs.
 */
export function sqliteChecks(): CheckResult[] {
  const results: CheckResult[] = [];
  const dataDir = resolveDataDir();
  const dbPath = resolveSqlitePath();

  results.push(
    existsSync(dataDir)
      ? { name: "Data directory", status: "pass", detail: dataDir }
      : {
          name: "Data directory",
          status: "info",
          detail: `${dataDir} — will be created on first boot`,
        },
  );

  if (!existsSync(dbPath)) {
    results.push({
      name: "SQLite database",
      status: "info",
      detail: `${dbPath} not created yet — the app migrates it automatically on first boot`,
    });
    return results;
  }
  const sizeMb = (statSync(dbPath).size / (1024 * 1024)).toFixed(1);
  results.push({ name: "SQLite database", status: "pass", detail: `${dbPath} (${sizeMb} MB)` });

  try {
    const integrity = integrityCheck(dbPath);
    results.push(
      integrity.ok
        ? { name: "Integrity check", status: "pass", detail: "PRAGMA integrity_check ok" }
        : {
            name: "Integrity check",
            status: "fail",
            detail: `FAILED: ${integrity.detail} — restore from a backup (npm run db:restore:sqlite)`,
          },
    );
  } catch (err) {
    results.push({
      name: "Integrity check",
      status: "fail",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // Migration ledger vs migrations/sqlite/ — same plan diff the runner uses.
  try {
    const raw = new BetterSqlite3(dbPath, { readonly: true, fileMustExist: true });
    try {
      const hasLedger =
        raw
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
          .get(LEDGER_TABLE) != null;
      const onDisk = loadOnDiskMigrations(SQLITE_MIGRATIONS_DIR);
      if (!hasLedger) {
        results.push({
          name: "Migrations",
          status: "warn",
          detail: `none applied yet (${onDisk.length} available) — applied automatically on next boot, or run: npm run db:push:sqlite`,
        });
      } else {
        const ledger = raw
          .prepare(`SELECT filename, sha256 FROM ${LEDGER_TABLE}`)
          .all() as LedgerRow[];
        const plan = computeApplyPlan(onDisk, ledger);
        // Orphans and back-dated migrations BLOCK the runner (it refuses to
        // apply anything) — reporting "none pending" while boot is blocked
        // would be a lie.
        if (plan.orphans.length > 0) {
          results.push({
            name: "Migrations",
            status: "fail",
            detail:
              `${plan.orphans.length} ledger row${plan.orphans.length === 1 ? "" : "s"} with no on-disk file ` +
              `(${plan.orphans.slice(0, 3).join(", ")}${plan.orphans.length > 3 ? ", …" : ""}) — ` +
              `the migration runner refuses to run; see MIGRATIONS_POLICY.md`,
          });
        }
        if (plan.backdated.length > 0) {
          results.push({
            name: "Migrations",
            status: "fail",
            detail:
              `${plan.backdated.length} back-dated migration${plan.backdated.length === 1 ? "" : "s"} ` +
              `(${plan.backdated
                .slice(0, 3)
                .map((b) => b.filename)
                .join(", ")}${plan.backdated.length > 3 ? ", …" : ""}) sort before already-applied files — ` +
              `the migration runner refuses to run; rename or remove them`,
          });
        }
        if (plan.drift.length > 0) {
          results.push({
            name: "Migrations",
            status: "warn",
            detail:
              `${plan.drift.length} applied migration file${plan.drift.length === 1 ? "" : "s"} ` +
              `changed on disk since being applied — see MIGRATIONS_POLICY.md`,
          });
        }
        const blocked = plan.orphans.length > 0 || plan.backdated.length > 0;
        const pending = plan.toApply.map((m) => m.filename);
        results.push(
          pending.length === 0
            ? {
                name: "Migrations",
                status: blocked ? "fail" : plan.drift.length > 0 ? "warn" : "pass",
                detail: blocked
                  ? `${ledger.length} applied, none pending — but the blocking issues above must be resolved`
                  : `${ledger.length} applied, none pending${plan.drift.length > 0 ? " (but see drift above)" : ""}`,
              }
            : {
                name: "Migrations",
                status: blocked ? "fail" : "warn",
                detail: blocked
                  ? `${pending.length} pending but BLOCKED by the issues above — resolve them first`
                  : `${pending.length} pending — applied automatically on next boot, or run: npm run db:push:sqlite`,
              },
        );
      }
    } finally {
      raw.close();
    }
  } catch (err) {
    results.push({
      name: "Migrations",
      status: "fail",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // Auto-minted session secret: private to the OS user or not there yet.
  const secretFile = join(dataDir, "session-secret");
  if (existsSync(secretFile)) {
    if (process.platform === "win32") {
      // POSIX mode bits aren't enforced on Windows — protection comes from
      // the per-user profile ACLs on %APPDATA%. Don't fake a chmod verdict.
      results.push({
        name: "Session secret file",
        status: "info",
        detail: `${secretFile} — protected by your Windows user-profile ACLs (POSIX modes not applicable)`,
      });
    } else {
      const mode = statSync(secretFile).mode & 0o777;
      results.push(
        (mode & 0o077) === 0
          ? { name: "Session secret file", status: "pass", detail: `${secretFile} (0${mode.toString(8)})` }
          : {
              name: "Session secret file",
              status: "warn",
              detail: `${secretFile} is mode 0${mode.toString(8)} — should be 0600 (chmod 600)`,
            },
      );
    }
  } else {
    results.push({
      name: "Session secret file",
      status: "info",
      detail: "not minted yet (or SESSION_SECRET is set explicitly) — created on first boot",
    });
  }

  // Backup recency — no backup is worth a nag, not a failure.
  const backupsDir = join(dataDir, "backups");
  const backups = existsSync(backupsDir)
    ? readdirSync(backupsDir).filter((f) => f.endsWith(".db"))
    : [];
  if (backups.length === 0) {
    results.push({
      name: "Backups",
      status: "warn",
      detail: `none found in ${backupsDir} — run: npm run db:backup:sqlite (safe while the app is running)`,
    });
  } else {
    const newest = backups
      .map((f) => ({ f, mtime: statSync(join(backupsDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)[0];
    const ageDays = (Date.now() - newest.mtime) / 86_400_000;
    results.push({
      name: "Backups",
      status: ageDays > 7 ? "warn" : "pass",
      detail: `${backups.length} in ${backupsDir}, newest ${ageDays < 1 ? "today" : `${Math.floor(ageDays)}d ago`}${ageDays > 7 ? " — consider a fresh one" : ""}`,
    });
  }

  return results;
}

const ICONS: Record<CheckStatus, string> = {
  pass: "✓",
  warn: "⚠",
  fail: "✖",
  info: "ℹ",
};

function print(r: CheckResult): void {
  const line = `  ${ICONS[r.status]} ${r.name} — ${r.detail}`;
  if (r.status === "fail") console.error(line);
  else console.log(line);
}

/**
 * SQLite (local install) checks: data directory, database file presence,
 * PRAGMA integrity_check, WAL sidecar note, session-secret file, migration
 * ledger status, and a backup reminder. Pure given the resolved paths —
 * exported for tests.
 */
export async function checkSqliteInstall(
  dataDir: string,
  dbPath: string,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const { sqliteIntegrityCheck } = await import("./sqlite-backup");
  const { SQLITE_MIGRATIONS_DIR } = await import("./sqlite-migrate");

  results.push(
    existsSync(dataDir)
      ? { name: "Data directory", status: "pass", detail: dataDir }
      : {
          name: "Data directory",
          status: "info",
          detail: `${dataDir} does not exist yet — created automatically on first launch`,
        },
  );

  if (!existsSync(dbPath)) {
    results.push({
      name: "Database file",
      status: "info",
      detail: `${dbPath} does not exist yet — created (and migrated) automatically on first launch`,
    });
    return results;
  }

  const size = statSync(dbPath).size;
  results.push({
    name: "Database file",
    status: "pass",
    detail: `${dbPath} (${(size / 1024).toFixed(0)} KiB)`,
  });

  const integrity = sqliteIntegrityCheck(dbPath);
  results.push(
    integrity.ok
      ? { name: "Integrity check", status: "pass", detail: "PRAGMA integrity_check: ok" }
      : {
          name: "Integrity check",
          status: "fail",
          detail:
            `PRAGMA integrity_check reported problems (${integrity.detail}) — ` +
            "restore your latest backup: npm run db:restore -- <backup-directory>",
        },
  );

  const walExists = existsSync(`${dbPath}-wal`);
  results.push({
    name: "WAL sidecars",
    status: "info",
    detail: walExists
      ? `${dbPath}-wal present (normal while the app runs) — backups via npm run ` +
        "db:backup fold WAL contents in automatically; never copy the .db file alone"
      : "none present — the database file is self-contained right now",
  });

  const secretFile = join(dataDir, "session-secret");
  if (existsSync(secretFile)) {
    const mode = statSync(secretFile).mode & 0o777;
    results.push(
      mode === 0o600
        ? { name: "Session secret file", status: "pass", detail: `${secretFile} (0600)` }
        : {
            name: "Session secret file",
            status: "warn",
            detail: `${secretFile} has mode 0${mode.toString(8)} — expected 0600 (chmod 600 it)`,
          },
    );
  } else {
    results.push({
      name: "Session secret file",
      status: "info",
      detail: "not minted yet (created on first launch, or SESSION_SECRET is set explicitly)",
    });
  }

  // Migration ledger status — same plan logic as the runners.
  try {
    const BetterSqlite3 = (await import("better-sqlite3")).default;
    const conn = new BetterSqlite3(dbPath, { readonly: true, fileMustExist: true });
    try {
      const hasLedger =
        (conn
          .prepare(
            "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='__schema_migrations'",
          )
          .get() as { n: number }).n > 0;
      const onDisk = loadOnDiskMigrations(SQLITE_MIGRATIONS_DIR);
      if (!hasLedger) {
        results.push({
          name: "Migrations",
          status: "warn",
          detail: `none applied yet (${onDisk.length} available) — applied automatically on next launch`,
        });
      } else {
        const ledger: LedgerRow[] = (
          conn.prepare("SELECT filename, sha256 FROM __schema_migrations").all() as {
            filename: string;
            sha256: string;
          }[]
        ).map((r) => ({ filename: r.filename, sha256: r.sha256 }));
        const plan = computeApplyPlan(onDisk, ledger);
        if (plan.drift.length > 0) {
          results.push({
            name: "Migrations",
            status: "warn",
            detail:
              `${plan.drift.length} applied migration file${plan.drift.length === 1 ? "" : "s"} ` +
              `changed on disk since being applied — see MIGRATIONS_POLICY.md`,
          });
        }
        results.push(
          plan.toApply.length === 0
            ? {
                name: "Migrations",
                status: plan.drift.length > 0 ? "warn" : "pass",
                detail: `${ledger.length} applied, none pending`,
              }
            : {
                name: "Migrations",
                status: "warn",
                detail:
                  `${plan.toApply.length} pending — applied automatically on next launch, ` +
                  "or run: npm run db:push:sqlite",
              },
        );
      }
    } finally {
      conn.close();
    }
  } catch (err) {
    results.push({
      name: "Migrations",
      status: "fail",
      detail: `could not read migration ledger: ${err instanceof Error ? err.message : err}`,
    });
  }

  results.push({
    name: "Backups",
    status: "info",
    detail:
      "back up any time (safe while running): npm run db:backup — includes the " +
      "database snapshot and session-secret",
  });
  return results;
}
async function main(): Promise<void> {
  console.log("VizShift doctor — preflight checks\n");
  const results: CheckResult[] = [];
  const record = (r: CheckResult) => {
    results.push(r);
    print(r);
  };

  // 1. Runtime.
  record(checkNodeVersion(process.version));
  record(
    existsSync(join(process.cwd(), "node_modules"))
      ? { name: "Dependencies", status: "pass", detail: "node_modules present" }
      : {
          name: "Dependencies",
          status: "fail",
          detail: "node_modules missing — run: npm install",
        },
  );

  // 2. Database provider — fail-closed resolution happens here too, so the
  // doctor explains ambiguous config instead of the boot stack trace.
  let provider: DbProvider | null = null;
  try {
    provider = resolveDbProvider();
    record({
      name: "Database provider",
      status: "pass",
      detail:
        provider === "sqlite"
          ? "sqlite (local zero-config mode — single user, no login)"
          : "mssql (enterprise mode)",
    });
  } catch (err) {
    record({
      name: "Database provider",
      status: "fail",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 3. Env / .env completeness.
  record({
    name: ".env file",
    status: "info",
    detail: existsSync(join(process.cwd(), ".env"))
      ? "found (loaded; platform-set variables win over .env values)"
      : "not found — using platform environment variables only",
  });
  for (const r of checkEnvConfig(process.env, provider)) record(r);

  // 4. Database health, per provider.
  if (provider === "sqlite") {
    for (const r of sqliteChecks()) record(r);
  } else if (provider === "mssql" && process.env.MSSQL_CONNECTION_STRING) {
    let cfg: ReturnType<typeof loadMssqlConfig> | null = null;
    try {
      cfg = loadMssqlConfig();
    } catch (err) {
      record({
        name: "Connection string",
        status: "fail",
        detail: err instanceof Error ? err.message : String(err),
      });
    }

    if (cfg) {
      let master: Awaited<ReturnType<typeof connect>> | null = null;
      try {
        master = await connect(cfg, "master");
        record({
          name: "SQL Server reachable",
          status: "pass",
          detail: `${cfg.server}:${cfg.port} (user: ${cfg.user})`,
        });
      } catch (err) {
        record({
          name: "SQL Server reachable",
          status: "fail",
          detail: explainConnectError(err, cfg),
        });
      }

      if (master) {
        try {
          const rows = await execSql(
            master,
            `SELECT DB_ID(N'${escapeStringLiteral(cfg.database)}') AS id`,
          );
          const exists = rows[0]?.[0] != null;
          record(
            exists
              ? { name: "Database exists", status: "pass", detail: `[${cfg.database}]` }
              : {
                  name: "Database exists",
                  status: "fail",
                  detail: `[${cfg.database}] not found — run: npx tsx scripts/setup-db.ts`,
                },
          );
          master.close();
          master = null;

          if (exists) {
            const target = await connect(cfg, cfg.database);
            try {
              const ledgerObj = await execSql(
                target,
                `SELECT OBJECT_ID(N'${escapeStringLiteral(LEDGER_TABLE)}', N'U') AS id`,
              );
              const hasLedger = ledgerObj[0]?.[0] != null;
              const onDisk = loadOnDiskMigrations();
              if (!hasLedger) {
                record({
                  name: "Migrations",
                  status: "warn",
                  detail: `none applied yet (${onDisk.length} available) — run: npm run db:push`,
                });
              } else {
                const ledgerRows = await execSql(
                  target,
                  `SELECT [filename], [sha256] FROM [${LEDGER_TABLE}]`,
                );
                const ledger: LedgerRow[] = ledgerRows.map((r) => ({
                  filename: String(r[0]),
                  sha256: String(r[1]),
                }));
                // Same diff the migration runner uses (single source of truth):
                // pending files, SHA drift (applied file changed on disk), and
                // orphan/back-dated states the runner refuses outright.
                const plan = computeApplyPlan(onDisk, ledger);
                const pending = plan.toApply.map((m) => m.filename);
                if (plan.orphans.length > 0) {
                  record({
                    name: "Migrations",
                    status: "fail",
                    detail:
                      `${plan.orphans.length} ledger row${plan.orphans.length === 1 ? "" : "s"} with no on-disk file ` +
                      `(${plan.orphans.slice(0, 3).join(", ")}${plan.orphans.length > 3 ? ", …" : ""}) — ` +
                      `npm run db:push refuses to run (exit 6); see MIGRATIONS_POLICY.md`,
                  });
                }
                if (plan.backdated.length > 0) {
                  record({
                    name: "Migrations",
                    status: "fail",
                    detail:
                      `${plan.backdated.length} back-dated migration${plan.backdated.length === 1 ? "" : "s"} ` +
                      `(${plan.backdated
                        .slice(0, 3)
                        .map((b) => b.filename)
                        .join(", ")}${plan.backdated.length > 3 ? ", …" : ""}) — ` +
                      `npm run db:push refuses to run; rename or remove them`,
                  });
                }
                if (plan.drift.length > 0) {
                  record({
                    name: "Migrations",
                    status: "warn",
                    detail:
                      `${plan.drift.length} applied migration file${plan.drift.length === 1 ? "" : "s"} ` +
                      `changed on disk since being applied (${plan.drift
                        .slice(0, 3)
                        .map((d) => d.filename)
                        .join(", ")}${plan.drift.length > 3 ? ", …" : ""}) — ` +
                      `npm run db:push will refuse until resolved; see MIGRATIONS_POLICY.md`,
                  });
                }
                record(
                  pending.length === 0
                    ? {
                        name: "Migrations",
                        status: plan.drift.length > 0 ? "warn" : "pass",
                        detail: `${ledger.length} applied, none pending${plan.drift.length > 0 ? " (but see drift above)" : ""}`,
                      }
                    : {
                        name: "Migrations",
                        status: "warn",
                        detail:
                          `${pending.length} pending (${pending
                            .slice(0, 3)
                            .join(", ")}${pending.length > 3 ? ", …" : ""}) — ` +
                          `run: npm run db:push`,
                      },
                );
              }
            } finally {
              target.close();
            }
          } else {
            record({
              name: "Migrations",
              status: "warn",
              detail: "skipped — database does not exist yet",
            });
          }
        } catch (err) {
          if (master) master.close();
          record({
            name: "Database check",
            status: "fail",
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        record({
          name: "Database exists",
          status: "warn",
          detail: "skipped — server unreachable",
        });
      }
    }
  } else if (provider === "mssql") {
    record({
      name: "SQL Server reachable",
      status: "warn",
      detail: "skipped — MSSQL_CONNECTION_STRING not set",
    });
  }

  // 4. Storage directory writable (local driver only; S3 vars checked above).
  const driver = (process.env.STORAGE_DRIVER || "local").toLowerCase();
  if (driver === "local") {
    const dir =
      process.env.LOCAL_STORAGE_DIR || resolve(process.cwd(), "data/storage");
    try {
      mkdirSync(dir, { recursive: true });
      const probe = join(dir, `.doctor-probe-${process.pid}`);
      writeFileSync(probe, "ok");
      unlinkSync(probe);
      record({ name: "Storage directory", status: "pass", detail: `${dir} is writable` });
    } catch (err) {
      record({
        name: "Storage directory",
        status: "fail",
        detail: `${dir} is not writable: ${err instanceof Error ? err.message : err}`,
      });
    }
  }

  // Summary.
  const counts = { pass: 0, warn: 0, fail: 0, info: 0 };
  for (const r of results) counts[r.status]++;
  console.log(
    `\nSummary: ${counts.pass} passed, ${counts.warn} warning${counts.warn === 1 ? "" : "s"}, ` +
      `${counts.fail} failed`,
  );
  if (counts.fail > 0) {
    console.error("\nFix the ✖ items above, then re-run: npx tsx scripts/doctor.ts");
    process.exit(1);
  }
  if (counts.warn > 0) {
    console.log("\n⚠ items are fine for evaluation but must be fixed before production.");
  }
  console.log(
    `(Migrations directory: ${provider === "sqlite" ? SQLITE_MIGRATIONS_DIR : MIGRATIONS_DIR})`,
  );
}

// Only run when executed directly (not when imported by tests).
const invokedDirectly = process.argv[1]?.endsWith("doctor.ts");
if (invokedDirectly) {
  main().catch((err) => {
    console.error(`✖ Unexpected failure: ${err instanceof Error ? err.stack : err}`);
    process.exit(1);
  });
}
