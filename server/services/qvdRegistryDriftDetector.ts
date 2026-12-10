/**
 * Scheduled-drift detector for the QVD source registry (Task #37).
 *
 * Task #32 shipped on-demand validation behind an admin button. Drift
 * stayed silent until someone remembered to click it — an upstream
 * could have been renamed weeks before anyone noticed. This module
 * wraps the same `probeRegistry` call so:
 *
 *   1. The manual `/validate` route and the nightly scheduled job run
 *      bit-identical probe code (no risk of the two drifting apart).
 *   2. Per-row results are persisted on `qvd_source_registry` so the
 *      UI can show "checked Xh ago" without re-probing.
 *   3. Newly-broken rows since the last run (was OK / unchecked → now
 *      `unreachable` / `table_missing`) are surfaced as a
 *      `qvd_registry_drift_detected` audit row, the forensic trail
 *      admins/SOCs can alert on.
 *
 * The detector is deliberately credential-free (see qvdRegistryProbe.ts
 * for the rationale) and resilient — every probe error is captured per
 * row, never thrown out of the function. A registry with zero entries
 * is a valid no-op.
 */
import { storage } from "../storage";
import {
  probeRegistry,
  type ProbeStatus,
  type ProbeResult,
  type ProbeVerification,
} from "./qvdRegistryProbe";
import {
  classifyConnectionStatus,
  summarizeConnectionDisplays,
  type ConnectionStatusDisplay,
  type ConnectionVerificationSummary,
} from "@shared/connectionStatus";
import { recordConnectionSweep } from "./connectionReadinessStore";
import { defaultDbProbe } from "./qvdRegistryDbProbe";
import { getProbeCredentialFor } from "./qvdProbeCredentials";
import type { AuditWritePayload } from "../audit/chain";
import type { RegistryProbeRecord } from "../storage/qvdRegistry";
import {
  generateRebindCandidatesForEntry,
  rebindSignature,
  type ListSimilarTablesFn,
} from "./rebindSuggester";
import { defaultListSimilarTables } from "./qvdRegistrySimilarTables";
import type { QvdRegistryEntry, InsertQvdRegistryRebindSuggestion } from "@shared/schema";

/**
 * Rows whose status went FROM "ok or never-checked" TO one of these
 * count as new drift. `not_supported` is excluded: it means "we can't
 * probe this kind", not "the upstream broke", and would otherwise
 * spam the audit chain on every run for ODBC/TNS-only entries. `error`
 * is excluded for the same reason — it's an internal config issue
 * (e.g. unparseable server string), not upstream drift.
 */
const FAIL_STATUSES = new Set<ProbeStatus>(["unreachable", "table_missing"]);

export interface DriftRunSummary {
  checkedAt: string;
  trigger: "manual" | "scheduled";
  count: number;
  summary: Record<ProbeStatus, number>;
  /**
   * Task #413: counts by five-word vocabulary. Signed-in and
   * reachable-only are separate on purpose — never sum them.
   */
  verificationSummary: ConnectionVerificationSummary;
  /** Per-entry results enriched with pattern + kind for audit/UX. */
  results: Array<{
    id: string;
    filenamePattern: string;
    /** Task #417 — dir pin: tells apart same-pattern entries per origin. */
    sourceDirPath?: string | null;
    upstreamKind: QvdRegistryEntry["upstreamKind"];
    status: ProbeStatus;
    message: string;
    durationMs: number;
    checkedAt: string;
    /** Task #399: structured how-much-was-proven signal (absent = none). */
    verification?: ProbeVerification;
    /** Task #413: server-computed five-word display for this row. */
    display: ConnectionStatusDisplay;
  }>;
  /** Task #58: count of new rebind candidates persisted this run. */
  suggestionsProposed?: number;
  /** Task #58: count of pending rebind suggestions auto-dismissed (drift cleared). */
  suggestionsAutoDismissed?: number;
  /** Rows newly-broken since the previous probe. */
  newlyBroken: Array<{
    id: string;
    filenamePattern: string;
    /** Task #417 — dir pin: tells apart same-pattern entries per origin. */
    sourceDirPath?: string | null;
    upstreamKind: QvdRegistryEntry["upstreamKind"];
    previousStatus: string | null;
    status: ProbeStatus;
    message: string;
  }>;
}

