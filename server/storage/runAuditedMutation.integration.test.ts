/**
 * Task #550 (Task #428 follow-through) — mock-free proof that
 * `storage.runAuditedMutation` is genuinely atomic: the mutation and its
 * audit-chain append commit in the SAME database transaction, so a failed
 * append rolls the state change back.
 *
 * The route-level suites mock `auditedGovernanceMutation`, so they can only
 * prove handlers CALL the helper. This suite runs the real thing against a
 * scratch SQLite file — real migrations (including the audit_logs `action`
 * CHECK constraint), real storage, real chain. No mocks.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-auditmut-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function getStorage() {
  const { storage } = await import("./index");
  return storage;
}

describe("runAuditedMutation atomicity (real sqlite, real chain)", () => {
  it("commits the mutation and its audit row together", async () => {
    const storage = await getStorage();
    expect(await storage.getNotificationPreferences("atomic-happy")).toBeUndefined();

    const result = await storage.runAuditedMutation(
      (s) => s.upsertNotificationPreferences("atomic-happy", { emailEnabled: "true" }),
      (r) => [
        {
          jobId: null,
          action: "governance_record_updated",
          details: { recordType: "atomicity_probe", op: "happy", rowId: r.id },
          ipAddress: null,
          userAgent: null,
          userId: null,
          username: "atomic-tester",
        },
      ],
    );
    expect(result.userId).toBe("atomic-happy");

    // Both sides of the transaction are visible after commit.
    expect(await storage.getNotificationPreferences("atomic-happy")).toBeDefined();
    const logs = await storage.getAuditLogs({ limit: 10 });
    const mine = logs.find((l) => l.username === "atomic-tester");
    expect(mine).toBeDefined();
    expect(mine!.action).toBe("governance_record_updated");
  }, 30_000);

  it("SECURITY: a failed audit append rolls the mutation back (CHECK-violating action)", async () => {
    const storage = await getStorage();

    await expect(
      storage.runAuditedMutation(
        (s) => s.upsertNotificationPreferences("atomic-rollback", { emailEnabled: "true" }),
        () => [
          {
            jobId: null,
            // Not in the audit_logs `action` CHECK constraint — the append
            // itself fails inside the transaction.
            action: "___definitely_not_a_real_action___",
            details: { recordType: "atomicity_probe", op: "rollback" },
            ipAddress: null,
            userAgent: null,
            userId: null,
            username: "atomic-tester-rollback",
          },
        ],
      ),
    ).rejects.toThrow();

    // The mutation did NOT survive its lost audit row — that is the entire
    // point of Task #428.
    expect(await storage.getNotificationPreferences("atomic-rollback")).toBeUndefined();
    const logs = await storage.getAuditLogs({ limit: 20 });
    expect(logs.find((l) => l.username === "atomic-tester-rollback")).toBeUndefined();
  }, 30_000);

  it("an empty audit list commits the mutation without an append", async () => {
    const storage = await getStorage();
    const result = await storage.runAuditedMutation(
      (s) => s.upsertNotificationPreferences("atomic-noaudit", { emailEnabled: "false" }),
      () => [],
    );
    expect(result.userId).toBe("atomic-noaudit");
    expect(await storage.getNotificationPreferences("atomic-noaudit")).toBeDefined();
  }, 30_000);

  it("refuses to nest: a transaction-bound storage cannot start another audited mutation", async () => {
    const storage = await getStorage();
    await expect(
      storage.runAuditedMutation(
        async (s) => s.runAuditedMutation(async () => 1, () => []),
        () => [],
      ),
    ).rejects.toThrow(/nested/i);
    // And the outer transaction rolled back with it (nothing to check —
    // the inner mutate never ran a write).
  }, 30_000);

  it("rolls back a registry last_status update when its audit append fails", async () => {
    const storage = await getStorage();
    const registry = await storage.createQvdRegistryEntry({
      filenamePattern: "AtomicRollback_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "host", database: "db", table: "t" },
    });
    const checkedAt = new Date("2026-05-10T00:00:00.000Z");
    await storage.recordRegistryProbeResults([{
      id: registry.id,
      status: "ok",
      message: "baseline",
      durationMs: 1,
      checkedAt,
    }]);

    await expect(storage.runAuditedMutation(
      (s) => s.recordRegistryProbeResults([{
        id: registry.id,
        status: "unreachable",
        message: "provider diagnostic",
        durationMs: 2,
        checkedAt: new Date("2026-05-11T00:00:00.000Z"),
      }]),
      () => [{
        jobId: null,
        action: "___invalid_registry_audit___",
        details: { registryId: registry.id },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: "registry-rollback",
      }],
    )).rejects.toThrow();

    expect((await storage.getQvdRegistryEntry(registry.id))!.lastStatus).toBe("ok");
  }, 30_000);

  it("commits detector statuses and chained audits together without false drift", async () => {
    const storage = await getStorage();
    const { runRegistryDriftCheck } = await import("../services/qvdRegistryDriftDetector");
    const broken = await storage.createQvdRegistryEntry({
      filenamePattern: "AtomicDrift_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "host", database: "db", table: "t" },
    });
    const healthy = await storage.createQvdRegistryEntry({
      filenamePattern: "AtomicHealthy_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "host", database: "db", table: "t" },
    });
    await storage.recordRegistryProbeResults([
      { id: broken.id, status: "ok", message: "baseline", durationMs: 1, checkedAt: new Date() },
      { id: healthy.id, status: "ok", message: "baseline", durationMs: 1, checkedAt: new Date() },
    ]);
    const entries = [
      (await storage.getQvdRegistryEntry(broken.id))!,
      (await storage.getQvdRegistryEntry(healthy.id))!,
    ];

    const result = await runRegistryDriftCheck({
      trigger: "scheduled",
      actor: { userId: null, username: "registry-atomic-success", ipAddress: null, userAgent: null },
      deps: {
        listEntries: async () => entries,
        probe: async () => [
          { id: broken.id, status: "unreachable", message: "sensitive provider text", durationMs: 2 },
          { id: healthy.id, status: "ok", message: "healthy", durationMs: 1 },
        ],
        appendHistory: async () => {},
        persistConnectionSnapshot: async () => {},
        listSimilarTables: async () => [],
        insertRebindSuggestions: async () => [],
        dismissRebindSuggestionsForRegistry: async () => 0,
      },
    });

    expect(result.newlyBroken.map((r) => r.id)).toEqual([broken.id]);
    expect((await storage.getQvdRegistryEntry(broken.id))!.lastStatus).toBe("unreachable");
    expect((await storage.getQvdRegistryEntry(healthy.id))!.lastStatus).toBe("ok");
    const logs = (await storage.getAuditLogs({ limit: 50 }))
      .filter((l) => l.username === "registry-atomic-success");
    expect(logs.map((l) => l.action).sort()).toEqual([
      "qvd_registry_drift_detected",
      "qvd_registry_validated",
    ]);
    const drift = logs.find((l) => l.action === "qvd_registry_drift_detected")!;
    expect(JSON.stringify(drift.details)).not.toContain("sensitive provider text");
    expect((await storage.verifyAuditChain()).ok).toBe(true);

    await runRegistryDriftCheck({
      trigger: "scheduled",
      actor: { userId: null, username: "registry-no-false-drift", ipAddress: null, userAgent: null },
      deps: {
        listEntries: async () => [(await storage.getQvdRegistryEntry(healthy.id))!],
        probe: async () => [{ id: healthy.id, status: "ok", message: "healthy", durationMs: 1 }],
        appendHistory: async () => {},
        persistConnectionSnapshot: async () => {},
        listSimilarTables: async () => [],
        insertRebindSuggestions: async () => [],
        dismissRebindSuggestionsForRegistry: async () => 0,
      },
    });
    const noFalseLogs = (await storage.getAuditLogs({ limit: 50 }))
      .filter((l) => l.username === "registry-no-false-drift");
    expect(noFalseLogs.map((l) => l.action)).toEqual(["qvd_registry_validated"]);
  }, 30_000);
});

// Review fixes (Task #550): audited DELETEs. (1) Storage methods that own an
// internal transaction (demoted-FK cascades like deleteValidationRule) must
// still work on the transaction-bound storage runAuditedMutation provides —
// Kysely throws on transaction() inside a Transaction, so withOwnTransaction
// joins the caller's transaction instead. (2) A delete that matched no row
// reports false so callers skip the audit row — the chain must never claim a
// deletion that did not happen.
describe("audited governance deletes (real sqlite)", () => {
  it("deleteValidationRule (internal FK-cascade transaction) commits row + audit atomically inside runAuditedMutation", async () => {
    const storage = await getStorage();
    const rule = await storage.createValidationRule({
      name: "atomic-delete-me",
      validationType: "row_count",
    } as any);
    expect(await storage.getValidationRule(rule.id)).toBeDefined();

    const deleted = await storage.runAuditedMutation(
      (s) => s.deleteValidationRule(rule.id),
      (ok) =>
        ok
          ? [
              {
                jobId: null,
                action: "governance_record_deleted",
                details: { recordType: "validation_rule", recordId: rule.id },
                ipAddress: null,
                userAgent: null,
                userId: null,
                username: "atomic-deleter",
              },
            ]
          : [],
    );

    expect(deleted).toBe(true);
    expect(await storage.getValidationRule(rule.id)).toBeUndefined();
    const logs = await storage.getAuditLogs({ limit: 10 });
    const mine = logs.find((l) => l.username === "atomic-deleter");
    expect(mine).toBeDefined();
    expect(mine!.action).toBe("governance_record_deleted");
  }, 30_000);

  it("a no-op delete (missing id) returns false and appends NO audit row", async () => {
    const storage = await getStorage();
    const before = (await storage.getAuditLogs({ limit: 50 })).length;

    const deleted = await storage.runAuditedMutation(
      (s) => s.deleteValidationRule("does-not-exist"),
      (ok) =>
        ok
          ? [
              {
                jobId: null,
                action: "governance_record_deleted",
                details: { recordType: "validation_rule", recordId: "does-not-exist" },
                ipAddress: null,
                userAgent: null,
                userId: null,
                username: "atomic-noop-deleter",
              },
            ]
          : [],
    );

    expect(deleted).toBe(false);
    const logs = await storage.getAuditLogs({ limit: 50 });
    expect(logs.length).toBe(before);
    expect(logs.find((l) => l.username === "atomic-noop-deleter")).toBeUndefined();
  }, 30_000);
});

describe("audited probe credential mutations (real sqlite)", () => {
  it("concurrent create-if-absent has one winner and never overwrites it", async () => {
    const storage = await getStorage();
    const key = "qvdProbeCredentials.sql_server:atomic-race.example.com:1433";
    const outcomes = await Promise.all([
      storage.createAppSettingIfAbsent(key, "winner-a", "alice"),
      storage.createAppSettingIfAbsent(key, "winner-b", "bob"),
    ]);
    expect(outcomes.sort()).toEqual([false, true]);
    const stored = await storage.getAppSetting(key);
    expect(["winner-a", "winner-b"]).toContain(stored?.value);

    expect(
      await storage.createAppSettingIfAbsent(key, "must-not-overwrite", "mallory"),
    ).toBe(false);
    expect((await storage.getAppSetting(key))?.value).toBe(stored?.value);
  }, 30_000);

  it("rolls back a create-if-absent credential when its audit append fails", async () => {
    const storage = await getStorage();
    const key =
      "qvdProbeCredentials.sql_server:atomic-create-rollback.example.com:1433";

    await expect(
      storage.runAuditedMutation(
        (s) => s.createAppSettingIfAbsent(key, "encrypted-test-value", "alice"),
        () => [
          {
            jobId: null,
            action: "___definitely_not_a_real_action___",
            details: { op: "probe_credentials_carried_over" },
            ipAddress: null,
            userAgent: null,
            userId: null,
            username: "probe-create-rollback",
          },
        ],
      ),
    ).rejects.toThrow();

    expect(await storage.getAppSetting(key)).toBeUndefined();
  }, 30_000);

  it("rolls back an app_settings credential write when its audit append fails", async () => {
    const storage = await getStorage();
    const {
      getProbeCredentialByFingerprint,
      setProbeCredential,
    } = await import("../services/qvdProbeCredentials");
    const fingerprint = "sql_server:atomic-write.example.com:1433";

    await expect(
      storage.runAuditedMutation(
        (s) =>
          setProbeCredential(
            fingerprint,
            { user: "reader", password: "secret" },
            "atomic-tester",
            s,
          ),
        () => [
          {
            jobId: null,
            action: "___definitely_not_a_real_action___",
            details: { op: "probe_credentials_updated" },
            ipAddress: null,
            userAgent: null,
            userId: null,
            username: "probe-atomic-rollback",
          },
        ],
      ),
    ).rejects.toThrow();

    expect(await getProbeCredentialByFingerprint(fingerprint)).toBeNull();
  }, 30_000);

  it("a missing credential delete is a no-op and appends no audit row", async () => {
    const storage = await getStorage();
    const { deleteProbeCredential } = await import(
      "../services/qvdProbeCredentials"
    );
    const before = (await storage.getAuditLogs({ limit: 50 })).length;

    const deleted = await storage.runAuditedMutation(
      (s) =>
        deleteProbeCredential(
          "sql_server:atomic-missing.example.com:1433",
          s,
        ),
      (ok) =>
        ok
          ? [
              {
                jobId: null,
                action: "qvd_registry_changed",
                details: { op: "probe_credentials_cleared" },
                ipAddress: null,
                userAgent: null,
                userId: null,
                username: "probe-atomic-noop",
              },
            ]
          : [],
    );

    expect(deleted).toBe(false);
    const logs = await storage.getAuditLogs({ limit: 50 });
    expect(logs.length).toBe(before);
    expect(logs.find((l) => l.username === "probe-atomic-noop")).toBeUndefined();
  }, 30_000);

  it("rolls back a credential delete when its audit append fails", async () => {
    const storage = await getStorage();
    const {
      deleteProbeCredential,
      getProbeCredentialByFingerprint,
      setProbeCredential,
    } = await import("../services/qvdProbeCredentials");
    const fingerprint = "sql_server:atomic-delete.example.com:1433";
    await setProbeCredential(
      fingerprint,
      { user: "reader", password: "secret" },
      "atomic-tester",
    );

    await expect(
      storage.runAuditedMutation(
        (s) => deleteProbeCredential(fingerprint, s),
        () => [
          {
            jobId: null,
            action: "___definitely_not_a_real_action___",
            details: { op: "probe_credentials_cleared" },
            ipAddress: null,
            userAgent: null,
            userId: null,
            username: "probe-delete-rollback",
          },
        ],
      ),
    ).rejects.toThrow();

    expect(await getProbeCredentialByFingerprint(fingerprint)).toMatchObject({
      user: "reader",
      password: "secret",
    });
  }, 30_000);
});

describe("audited QVD registry deletes (real sqlite)", () => {
  it("uses affected-row evidence and rolls the delete back when its audit fails", async () => {
    const storage = await getStorage();
    const entry = await storage.createQvdRegistryEntry({
      filenamePattern: "atomic-qvd-delete-*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "safe", database: "safe", table: "safe" },
    } as any);

    await expect(
      storage.runAuditedMutation(
        (s) => s.deleteQvdRegistryEntry(entry.id),
        (deleted) =>
          deleted
            ? [{
                jobId: null,
                action: "___definitely_not_a_real_action___",
                details: { op: "delete", id: entry.id },
                ipAddress: null,
                userAgent: null,
                userId: null,
                username: "qvd-atomic-rollback",
              }]
            : [],
      ),
    ).rejects.toThrow();

    expect(await storage.getQvdRegistryEntry(entry.id)).toBeDefined();
    expect(await storage.deleteQvdRegistryEntry(entry.id)).toBe(true);
    expect(await storage.deleteQvdRegistryEntry(entry.id)).toBe(false);
  }, 30_000);
});
