/**
 * SQLite boot orchestration — the "zero-config" local path.
 *
 * ensureSqliteReady() is a no-op unless the provider resolves to sqlite;
 * otherwise it creates the data directory and applies pending migrations
 * from migrations/sqlite/ through the same ledger the CLI uses (appliedBy
 * "boot-auto-migrate"), so `npm run dev` or a packaged install boots cold
 * with zero DBA steps. Idempotent and cheap when up to date — the runner
 * consults the schema_migrations ledger before applying anything.
 *
 * loadOrCreateLocalSessionSecret(): local installs must not demand a
 * hand-set SESSION_SECRET. Mint a 32-byte hex secret once into
 * <dataDir>/session-secret (0600) and reuse it on every boot so sessions
 * survive restarts. An explicitly configured SESSION_SECRET always wins —
 * callers check the secrets provider first.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDbProvider } from "./provider";
import { ensureDataDir, resolveDataDir } from "./dataDir";
import { carryForwardLegacyDataDir } from "./legacyDataMigration";
import {
  getSecretSync,
  primeBootSecret,
} from "../services/secrets/provider";

let migrationsRan = false;

let firstLaunch = false;
export async function ensureSqliteReady(): Promise<void> {
  if (resolveDbProvider() !== "sqlite") return;
  if (migrationsRan) return;
  const { skipMigrationsOnBoot, assertSqliteBootCompatible } = await import("./sqliteBootCompatibility");
  if (skipMigrationsOnBoot()) {
    // Check before legacy carry-over, directory creation, or the writable
    // singleton open. Never turn a failed compatibility check into migration.
    const { resolveSqlitePath } = await import("../db.sqlite");
    assertSqliteBootCompatible(resolveSqlitePath());
    migrationsRan = true; // boot completed; deliberately no ledger writes
    console.warn("[startup] SKIP_MIGRATIONS_ON_BOOT=true: existing SQLite history and schema verified read-only; automatic migrations disabled.");
    return;
  }
  // One-time pre-rename (QlikShift → VizShift, 2026-08-20) carry-over.
  // MUST run before ensureDataDir(): creating the new directory first would
  // defeat the "new dir doesn't exist yet" migration precondition.
  carryForwardLegacyDataDir();
  ensureDataDir();
  // Dynamic imports keep the migration runner (and its transitive script
  // imports) out of the module graph entirely on enterprise MSSQL boots.
  const [sqliteModule, { runSqliteMigrations }] = await Promise.all([
    import("../db.sqlite"),
    import("../../scripts/sqlite-migrate"),
  ]);
  const { rawSqliteHandle, resolveSqlitePath } = sqliteModule;
  const dbPath = resolveSqlitePath();
  // Detect BEFORE the first open: opening creates an empty file.
  const fresh = dbPath !== ":memory:" && !existsSync(dbPath);
  await runSqliteMigrations(rawSqliteHandle(), {
    appliedBy: "boot-auto-migrate",
  });
  migrationsRan = true;
  if (fresh) {
    firstLaunch = true;
    printFirstLaunchNotice(dbPath);
  }
}

/** First-launch console notice — where the data lives and how to back it up.
 *  A desktop-grade install must not boot silently into an empty app. */
function printFirstLaunchNotice(dbPath: string): void {
  const dataDir = resolveDataDir();
  console.info(
    [
      "",
      "┌─ Welcome to VizShift (first launch) ─────────────────────────────",
      "│ A new local database was created for you.",
      `│   Data directory : ${dataDir}`,
      `│   Database file  : ${dbPath}`,
      "│",
      "│ Everything you do is stored there (database, session secret,",
      "│ backups). To move VizShift to another machine, back up and",
      "│ restore that directory.",
      "│",
      "│ Back up any time (safe while the app is running):",
      "│   npm run db:backup",
      "│ Restore a backup (stop the app first):",
      "│   npm run db:restore -- <backup-directory>",
      "└───────────────────────────────────────────────────────────────────",
      "",
    ].join("\n"),
  );
}
export function __resetSqliteBootForTests(): void {
  migrationsRan = false;
  firstLaunch = false;
}

/**
 * Make the local secret visible to every getSecretSync consumer (session
 * middleware, production validation gate) through the secrets provider's
 * sanctioned boot-prime seam — never by touching the env directly (the
 * provider guard enforces that all managed-secret access goes through
 * the provider). No-op unless the provider is sqlite and SESSION_SECRET
 * is genuinely unset; an ambiguous provider config is left for the DB
 * layer to report.
 */
export function primeLocalSessionSecretEnv(): void {
  try {
    if (resolveDbProvider() !== "sqlite") return;
  } catch {
    return;
  }
  if (!getSecretSync("SESSION_SECRET")) {
    primeBootSecret("SESSION_SECRET", loadOrCreateLocalSessionSecret());
  }
}

export function loadOrCreateLocalSessionSecret(): string {
  const file = join(ensureDataDir(), "session-secret");
  if (existsSync(file)) {
    const existing = readFileSync(file, "utf8").trim();
    // 32 hex chars = 16 bytes minimum entropy; anything shorter is a
    // corrupt/truncated file and gets re-minted below.
    if (existing.length >= 32) return existing;
  }
  const secret = randomBytes(32).toString("hex");
  writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  // writeFileSync's mode only applies on creation — enforce on rewrite too.
  chmodSync(file, 0o600);
  console.info(
    "[auth] local mode: minted a persistent SESSION_SECRET into the data directory (session-secret, 0600). Sessions will survive restarts.",
  );
  return secret;
}

/**
 * True when THIS process created the local database file from scratch —
 * i.e. a genuine first launch of a local install. Stays true for the
 * lifetime of the process so the health endpoint / UI can greet the user
 * instead of presenting a silently empty app. Always false on mssql.
 */
export function isLocalFirstLaunch(): boolean {
  return firstLaunch;
}
