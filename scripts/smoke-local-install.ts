#!/usr/bin/env tsx
// Per-OS smoke test for the local-install data directory + backup/restore.
//
// Run this ON the machine being verified (Windows PowerShell, macOS
// Terminal, or Linux) from a repo checkout after `npm install`:
//
//   npx tsx scripts/smoke-local-install.ts
//
// It is fully self-contained and NEVER touches an existing install: all
// database work happens inside a throwaway temp directory selected via
// VIZSHIFT_DATA_DIR. What it verifies, in order:
//
//   1. Production data-directory resolution matches the documented per-OS
//      location (%APPDATA%\VizShift, ~/Library/Application Support/VizShift,
//      XDG/~/.local/share/vizshift).
//   2. Fresh boot: migrations apply from zero and the first-launch notice
//      fires (isLocalFirstLaunch()).
//   3. Session secret is minted; owner-only 0600 mode is asserted on POSIX
//      (Windows uses ACLs — mode assertion is skipped with a note).
//   4. `backup` works while the database handle is OPEN (the app-running
//      case — exercises Windows share-mode/locking behavior).
//   5. `restore --yes` round-trips after the handle is CLOSED (the
//      documented stop-the-app-first flow), including the pre-restore
//      safety copy and stale-sidecar removal.
//   6. Restore while a writer holds the file open fails with the friendly
//      "stop the app" error on Windows (informational elsewhere).
//
// Exit code 0 = all checks passed; 1 = a check failed (details on stderr).

import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, sep } from "node:path";

let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  const mark = ok ? "PASS" : "FAIL";
  (ok ? console.log : console.error)(
    `  [${mark}] ${name}${detail ? ` — ${detail}` : ""}`,
  );
  if (!ok) failures++;
}
function note(msg: string): void {
  console.log(`  [note] ${msg}`);
}

