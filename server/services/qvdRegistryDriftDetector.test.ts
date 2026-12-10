/**
 * Unit tests for the scheduled-drift detector (Task #37). Exercises:
 *  - empty registry no-op (still emits validate audit)
 *  - persistence of probe results to storage
 *  - drift diff (was-ok → unreachable triggers audit; was-broken stays
 *    silent; not_supported / error don't trigger drift)
 *  - manual + scheduled triggers both flow through the same path
 *  - probe error containment (audit still emitted)
 *  - large drift detail payload is truncated
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runRegistryDriftCheck } from "./qvdRegistryDriftDetector";
import type { QvdRegistryEntry } from "@shared/schema";

function entry(over: Partial<QvdRegistryEntry> = {}): QvdRegistryEntry {
  return {
    id: over.id ?? "id-1",
    filenamePattern: over.filenamePattern ?? "Sales_*.qvd",
    upstreamKind: over.upstreamKind ?? "sql_server",
    upstreamConfig: over.upstreamConfig ?? { server: "host,1433", database: "db", schema: "dbo", table: "t" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: over.lastStatus ?? null,
    lastMessage: over.lastMessage ?? null,
    lastCheckedAt: over.lastCheckedAt ?? null,
    lastDurationMs: over.lastDurationMs ?? null,
  };
}

describe("runRegistryDriftCheck", () => {
  let listEntries: ReturnType<typeof vi.fn>;
  let probe: ReturnType<typeof vi.fn>;
  let recordResults: ReturnType<typeof vi.fn>;
  let appendHistory: ReturnType<typeof vi.fn>;
  let appendAudit: ReturnType<typeof vi.fn>;
  let commitResultsAndAudits: ReturnType<typeof vi.fn>;
  let now: ReturnType<typeof vi.fn>;
  let persistConnectionSnapshot: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    listEntries = vi.fn();
    probe = vi.fn();
    recordResults = vi.fn().mockResolvedValue(undefined);
    appendHistory = vi.fn().mockResolvedValue(undefined);
    appendAudit = vi.fn().mockResolvedValue("hash");
    commitResultsAndAudits = vi.fn(async (rows, audits) => {
      await recordResults(rows);
      for (const audit of audits) await appendAudit(audit);
    });
    now = vi.fn(() => new Date("2026-05-08T12:00:00.000Z"));
    persistConnectionSnapshot = vi.fn().mockResolvedValue(undefined);
  });

  const makeDeps = () => ({
    listEntries,
    probe,
    commitResultsAndAudits,
    appendHistory,
    now,
    persistConnectionSnapshot,
  });

  it("empty registry: no probe, but executes the atomic seam for its validate audit", async () => {
    listEntries.mockResolvedValue([]);
    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(probe).not.toHaveBeenCalled();
    expect(commitResultsAndAudits).toHaveBeenCalledTimes(1);
    expect(recordResults).toHaveBeenCalledWith([]);
    expect(appendAudit).toHaveBeenCalledTimes(1);
    expect(appendAudit.mock.calls[0][0].action).toBe("qvd_registry_validated");
    expect(appendAudit.mock.calls[0][0].details).toMatchObject({ count: 0, trigger: "scheduled" });
    expect(r.count).toBe(0);
    expect(r.newlyBroken).toEqual([]);
  });

  it("persists every probe result with the shared checkedAt", async () => {
    listEntries.mockResolvedValue([entry({ id: "a" }), entry({ id: "b", filenamePattern: "B_*.qvd" })]);
    probe.mockResolvedValue([
      { id: "a", status: "ok", message: "host:1433 reachable", durationMs: 12 },
      { id: "b", status: "unreachable", message: "host ECONNREFUSED", durationMs: 3000 },
    ]);
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(recordResults).toHaveBeenCalledTimes(1);
    const written = recordResults.mock.calls[0][0];
    expect(written).toHaveLength(2);
    for (const w of written) {
      expect(w.checkedAt).toEqual(new Date("2026-05-08T12:00:00.000Z"));
    }
    expect(written[0]).toMatchObject({ id: "a", status: "ok", durationMs: 12 });
    expect(written[1]).toMatchObject({ id: "b", status: "unreachable" });
  });

  it("emits drift audit when a previously-ok row goes unreachable", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "host ECONNREFUSED", durationMs: 3000 },
    ]);
    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(r.newlyBroken).toHaveLength(1);
    expect(r.newlyBroken[0]).toMatchObject({ id: "a", previousStatus: "ok", status: "unreachable" });
    const driftCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_drift_detected");
    expect(driftCall).toBeTruthy();
    expect(driftCall![0].details).toMatchObject({ trigger: "scheduled", count: 1 });
  });

  it("emits drift audit when a never-checked row is unreachable on first run", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: null })]);
    probe.mockResolvedValue([
      { id: "a", status: "table_missing", message: "/share/x.parquet not found", durationMs: 5 },
    ]);
    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(r.newlyBroken).toHaveLength(1);
    expect(r.newlyBroken[0].previousStatus).toBeNull();
  });

  it("does NOT re-alert when a row was already broken last run", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "unreachable" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "still down", durationMs: 3000 },
    ]);
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    const driftCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_drift_detected");
    expect(driftCall).toBeFalsy();
  });

  it("does NOT alert on not_supported / error statuses", async () => {
    listEntries.mockResolvedValue([
      entry({ id: "a", lastStatus: "ok", upstreamKind: "odbc" }),
      entry({ id: "b", lastStatus: "ok" }),
    ]);
    probe.mockResolvedValue([
      { id: "a", status: "not_supported", message: "ODBC", durationMs: 0 },
      { id: "b", status: "error", message: "bad config", durationMs: 0 },
    ]);
    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(r.newlyBroken).toHaveLength(0);
    const driftCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_drift_detected");
    expect(driftCall).toBeFalsy();
  });

  it("manual trigger flows through the same path with actor metadata", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "down", durationMs: 100 },
    ]);
    await runRegistryDriftCheck({
      trigger: "manual",
      actor: { userId: "u-1", username: "alice", ipAddress: "10.0.0.1", userAgent: "ua" },
      deps: makeDeps(),
    });
    const validateCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_validated");
    expect(validateCall![0]).toMatchObject({
      userId: "u-1",
      username: "alice",
      ipAddress: "10.0.0.1",
      userAgent: "ua",
      details: { trigger: "manual" },
    });
  });

  it("truncates drift detail rows above the cap", async () => {
    const entries = Array.from({ length: 75 }, (_, i) =>
      entry({ id: `id-${i}`, filenamePattern: `P${i}_*.qvd`, lastStatus: "ok" }),
    );
    listEntries.mockResolvedValue(entries);
    probe.mockResolvedValue(
      entries.map((e) => ({ id: e.id, status: "unreachable" as const, message: "down", durationMs: 1 })),
    );
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    const driftCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_drift_detected");
    expect(driftCall![0].details).toMatchObject({ count: 75, truncated: true });
    expect(driftCall![0].details.rows).toHaveLength(50);
  });

  it("appends per-row probe history with the shared checkedAt (Task #44)", async () => {
    listEntries.mockResolvedValue([entry({ id: "a" }), entry({ id: "b" })]);
    probe.mockResolvedValue([
      { id: "a", status: "ok", message: "up", durationMs: 12 },
      { id: "b", status: "unreachable", message: "down", durationMs: 3000 },
    ]);
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(appendHistory).toHaveBeenCalledTimes(1);
    const written = appendHistory.mock.calls[0][0];
    expect(written).toHaveLength(2);
    expect(written[0]).toMatchObject({ registryId: "a", status: "ok", durationMs: 12 });
    expect(written[1]).toMatchObject({ registryId: "b", status: "unreachable" });
    for (const w of written) {
      expect(w.checkedAt).toEqual(new Date("2026-05-08T12:00:00.000Z"));
    }
  });

  it("history-append failure does not abort the run (audit + snapshot still happen)", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "down", durationMs: 100 },
    ]);
    appendHistory.mockRejectedValue(new Error("FK violation simulated"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(recordResults).toHaveBeenCalled();
    expect(r.newlyBroken).toHaveLength(1);
    const driftCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_drift_detected");
    expect(driftCall).toBeTruthy();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("executes status writes and mandatory audits through the combined seam", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "down", durationMs: 100 },
    ]);
    const callOrder: string[] = [];
    recordResults.mockImplementation(async () => {
      callOrder.push("record");
    });
    appendAudit.mockImplementation(async () => {
      callOrder.push("audit");
      return "hash";
    });
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(commitResultsAndAudits).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(["record", "audit", "audit"]);
  });

  it("does not include provider message text in drift audit details", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "secret provider diagnostic", durationMs: 100 },
    ]);
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    const driftCall = appendAudit.mock.calls.find((c) => c[0].action === "qvd_registry_drift_detected");
    expect(JSON.stringify(driftCall![0].details)).not.toContain("secret provider diagnostic");
    expect(driftCall![0].details.rows[0]).toMatchObject({
      id: "a",
      status: "unreachable",
      reasonCode: "unreachable",
    });
  });

  it("threads structured verification into results and the connection snapshot (Task #399)", async () => {
    const entries = [entry({ id: "a" }), entry({ id: "b", filenamePattern: "B_*.qvd" })];
    listEntries.mockResolvedValue(entries);
    probe.mockResolvedValue([
      { id: "a", status: "ok", message: "verified", durationMs: 12, verification: "signed_in" },
      { id: "b", status: "ok", message: "reachable", durationMs: 3, verification: "reachability_only" },
    ]);
    const r = await runRegistryDriftCheck({ trigger: "manual", actor: { userId: "u", username: "admin", ipAddress: null, userAgent: null }, deps: makeDeps() });
    expect(r.results.map((x) => x.verification)).toEqual(["signed_in", "reachability_only"]);
    expect(persistConnectionSnapshot).toHaveBeenCalledTimes(1);
    expect(persistConnectionSnapshot.mock.calls[0][0]).toMatchObject({
      trigger: "manual",
      runBy: "admin",
    });
    expect(persistConnectionSnapshot.mock.calls[0][0].entries).toHaveLength(2);
    expect(persistConnectionSnapshot.mock.calls[0][0].results[1].verification).toBe("reachability_only");
  });

  it("empty registry still persists an EMPTY connection snapshot", async () => {
    listEntries.mockResolvedValue([]);
    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(persistConnectionSnapshot).toHaveBeenCalledTimes(1);
    expect(persistConnectionSnapshot.mock.calls[0][0]).toMatchObject({
      runBy: null,
      entries: [],
      results: [],
    });
  });

  it("connection-snapshot persist failure never aborts the run", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "down", durationMs: 100 },
    ]);
    persistConnectionSnapshot.mockRejectedValue(new Error("app_settings write failed"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });
    expect(r.newlyBroken).toHaveLength(1);
    expect(recordResults).toHaveBeenCalled();
    expect(appendAudit).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
