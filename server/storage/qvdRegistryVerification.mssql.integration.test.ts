/**
 * Task #554 (draft #422) — probe-verification columns against a REAL
 * SQL Server.
 *
 * The five-word connection-status work added nullable
 * `qvd_source_registry.last_verification` and
 * `qvd_registry_probe_history.verification` (migration 0052) plus
 * storage that splits health-trend `ok` into signedIn/reachableOnly.
 * All proven on sqlite; this suite proves the MSSQL arm:
 *   - 0052 .down/.up round-trips cleanly (GO-batched T-SQL);
 *   - recordRegistryProbeResults stamps last_verification (explicit
 *     value, explicit "none", and omitted → NULL) without touching
 *     other rows (legacy NULL preserved);
 *   - the odd-but-legal lastProbe shape (last_status set, NULL
 *     last_checked_at) round-trips — the probe-credentials route derives
 *     lastProbe from exactly these columns;
 *   - appendRegistryProbeHistory writes verification, trims per-entry
 *     to retainPerEntry newest-first, and leaves untouched entries'
 *     history intact;
 *   - getRegistryHealthTrend keeps the signedIn + reachableOnly === ok
 *     invariant on MSSQL data, with NULL verification counting as
 *     reachableOnly (legacy rows can only under-claim).
 *   - simultaneous credential carry-over uses SQL Server's unique-key
 *     conflict as an insert-only CAS: one winner + one TARGET_EXISTS loser,
 *     with exactly one success audit and no overwrite.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`; holds the shared applock (brief
 * schema rewrite + global trend reads).
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import {
  createProbeCredentialIfAbsent,
  getProbeCredentialByFingerprint,
  setProbeCredential,
  settingsKeyFor,
} from "../services/qvdProbeCredentials";
import { storage } from "./index";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `qver${process.pid}${Date.now().toString(36)}`.toLowerCase();
const entryIds: string[] = [];
const settingKeys: string[] = [];

async function runSqlFile(path: string): Promise<void> {
  const text = readFileSync(path, "utf-8");
  const batches = text
    .split(/^\s*GO\s*$/im)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  for (const batch of batches) {
    await sql.raw(batch).execute(db);
  }
}

async function colExists(table: string, column: string): Promise<boolean> {
  const r = await sql
    .raw(`SELECT COL_LENGTH('${table}', '${column}') AS len`)
    .execute(db);
  return (r.rows[0] as any)?.len != null;
}

async function createEntry(suffix: string): Promise<string> {
  const entry = await storage.createQvdRegistryEntry({
    filenamePattern: `${TAG}_${suffix}_*.qvd`,
    upstreamKind: "sql_server",
    upstreamConfig: { server: "db.example.org,1433", database: "dw", schema: "dbo", table: "t" },
    notes: `${TAG} integration fixture`,
  } as any);
  entryIds.push(entry.id);
  return entry.id;
}

describe.skipIf(!GATED)("probe-verification columns (real SQL Server)", () => {
  let lockHeld = false;

  beforeAll(async () => {
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
  }, 70_000);

  afterAll(async () => {
    for (const key of settingKeys) {
      await storage.deleteAppSetting(key).catch(() => {});
    }
    // History first (no reliance on FK cascade), then the entries.
    for (const id of entryIds) {
      await db
        .deleteFrom("qvd_registry_probe_history")
        .where("registry_id", "=", id)
        .execute()
        .catch(() => {});
      await db.deleteFrom("qvd_source_registry").where("id", "=", id).execute().catch(() => {});
    }
    if (lockHeld) {
      await sql
        .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
        .execute(db)
        .catch((err: unknown) => {
          if (!String((err as Error)?.message ?? err).includes("not currently held")) throw err;
        });
    }
  }, 60_000);

  it(
    "migration 0052 rolls back and re-applies cleanly (GO-batched T-SQL)",
    async () => {
      // DESTRUCTIVE down (drops both verification columns) — requires the
      // dedicated, disposable vizshift_test DB (docs/mssql-smoke.md). The
      // finally re-applies the up-script even when the down or an
      // assertion dies mid-way (idempotent guards tolerate partial
      // state), so an aborted run cannot strand the schema for the
      // suites that follow.
      try {
        await runSqlFile("migrations/mssql/0052_probe_verification.down.sql");
        expect(await colExists("qvd_source_registry", "last_verification")).toBe(false);
        expect(await colExists("qvd_registry_probe_history", "verification")).toBe(false);
      } finally {
        await runSqlFile("migrations/mssql/0052_probe_verification.sql");
      }
      expect(await colExists("qvd_source_registry", "last_verification")).toBe(true);
      expect(await colExists("qvd_registry_probe_history", "verification")).toBe(true);
    },
    120_000,
  );

  it("recordRegistryProbeResults stamps last_verification per level; legacy rows keep NULL", async () => {
    const signedIn = await createEntry("signed");
    const reachable = await createEntry("reach");
    const noClaim = await createEntry("none");
    const legacy = await createEntry("legacy");

    const checkedAt = new Date();
    await storage.recordRegistryProbeResults([
      { id: signedIn, status: "ok", message: "verified", checkedAt, durationMs: 12, verification: "signed_in" },
      { id: reachable, status: "ok", message: "tcp only", checkedAt, durationMs: 9, verification: "reachability_only" },
      { id: noClaim, status: "unreachable", message: "down", checkedAt, durationMs: 3001 },
    ] as any);

    const [e1, e2, e3, e4] = await Promise.all([
      storage.getQvdRegistryEntry(signedIn),
      storage.getQvdRegistryEntry(reachable),
      storage.getQvdRegistryEntry(noClaim),
      storage.getQvdRegistryEntry(legacy),
    ]);
    expect(e1?.lastVerification).toBe("signed_in");
    expect(e1?.lastStatus).toBe("ok");
    expect(e2?.lastVerification).toBe("reachability_only");
    // Omitted verification persists as NULL (legacy-writer semantics).
    expect(e3?.lastVerification).toBeNull();
    expect(e3?.lastStatus).toBe("unreachable");
    // Untouched row: never probed, everything stays NULL.
    expect(e4?.lastVerification).toBeNull();
    expect(e4?.lastStatus).toBeNull();
    expect(e4?.lastCheckedAt).toBeNull();

    // DATETIME2 round-trip of last_checked_at.
    const t = e1?.lastCheckedAt ? new Date(e1.lastCheckedAt as any).getTime() : NaN;
    expect(Math.abs(t - checkedAt.getTime())).toBeLessThan(5_000);
  });

  it("lastStatus-with-NULL-lastCheckedAt (the lastProbe edge shape) round-trips", async () => {
    const odd = await createEntry("odd");
    await db
      .updateTable("qvd_source_registry")
      .set({ last_status: "ok", last_checked_at: null, last_verification: null } as any)
      .where("id", "=", odd)
      .execute();
    const e = await storage.getQvdRegistryEntry(odd);
    expect(e?.lastStatus).toBe("ok");
    expect(e?.lastCheckedAt).toBeNull();
    expect(e?.lastVerification).toBeNull();
  });

  it("appendRegistryProbeHistory writes verification, trims newest-30 per entry, spares others", async () => {
    const busy = await createEntry("busy");
    const quiet = await createEntry("quiet");
    const base = Date.parse("2026-07-01T00:00:00Z");
    const verifications = ["signed_in", null, "reachability_only"] as const;

    const busyRows = Array.from({ length: 33 }, (_, i) => ({
      registryId: busy,
      status: "ok",
      message: `probe ${i}`,
      durationMs: i,
      checkedAt: new Date(base + i * 60_000),
      verification: verifications[i % 3],
    }));
    await storage.appendRegistryProbeHistory(busyRows as any);
    await storage.appendRegistryProbeHistory([
      { registryId: quiet, status: "unreachable", message: "down", durationMs: 1, checkedAt: new Date(base), verification: null },
      { registryId: quiet, status: "ok", message: "up", durationMs: 2, checkedAt: new Date(base + 60_000), verification: "signed_in" },
    ] as any);

    const busyHistory = await storage.listRegistryProbeHistory(busy, 500);
    expect(busyHistory.length).toBe(30); // trimmed from 33
    // Newest-first, and the trimmed rows are exactly the OLDEST three.
    expect(busyHistory[0].message).toBe("probe 32");
    expect(busyHistory[29].message).toBe("probe 3");
    // Verification round-trip incl. NULL.
    const byMsg = new Map(busyHistory.map((h) => [h.message, h.verification]));
    expect(byMsg.get("probe 30")).toBe("signed_in"); // 30 % 3 === 0
    expect(byMsg.get("probe 31")).toBeNull();
    expect(byMsg.get("probe 32")).toBe("reachability_only");

    const quietHistory = await storage.listRegistryProbeHistory(quiet, 500);
    expect(quietHistory.length).toBe(2); // untouched by busy's trim
  });

  it("getRegistryHealthTrend: signedIn + reachableOnly === ok, NULL counts as reachableOnly", async () => {
    const trendEntry = await createEntry("trend");
    // A far-past bucket keeps this delta clean of other suites' leftovers.
    const bucketHours = 24;
    const bucketMs = bucketHours * 60 * 60 * 1000;
    const instant = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const bucketStart = Math.floor(instant / bucketMs) * bucketMs;
    const at = (min: number) => new Date(bucketStart + min * 60_000);

    const readBucket = async () => {
      const trend = await storage.getRegistryHealthTrend({ days: 365, bucketHours });
      // Global invariant on EVERY bucket, not just ours.
      for (const b of trend) {
        expect(b.signedIn + b.reachableOnly).toBe(b.ok);
      }
      return (
        trend.find((b) => new Date(b.bucketStart).getTime() === bucketStart) ?? {
          ok: 0, signedIn: 0, reachableOnly: 0, unreachable: 0, table_missing: 0, error: 0, not_supported: 0, total: 0,
        }
      );
    };

    const before = await readBucket();
    await storage.appendRegistryProbeHistory([
      { registryId: trendEntry, status: "ok", message: "a", durationMs: 1, checkedAt: at(1), verification: "signed_in" },
      { registryId: trendEntry, status: "ok", message: "b", durationMs: 1, checkedAt: at(2), verification: "signed_in" },
      { registryId: trendEntry, status: "ok", message: "c", durationMs: 1, checkedAt: at(3), verification: "reachability_only" },
      { registryId: trendEntry, status: "ok", message: "d", durationMs: 1, checkedAt: at(4), verification: null },
      { registryId: trendEntry, status: "unreachable", message: "e", durationMs: 1, checkedAt: at(5), verification: null },
      { registryId: trendEntry, status: "table_missing", message: "f", durationMs: 1, checkedAt: at(6), verification: "signed_in" },
    ] as any);
    const after = await readBucket();

    expect(after.ok - before.ok).toBe(4);
    expect(after.signedIn - before.signedIn).toBe(2);
    // reachability_only + NULL both land in reachableOnly.
    expect(after.reachableOnly - before.reachableOnly).toBe(2);
    expect(after.unreachable - before.unreachable).toBe(1);
    expect(after.table_missing - before.table_missing).toBe(1);
    expect(after.total - before.total).toBe(6);
  });

  it("simultaneous credential carry-over has one audited winner and cannot overwrite it", async () => {
    const sourceA = `sql_server:${TAG}-source-a.example.org:1433`;
    const sourceB = `sql_server:${TAG}-source-b.example.org:1433`;
    const target = `sql_server:${TAG}-target.example.org:1433`;
    const fingerprints = [sourceA, sourceB, target];
    settingKeys.push(...fingerprints.map(settingsKeyFor));

    const credentials = [
      { user: `${TAG}-reader-a`, password: `${TAG}-secret-a`, database: "warehouse_a" },
      { user: `${TAG}-reader-b`, password: `${TAG}-secret-b`, database: "warehouse_b" },
    ];
    await Promise.all([
      setProbeCredential(sourceA, credentials[0], `${TAG}-setup-a`),
      setProbeCredential(sourceB, credentials[1], `${TAG}-setup-b`),
    ]);

    const carry = async (from: string, actor: string) =>
      storage.runAuditedMutation(
        async (transactionalStorage) => {
          const credential = await getProbeCredentialByFingerprint(
            from,
            transactionalStorage,
          );
          if (!credential) throw new Error("source fixture credential missing");
          const created = await createProbeCredentialIfAbsent(
            target,
            credential,
            actor,
            transactionalStorage,
          );
          return created
            ? { ok: true as const, credential }
            : { ok: false as const, code: "TARGET_EXISTS" as const };
        },
        (result) =>
          result.ok
            ? [{
                jobId: null,
                action: "qvd_registry_changed" as const,
                details: {
                  op: "probe_credentials_carried_over",
                  from,
                  to: target,
                  user: result.credential.user,
                  integrationTag: TAG,
                },
                ipAddress: null,
                userAgent: null,
                userId: null,
                username: actor,
              }]
            : [],
      );

    const outcomes = await Promise.all([
      carry(sourceA, `${TAG}-actor-a`),
      carry(sourceB, `${TAG}-actor-b`),
    ]);
    const winners = outcomes.filter((result) => result.ok);
    const losers = outcomes.filter((result) => !result.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toEqual([{ ok: false, code: "TARGET_EXISTS" }]);

    const winnerCredential = winners[0].ok ? winners[0].credential : null;
    expect(winnerCredential).not.toBeNull();
    expect(await getProbeCredentialByFingerprint(target)).toEqual(winnerCredential);

    const losingCredential =
      winnerCredential?.user === credentials[0].user ? credentials[1] : credentials[0];
    expect(await createProbeCredentialIfAbsent(
      target,
      losingCredential,
      `${TAG}-late-loser`,
    )).toBe(false);
    expect(await getProbeCredentialByFingerprint(target)).toEqual(winnerCredential);

    const audits = (await storage.getAuditLogs({ limit: 100 })).filter(
      (row) =>
        row.action === "qvd_registry_changed" &&
        (row.details as Record<string, unknown> | null)?.integrationTag === TAG,
    );
    expect(audits).toHaveLength(1);
    expect((audits[0].details as Record<string, unknown>).user).toBe(
      winnerCredential?.user,
    );
    expect(audits[0].username).toBe(
      winnerCredential?.user === credentials[0].user
        ? `${TAG}-actor-a`
        : `${TAG}-actor-b`,
    );
  }, 60_000);

  it("deleteQvdRegistryEntry removes the row on MSSQL", async () => {
    const doomed = await createEntry("doomed");
    expect(await storage.deleteQvdRegistryEntry(doomed)).toBe(true);
    expect(await storage.deleteQvdRegistryEntry(doomed)).toBe(false);
    expect(await storage.getQvdRegistryEntry(doomed)).toBeUndefined();
  });
});