export interface RunDriftCheckOptions {
  /** Distinguishes the on-demand button click from the cron tick. */
  trigger: "manual" | "scheduled";
  /** Optional actor for the validate-run audit row. */
  actor?: { userId: string | null; username: string | null; ipAddress: string | null; userAgent: string | null };
  /**
   * Injected for tests so the scheduler can be exercised without
   * standing up a SQL Server. Default uses the production storage +
   * probe + audit log.
   */
  deps?: Partial<DriftDeps>;
}

export interface DriftDeps {
  listEntries: () => Promise<QvdRegistryEntry[]>;
  probe: typeof probeRegistry;
  /**
   * The production atomicity boundary: latest statuses and every mandatory
   * audit for the run commit together. Test fakes must execute both parts of
   * this seam rather than replacing either side independently.
   */
  commitResultsAndAudits: (
    rows: RegistryProbeRecord[],
    audits: AuditWritePayload[],
  ) => Promise<void>;
  /**
   * Task #44: append-only per-row probe history. Called once per run
   * with the full batch so the storage layer can trim each touched
   * registry_id to the retention cap in one pass. Best-effort — a
   * thrown insert is caught at the call site so the run still emits
   * audits and returns its summary.
   */
  appendHistory: (
    rows: Array<{
      registryId: string;
      status: string;
      message: string;
      durationMs: number;
      checkedAt: Date;
      /** Task #413: verification level persisted alongside status. */
      verification?: string | null;
    }>,
  ) => Promise<void>;
  now: () => Date;
  /**
   * Task #58 — info-schema query for the rebind suggester. Default
   * uses the credentialed driver helpers; tests inject a stub.
   */
  listSimilarTables: ListSimilarTablesFn;
  /**
   * Task #58 — bulk-insert pending rebind suggestions for one
   * registry id. Returns the inserted rows so the run summary can
   * report how many new proposals it added.
   */
  insertRebindSuggestions: (
    rows: InsertQvdRegistryRebindSuggestion[],
  ) => Promise<Array<{ id: string }>>;
  /** Bulk-dismiss pending rebind suggestions when drift clears. */
  dismissRebindSuggestionsForRegistry: (registryId: string, reviewedBy: string | null) => Promise<number>;
  /**
   * Task #399: persist the connection-readiness tri-state snapshot for this
   * run (Data Connections page + go-live signal + evidence export). Called
   * best-effort on EVERY path — scheduled, Validate button, sweep endpoint —
   * so the readiness view can never diverge from whichever path ran last.
   */
  persistConnectionSnapshot: (input: {
    checkedAt: string;
    trigger: "manual" | "scheduled";
    runBy: string | null;
    entries: QvdRegistryEntry[];
    results: Array<ProbeResult & { id: string }>;
  }) => Promise<void>;
}

const defaultDeps: DriftDeps = {
  listEntries: () => storage.listQvdRegistry(),
  // Thread the credentialed + verifying probe (admin-stored logins +
  // SELECT-1 table existence check) so the scheduled run is bit-
  // identical to the manual /validate path.
  probe: (entries) =>
    probeRegistry(entries, {
      getCredentials: getProbeCredentialFor,
      dbProbe: defaultDbProbe,
    }),
  commitResultsAndAudits: async (rows, audits) => {
    await storage.runAuditedMutation(
      async (trxStorage) => {
        await trxStorage.recordRegistryProbeResults(rows);
      },
      () => audits,
    );
  },
  appendHistory: (rows) => storage.appendRegistryProbeHistory(rows),
  now: () => new Date(),
  listSimilarTables: defaultListSimilarTables,
  insertRebindSuggestions: (rows) => storage.bulkInsertRebindSuggestions(rows),
  dismissRebindSuggestionsForRegistry: (registryId, reviewedBy) =>
    storage.dismissPendingRebindSuggestionsForRegistry(registryId, reviewedBy),
  persistConnectionSnapshot: async (input) => {
    await recordConnectionSweep(input);
  },
};

