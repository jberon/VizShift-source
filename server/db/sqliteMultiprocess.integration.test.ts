import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";

const execFileAsync = promisify(execFile);

/**
 * TWO-PROCESS race tests — the class of failure no single-process suite
 * can see. WAL lets the server, an external worker, and CLI jobs share
 * one sqlite file; these prove the two invariants that used to lean on
 * sp_getapplock / MSSQL DDL locks:
 *   1. concurrent first boots apply each migration exactly once, and
 *   2. concurrent audit-chain writers never fork the hash chain
 *      (BEGIN IMMEDIATE rewrite in the driver facade).
 * Children run the REAL code paths via tsx with an explicit sqlite env.
 */
const TSX = join(process.cwd(), "node_modules", ".bin", "tsx");
const FIXTURES = join(process.cwd(), "server", "db", "__test__");

let tmp: string;

function childEnv(dbPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DB_PROVIDER: "sqlite",
    SQLITE_DB_PATH: dbPath,
    RACE_APPENDS: "15",
  };
  // The first-boot race must prove the fresh-install exemption holds with
  // NO approver present — never inherit one from the outer environment.
  delete env.MIGRATION_FORWARD_ONLY_APPROVER;
  return env;
}

async function runChild(
  fixture: string,
  dbPath: string,
  extraEnv: Record<string, string> = {},
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(TSX, [join(FIXTURES, fixture)], {
      env: { ...childEnv(dbPath), ...extraEnv },
      timeout: 60_000,
    });
    return stdout;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    throw new Error(
      `${fixture} child failed: ${e.message}\nstdout:\n${e.stdout}\nstderr:\n${e.stderr}`,
    );
  }
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-race-"));
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("sqlite multi-process safety", () => {
  it(
    "two concurrent first boots apply the baseline exactly once — including the forward-only tail, with no approver",
    async () => {
      const dbPath = join(tmp, "migrate-race.db");
      await Promise.all([
        runChild("migrateRaceChild.ts", dbPath),
        runChild("migrateRaceChild.ts", dbPath),
      ]);
      const raw = new BetterSqlite3(dbPath, { readonly: true });
      try {
        const ledger = raw
          .prepare("SELECT filename, COUNT(*) AS n FROM __schema_migrations GROUP BY filename")
          .all() as Array<{ filename: string; n: number }>;
        expect(ledger.length).toBeGreaterThanOrEqual(1);
        for (const row of ledger) expect(row.n).toBe(1); // exactly-once per migration
        const tables = raw
          .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'")
          .get() as { n: number };
        expect(tables.n).toBeGreaterThan(80); // full schema, not a half-applied wreck
        // The on-disk set contains a policy-listed forward-only migration
        // (0011). Both virgin boots must clear it WITHOUT the approver env
        // var: the racer that arrives second sees the winner's half-applied
        // work and must classify it as installation-in-progress, never as
        // an existing database being upgraded (the pre-lock snapshot bug
        // that used to fail the second boot with exit 7).
        const fo = raw
          .prepare(
            "SELECT applied_by FROM __schema_migrations WHERE filename = '0011_chat_owner_required.sql'",
          )
          .all() as Array<{ applied_by: string }>;
        expect(fo).toHaveLength(1);
        expect(fo[0].applied_by).toBe("fresh-install");
        // Provisioning completed → only the temporary provisioning marker is
        // retired, so FUTURE forward-only migrations face the approver gate.
        // The durable database identity intentionally remains. Atomic
        // creation under the same shared SQLite write lock means both racing
        // processes observe one identity rather than minting one each.
        const installState = raw
          .prepare("SELECT key, value FROM __install_state ORDER BY key")
          .all() as Array<{ key: string; value: string }>;
        expect(installState).toHaveLength(1);
        expect(installState[0].key).toBe("database_identity_v1");
        expect(installState[0].value).toMatch(
          /^sqlite:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        );
        expect(raw.prepare(
          "SELECT 1 FROM __install_state WHERE key = 'initial_provisioning_target'",
        ).get()).toBeUndefined();
        expect(raw.prepare(
          "SELECT COUNT(DISTINCT value) AS n FROM __install_state WHERE key = 'database_identity_v1'",
        ).get()).toEqual({ n: 1 });
        expect(raw.prepare(
          "SELECT COUNT(*) AS n FROM __migration_recovery_approvals",
        ).get()).toEqual({ n: 0 });
      } finally {
        raw.close();
      }
    },
    120_000,
  );

  it(
    "two concurrent writers never fork the audit chain",
    async () => {
      const dbPath = join(tmp, "chain-race.db");
      await runChild("migrateRaceChild.ts", dbPath); // schema first
      await Promise.all([
        runChild("chainRaceChild.ts", dbPath),
        runChild("chainRaceChild.ts", dbPath),
      ]);
      const raw = new BetterSqlite3(dbPath, { readonly: true });
      try {
        const rows = raw
          .prepare(
            "SELECT id, prev_hash, row_hash, created_at FROM audit_logs ORDER BY created_at ASC, id ASC",
          )
          .all() as Array<{
          id: string;
          prev_hash: string | null;
          row_hash: string;
          created_at: string;
        }>;
        expect(rows).toHaveLength(30); // nothing lost, nothing duplicated
        // Single unforked line: each row chains off exactly the previous one.
        expect(rows[0].prev_hash).toBeNull();
        for (let i = 1; i < rows.length; i++) {
          expect(rows[i].prev_hash).toBe(rows[i - 1].row_hash);
        }
        // Strict created_at monotonicity survived cross-process contention.
        for (let i = 1; i < rows.length; i++) {
          expect(new Date(rows[i].created_at).getTime()).toBeGreaterThan(
            new Date(rows[i - 1].created_at).getTime(),
          );
        }
        // 30 distinct hashes — a fork would duplicate a prev_hash.
        expect(new Set(rows.map((r) => r.prev_hash ?? "ROOT")).size).toBe(30);
      } finally {
        raw.close();
      }
    },
    120_000,
  );

  it(
    "concurrent first-admin bootstraps: exactly one process wins",
    async () => {
      const dbPath = join(tmp, "bootstrap-race.db");
      await runChild("migrateRaceChild.ts", dbPath); // schema first
      const outs = await Promise.all([
        runChild("bootstrapRaceChild.ts", dbPath),
        runChild("bootstrapRaceChild.ts", dbPath),
      ]);
      const verdicts = outs.map(
        (o) => JSON.parse(o.trim().split("\n").pop()!) as { won: boolean; id: string | null },
      );
      // Exactly one winner — the loser saw the committed row and got null (→ 409).
      expect(verdicts.filter((v) => v.won)).toHaveLength(1);
      const raw = new BetterSqlite3(dbPath, { readonly: true });
      try {
        const users = raw.prepare("SELECT id, role FROM users").all() as Array<{
          id: string;
          role: string;
        }>;
        expect(users).toHaveLength(1); // fail-closed: never two initial admins
        expect(users[0].role).toBe("admin");
        expect(users[0].id).toBe(verdicts.find((v) => v.won)!.id);
      } finally {
        raw.close();
      }
    },
    120_000,
  );

  it(
    "duplicate watch-folder claim across two processes: first writer wins",
    async () => {
      const dbPath = join(tmp, "claim-race.db");
      await runChild("migrateRaceChild.ts", dbPath); // schema first
      const race = { RACE_FOLDER: "/watch/race", RACE_SHA: "f".repeat(64) };
      const outs = await Promise.all([
        runChild("watchClaimRaceChild.ts", dbPath, race),
        runChild("watchClaimRaceChild.ts", dbPath, race),
      ]);
      const verdicts = outs.map(
        (o) =>
          JSON.parse(o.trim().split("\n").pop()!) as {
            inserted: boolean;
            id: string;
            fileName: string;
          },
      );
      // First writer wins; the loser gets inserted:false with the CANONICAL
      // row (the winner's), so it never creates a second conversion job.
      expect(verdicts.filter((v) => v.inserted)).toHaveLength(1);
      const winner = verdicts.find((v) => v.inserted)!;
      const loser = verdicts.find((v) => !v.inserted)!;
      expect(loser.id).toBe(winner.id);
      expect(loser.fileName).toBe(winner.fileName);
      const raw = new BetterSqlite3(dbPath, { readonly: true });
      try {
        const rows = raw
          .prepare(
            "SELECT id FROM watch_folder_ingests WHERE folder_path = ? AND sha256 = ?",
          )
          .all("/watch/race", "f".repeat(64)) as Array<{ id: string }>;
        expect(rows).toHaveLength(1); // the unique slot never duplicated
        expect(rows[0].id).toBe(winner.id);
      } finally {
        raw.close();
      }
    },
    120_000,
  );
});