async function main(): Promise<void> {
  console.log(
    `VizShift local-install smoke test\n  platform=${process.platform} node=${process.version}\n`,
  );

  // ---- 1. Per-OS production data-directory resolution --------------------
  console.log("1. Data directory resolution (production defaults)");
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    VIZSHIFT_DATA_DIR: process.env.VIZSHIFT_DATA_DIR,
  };
  process.env.NODE_ENV = "production";
  delete process.env.VIZSHIFT_DATA_DIR;
  const { resolveDataDir } = await import("../server/db/dataDir");
  const prodDir = resolveDataDir();
  console.log(`  resolved: ${prodDir}`);
  if (process.platform === "win32") {
    const appData = process.env.APPDATA?.trim() || join(homedir(), "AppData", "Roaming");
    check("Windows lands in %APPDATA%\\VizShift", prodDir === join(appData, "VizShift"), prodDir);
  } else if (process.platform === "darwin") {
    check(
      "macOS lands in ~/Library/Application Support/VizShift",
      prodDir === join(homedir(), "Library", "Application Support", "VizShift"),
      prodDir,
    );
  } else {
    const xdg = process.env.XDG_DATA_HOME?.trim();
    const expected = join(xdg || join(homedir(), ".local", "share"), "vizshift");
    check("Linux lands in XDG data dir", prodDir === expected, prodDir);
  }
  process.env.NODE_ENV = savedEnv.NODE_ENV;

  // ---- Sandbox: everything below runs in a throwaway data dir ------------
  const sandbox = mkdtempSync(join(tmpdir(), "vizshift-smoke-"));
  process.env.VIZSHIFT_DATA_DIR = sandbox;
  process.env.DB_PROVIDER = "sqlite";
  delete process.env.SQLITE_DB_PATH;
  console.log(`\n  (sandboxed data dir for the rest of the test: ${sandbox})\n`);

  try {
    // ---- 2. Fresh boot: migrations + first-launch notice ------------------
    console.log("2. Fresh boot (migrations from zero + first-launch notice)");
    const boot = await import("../server/db/sqliteBoot");
    await boot.ensureSqliteReady();
    check("migrations applied on a fresh database", true);
    check("first-launch notice fired (isLocalFirstLaunch)", boot.isLocalFirstLaunch());

    // ---- 3. Session secret + permissions ----------------------------------
    console.log("3. Session secret");
    const secret = boot.loadOrCreateLocalSessionSecret();
    const secretFile = join(sandbox, "session-secret");
    check("session-secret file exists", existsSync(secretFile));
    check("secret has >=32 chars of entropy", secret.length >= 32);
    if (process.platform === "win32") {
      note("Windows: 0600 mode is a POSIX concept; file inherits your user-profile ACLs (skipped)");
    } else {
      const mode = statSync(secretFile).mode & 0o777;
      check("session-secret is owner-only (0600)", mode === 0o600, `mode=0${mode.toString(8)}`);
    }

    // ---- 4. Backup while the database handle is OPEN ----------------------
    console.log("4. Online backup (handle open — the app-running case)");
    const { rawSqliteHandle, resolveSqlitePath, __closeSqliteForTests } =
      await import("../server/db.sqlite");
    const { createSqliteBackup, restoreSqliteBackup, sqliteIntegrityCheck } =
      await import("./sqlite-backup");
    const dbPath = resolveSqlitePath();
    check("database file created inside the data dir", dbPath.startsWith(sandbox + sep), dbPath);

    const raw = rawSqliteHandle();
    raw.exec("CREATE TABLE IF NOT EXISTS smoke_marker (v TEXT)");
    raw.prepare("INSERT INTO smoke_marker (v) VALUES (?)").run("before-backup");

    const result = await createSqliteBackup({
      raw,
      destRoot: join(sandbox, "backups"),
      sessionSecretPath: secretFile,
      log: () => {},
    });
    check("backup created + integrity_check ok", existsSync(result.dbFile));
    check("session-secret bundled in backup", result.includedSessionSecret);
    check(
      "no -wal/-shm sidecars in the backup folder",
      !readdirSync(result.backupDir).some((f) => f.endsWith("-wal") || f.endsWith("-shm")),
    );

    // ---- 5. Restore round-trip (handle closed — app stopped) --------------
    console.log("5. Restore round-trip (app stopped)");
    raw.prepare("INSERT INTO smoke_marker (v) VALUES (?)").run("after-backup");

    // 6 first: restore over a LIVE handle. On Windows this must fail with
    // the friendly lock message; on POSIX the overwrite succeeds (which is
    // exactly why docs insist on stopping the app everywhere).
    if (process.platform === "win32") {
      console.log("6. Restore-over-live-file lock behavior (Windows)");
      let lockedError = "";
      try {
        restoreSqliteBackup({ source: result.backupDir, dbPath, log: () => {} });
      } catch (err) {
        lockedError = err instanceof Error ? err.message : String(err);
      }
      check(
        "restore over a running app fails with 'stop the app' guidance",
        /still running|locked/i.test(lockedError),
        lockedError.slice(0, 120) || "restore unexpectedly succeeded over an open handle",
      );
    }

    await __closeSqliteForTests(); // simulate "stop the app first"
    const restore = restoreSqliteBackup({
      source: result.backupDir,
      dbPath,
      sessionSecretPath: secretFile,
      log: () => {},
    });
    check("restore completed", restore.restoredDb);
    // Check sidecars BEFORE the integrity check — opening a WAL database
    // (even read-only) legitimately recreates -shm/-wal.
    check(
      "stale -wal/-shm sidecars removed",
      !existsSync(`${dbPath}-wal`) && !existsSync(`${dbPath}-shm`),
    );
    check("pre-restore safety copy taken", !!restore.safetyCopy && existsSync(restore.safetyCopy));
    check("session-secret restored", restore.restoredSessionSecret);
    check("restored db passes integrity_check", sqliteIntegrityCheck(dbPath).ok);

    const reopened = rawSqliteHandle();
    const rows = reopened
      .prepare("SELECT v FROM smoke_marker ORDER BY v")
      .all() as { v: string }[];
    check(
      "restored data matches the backup point (post-backup write rolled back)",
      rows.length === 1 && rows[0].v === "before-backup",
      JSON.stringify(rows),
    );
    await __closeSqliteForTests();
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }

  console.log(
    failures === 0
      ? "\nAll checks passed on this machine."
      : `\n${failures} check(s) FAILED — see above.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