export async function runRegistryDriftCheck(
  opts: RunDriftCheckOptions,
): Promise<DriftRunSummary> {
  const deps: DriftDeps = { ...defaultDeps, ...(opts.deps ?? {}) };
  const entries = await deps.listEntries();
  const checkedAtDate = deps.now();
  const checkedAt = checkedAtDate.toISOString();

  const summary: Record<ProbeStatus, number> = {
    ok: 0,
    unreachable: 0,
    table_missing: 0,
    not_supported: 0,
    error: 0,
  };

  if (entries.length === 0) {
    // Still emit the validate-run audit row so an empty registry leaves
    // a forensic trail (proves the scheduler is alive). Drift audit is
    // skipped — there's nothing to compare against.
    await deps.commitResultsAndAudits([], [{
      jobId: null,
      userId: opts.actor?.userId ?? null,
      username: opts.actor?.username ?? null,
      action: "qvd_registry_validated",
      details: { count: 0, summary, trigger: opts.trigger },
      ipAddress: opts.actor?.ipAddress ?? null,
      userAgent: opts.actor?.userAgent ?? null,
    }]);
    // Task #399: persist an EMPTY connection-readiness snapshot too — an
    // admin who deleted the last mapping should see "0 connections", not
    // yesterday's rows. Best-effort, same as the non-empty path.
    try {
      await deps.persistConnectionSnapshot({
        checkedAt,
        trigger: opts.trigger,
        runBy: opts.actor?.username ?? null,
        entries: [],
        results: [],
      });
    } catch (err) {
      console.error("[driftDetector] connection-readiness snapshot persist failed:", err);
    }
    return {
      checkedAt,
      trigger: opts.trigger,
      count: 0,
      summary,
      verificationSummary: { signedIn: 0, reachableOnly: 0, failed: 0, notSupported: 0 },
      results: [],
      newlyBroken: [],
    };
  }

  const probeResults = await deps.probe(entries);
  for (const r of probeResults) summary[r.status]++;

  const entryById = new Map(entries.map((e) => [e.id, e]));
  const enriched = probeResults.map((r) => {
    const entry = entryById.get(r.id)!;
    return {
      id: r.id,
      filenamePattern: entry.filenamePattern,
      sourceDirPath: entry.sourceDirPath ?? null,
      upstreamKind: entry.upstreamKind,
      status: r.status,
      message: r.message,
      durationMs: r.durationMs,
      checkedAt,
      verification: r.verification,
      // Task #413: server-computed five-word display — clients render
      // these strings, never re-derive them.
      display: classifyConnectionStatus(r.status, r.verification),
    };
  });
  const verificationSummary = summarizeConnectionDisplays(
    enriched.map((e) => e.display),
  );

  // Diff: was OK or never-checked → now in FAIL_STATUSES. Rows that
  // were already failing are *not* re-alerted — the alert is for new
  // drift, not for a static failed state. Treats `last_status` of
  // `not_supported` / `error` like "never checked" because those don't
  // confirm the upstream was healthy.
  const newlyBroken: DriftRunSummary["newlyBroken"] = [];
  for (const r of probeResults) {
    if (!FAIL_STATUSES.has(r.status)) continue;
    const entry = entryById.get(r.id)!;
    const prev = entry.lastStatus;
    const wasHealthyOrUnknown =
      prev === null ||
      prev === undefined ||
      prev === "ok" ||
      // Promote previous `not_supported`/`error` only if THIS status is
      // genuinely new (i.e. we never had a confirmed-failing row for it).
      (prev !== "unreachable" && prev !== "table_missing");
    if (wasHealthyOrUnknown) {
      newlyBroken.push({
        id: r.id,
        filenamePattern: entry.filenamePattern,
        sourceDirPath: entry.sourceDirPath ?? null,
        upstreamKind: entry.upstreamKind,
        previousStatus: prev ?? null,
        status: r.status,
        message: r.message,
      });
    }
  }

  const audits: AuditWritePayload[] = [{
    jobId: null,
    userId: opts.actor?.userId ?? null,
    username: opts.actor?.username ?? null,
    action: "qvd_registry_validated",
    details: { count: probeResults.length, summary, trigger: opts.trigger },
    ipAddress: opts.actor?.ipAddress ?? null,
    userAgent: opts.actor?.userAgent ?? null,
  }];

  // Drift audit only when something newly broke. Capacity-cap the
  // detail blob to a reasonable size so a registry-wide outage (e.g.
  // a bad firewall rule blocking 500 mappings at once) doesn't push a
  // multi-MB JSON into the audit chain.
  if (newlyBroken.length > 0) {
    const MAX_DETAILS = 50;
    audits.push({
      jobId: null,
      userId: opts.actor?.userId ?? null,
      username: opts.actor?.username ?? null,
      action: "qvd_registry_drift_detected",
      details: {
        trigger: opts.trigger,
        count: newlyBroken.length,
        truncated: newlyBroken.length > MAX_DETAILS,
        rows: newlyBroken.slice(0, MAX_DETAILS).map((row) => ({
          id: row.id,
          filenamePattern: row.filenamePattern,
          previousStatus: row.previousStatus,
          status: row.status,
          reasonCode: row.status,
        })),
      },
      ipAddress: opts.actor?.ipAddress ?? null,
      userAgent: opts.actor?.userAgent ?? null,
    });
  }

  await deps.commitResultsAndAudits(
    probeResults.map((r) => ({
      id: r.id,
      status: r.status,
      message: r.message,
      durationMs: r.durationMs,
      checkedAt: checkedAtDate,
      verification: r.verification ?? "none",
    })),
    audits,
  );

  // Probe history and the connection-readiness snapshot are ancillary,
  // best-effort records. They intentionally sit outside the status/audit
  // transaction and cannot weaken its all-or-nothing guarantee.
  try {
    await deps.appendHistory(
      probeResults.map((r) => ({
        registryId: r.id,
        status: r.status,
        message: r.message,
        durationMs: r.durationMs,
        checkedAt: checkedAtDate,
        verification: r.verification ?? "none",
      })),
    );
  } catch {
    console.error("[driftDetector] appendHistory failed");
  }

  try {
    await deps.persistConnectionSnapshot({
      checkedAt,
      trigger: opts.trigger,
      runBy: opts.actor?.username ?? null,
      entries,
      results: probeResults,
    });
  } catch {
    console.error("[driftDetector] connection-readiness snapshot persist failed");
  }

  // Task #58: rebind suggestion generation + auto-dismiss.
  // For every row currently `table_missing`, ask the suggester for
  // candidates. For every row that flipped from `table_missing` → `ok`
  // (drift cleared), bulk-dismiss any still-pending suggestions for it
  // — analysts shouldn't see stale "rebind to FOO" cards after the
  // upstream is healthy again. Both paths are best-effort: a thrown
  // suggester or storage error is logged and swallowed so the
  // detector's audit + snapshot guarantees stay intact.
  let suggestionsProposed = 0;
  let suggestionsAutoDismissed = 0;
  for (const r of probeResults) {
    const entry = entryById.get(r.id)!;
    if (r.status === "table_missing") {
      try {
        const result = await generateRebindCandidatesForEntry({
          entry,
          listSimilar: deps.listSimilarTables,
        });
        if (!result.skipped && result.candidates.length > 0) {
          const inserted = await deps.insertRebindSuggestions(
            result.candidates.map((c) => ({
              registryId: entry.id,
              candidateSchema: c.schema ?? null,
              candidateTable: c.table,
              confidence: c.confidence,
              score: c.score,
              reason: c.reason,
              signature: rebindSignature(entry.id, c.schema, c.table),
            })),
          );
          suggestionsProposed += inserted.length;
        }
      } catch (err) {
        console.error("[driftDetector] rebind suggestion failed:", err);
      }
    } else if (r.status === "ok" && entry.lastStatus === "table_missing") {
      try {
        const dismissed = await deps.dismissRebindSuggestionsForRegistry(entry.id, null);
        suggestionsAutoDismissed += dismissed;
      } catch (err) {
        console.error("[driftDetector] rebind auto-dismiss failed:", err);
      }
    }
  }

  return {
    checkedAt,
    trigger: opts.trigger,
    count: probeResults.length,
    summary,
    verificationSummary,
    results: enriched,
    newlyBroken,
    suggestionsProposed,
    suggestionsAutoDismissed,
  };
}
