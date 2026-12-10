import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";

const execFileAsync = promisify(execFile);

/**
 * End-to-end backup / restore / doctor on a real local (sqlite) install —
 * the Phase 2 "keep your data safe" story. Spawns the actual CLIs:
 *
 *   - backup: online snapshot while nothing special is done to the db,
 *     integrity-checked, session-secret bundled, path on stdout.
 *   - restore: refuses without --yes, refuses corrupt sources (exit 1),
 *     takes a pre-restore safety snapshot, removes stale WAL sidecars,
 *     restores the bundled session secret.
 *   - doctor: green end-to-end on a healthy local install (provider,
 *     integrity, migrations, secret perms, backup recency).
 */
const TSX = join(process.cwd(), "node_modules", ".bin", "tsx");
const FIXTURES = join(process.cwd(), "server", "db", "__test__");

let tmp: string;
let dataDir: string;
let dbPath: string;

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DB_PROVIDER: "sqlite",
    VIZSHIFT_DATA_DIR: dataDir,
    SQLITE_DB_PATH: dbPath,
    ...extra,
  };
}

async function runFixture(fixture: string, extra: Record<string, string> = {}) {
  await execFileAsync(TSX, [join(FIXTURES, fixture)], { env: env(extra), timeout: 60_000 });
}

async function runScript(script: string, args: string[] = []) {
  return execFileAsync(TSX, [join(process.cwd(), "scripts", script), ...args], {
    env: env(),
    timeout: 60_000,
  });
}

function auditCount(path: string): number {
  const raw = new BetterSqlite3(path, { readonly: true, fileMustExist: true });
  try {
    return (raw.prepare("SELECT COUNT(*) AS n FROM audit_logs").get() as { n: number }).n;
  } finally {
    raw.close();
  }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-bkr-"));
  dataDir = join(tmp, "data");
  dbPath = join(dataDir, "vizshift.db");
  mkdirSync(dataDir, { recursive: true });
  await runFixture("migrateRaceChild.ts");
  await runFixture("chainRaceChild.ts", { RACE_APPENDS: "1" }); // marker row #1
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("sqlite backup/restore/doctor end-to-end", () => {
  let backupPath: string;

  it(
    "backup: online snapshot with integrity check and bundled session secret",
    async () => {
      // A minted-looking local secret that must survive the roundtrip.
      writeFileSync(join(dataDir, "session-secret"), "a".repeat(64) + "\n", { mode: 0o600 });

      const { stdout, stderr } = await runScript("sqlite-backup.ts");
      backupPath = stdout.trim();
      expect(backupPath.startsWith(join(dataDir, "backups"))).toBe(true);
      expect(stderr).toContain("integrity_check ok");
      expect(existsSync(backupPath)).toBe(true);
      expect(existsSync(`${backupPath}.session-secret`)).toBe(true);
      expect(auditCount(backupPath)).toBe(1); // snapshot of marker #1
    },
    120_000,
  );

  it(
    "restore: refuses without --yes, then restores with safety snapshot + WAL cleanup + secret",
    async () => {
      await runFixture("chainRaceChild.ts", { RACE_APPENDS: "1" }); // marker row #2
      expect(auditCount(dbPath)).toBe(2);
      rmSync(join(dataDir, "session-secret")); // simulate a lost secret

      // Consent rail: no --yes → exit 2, nothing changes.
      let refusedCode: number | undefined;
      let refusedStderr = "";
      try {
        await runScript("sqlite-restore.ts", ["--from", backupPath]);
      } catch (err) {
        const e = err as { code?: number; stderr?: string };
        refusedCode = e.code;
        refusedStderr = e.stderr ?? "";
      }
      expect(refusedCode).toBe(2);
      expect(refusedStderr).toContain("--yes");
      expect(auditCount(dbPath)).toBe(2);

      // Real restore.
      const { stdout } = await runScript("sqlite-restore.ts", ["--from", backupPath, "--yes"]);
      expect(stdout.trim()).toBe(dbPath);
      // Row count is the real stale-WAL proof: if the pre-restore WAL had
      // survived the copy, the next open would replay it and resurrect
      // marker #2 (count 2). Note we can't assert the -wal FILE is absent —
      // every reader of a WAL-mode db (including this test) recreates a
      // fresh, benign one.
      expect(auditCount(dbPath)).toBe(1); // back to the snapshot state

      // Pre-restore safety snapshot captured the 2-row state we overwrote.
      const safety = readdirSync(join(dataDir, "backups")).filter((f) =>
        f.startsWith("pre-restore-"),
      );
      expect(safety).toHaveLength(1);
      expect(auditCount(join(dataDir, "backups", safety[0]))).toBe(2);

      // Bundled session secret came back, private to the OS user.
      const secretFile = join(dataDir, "session-secret");
      expect(readFileSync(secretFile, "utf8")).toBe("a".repeat(64) + "\n");
      expect(statSync(secretFile).mode & 0o777).toBe(0o600);

      // Crash-safe protocol leaves no staging residue behind.
      expect(existsSync(`${dbPath}.restore-staging`)).toBe(false);
    },
    120_000,
  );

  it(
    "restore: refuses a symlinked backup path (no follow-the-link writes)",
    async () => {
      const link = join(tmp, "link-to-backup.db");
      symlinkSync(backupPath, link);
      let code: number | undefined;
      let stderr = "";
      try {
        await runScript("sqlite-restore.ts", ["--from", link, "--yes"]);
      } catch (err) {
        const e = err as { code?: number; stderr?: string };
        code = e.code;
        stderr = e.stderr ?? "";
      }
      expect(code).toBe(2);
      expect(stderr).toContain("symlink");
      expect(auditCount(dbPath)).toBe(1); // untouched
    },
    120_000,
  );

  it(
    "restore: refuses a corrupt backup outright (exit 1), leaving the db untouched",
    async () => {
      const garbage = join(tmp, "garbage.db");
      writeFileSync(garbage, "this is not a sqlite database at all");
      let code: number | undefined;
      let stderr = "";
      try {
        await runScript("sqlite-restore.ts", ["--from", garbage, "--yes"]);
      } catch (err) {
        const e = err as { code?: number; stderr?: string };
        code = e.code;
        stderr = e.stderr ?? "";
      }
      expect(code).toBe(1);
      expect(stderr).toContain("refusing to restore");
      expect(auditCount(dbPath)).toBe(1); // untouched
    },
    120_000,
  );

  it(
    "doctor: green end-to-end on this healthy local install",
    async () => {
      const { stdout } = await runScript("doctor.ts");
      expect(stdout).toContain("sqlite (local zero-config mode");
      expect(stdout).toContain("PRAGMA integrity_check ok");
      expect(stdout).toContain("none pending");
      expect(stdout).toContain("0 failed");
    },
    120_000,
  );
});
