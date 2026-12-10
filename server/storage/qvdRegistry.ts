import type { AppDatabase } from "../db";
import { returnAll, takeTop } from "../db/sqlCompat";
import { canonicalDirPin, canonicalShaPin } from "@shared/qvdPatternMatch";
import type {
  QvdRegistryEntry,
  InsertQvdRegistryEntry,
  QvdRegistryProbeHistoryEntry,
  QvdUpstreamKind,
  QvdUpstreamConfig,
} from "@shared/schema";
import { toBulkImportRowError } from "../services/bulkImportError";
import { withOwnTransaction } from "./trxAware";

/**
 * Default retention for `qvd_registry_probe_history` rows per
 * `registry_id`. At the default nightly cadence + occasional manual
 * /validate clicks this is roughly a month of history — enough to spot
 * weekly flap patterns without letting the table grow unboundedly.
 * Override per-call from `appendRegistryProbeHistory`.
 */
export const DEFAULT_PROBE_HISTORY_RETAIN = 30;

/**
 * Row metadata threaded through `bulkUpsertQvdRegistry` so that, when
 * SQL Server rejects one row mid-transaction, the caller can surface
 * the offending row number / pattern rather than a generic "transaction
 * rolled back" message. Both fields are optional — non-CSV callers can
 * omit them and just get the original error attribution.
 */
export type BulkCreateItem = InsertQvdRegistryEntry & { rowNumber?: number };
export type BulkUpdateItem = {
  id: string;
  payload: Partial<InsertQvdRegistryEntry>;
  rowNumber?: number;
};

/**
 * Provider-neutral selected-row boundaries. Both SQLite and tedious return
 * dates after their dialect plugins have decoded the underlying value.
 */
export interface QvdRegistryProviderRow {
  id: string;
  filename_pattern: string;
  upstream_kind: string;
  upstream_config: string;
  source_dir_path: string | null;
  content_sha256: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  last_status: string | null;
  last_message: string | null;
  last_checked_at: Date | null;
  last_duration_ms: number | null;
  last_verification: string | null;
}

export interface QvdRegistryProbeHistoryProviderRow {
  id: string;
  registry_id: string;
  status: string;
  message: string | null;
  duration_ms: number;
  checked_at: Date;
  verification: string | null;
}

export function toQvdRegistryEntry(
  r: QvdRegistryProviderRow,
): QvdRegistryEntry {
  return {
    id: r.id,
    filenamePattern: r.filename_pattern,
    upstreamKind: r.upstream_kind as QvdUpstreamKind,
    upstreamConfig: (r.upstream_config ? JSON.parse(r.upstream_config) : {}) as QvdUpstreamConfig,
    // Task #417 — composite-identity pins; NULL = matches by name only.
    sourceDirPath: r.source_dir_path ?? null,
    contentSha256: r.content_sha256 ?? null,
    notes: r.notes ?? null,
    createdBy: r.created_by ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    // Task #37: persisted drift-probe result. Columns are nullable
    // until the entry has been probed once; older callers that don't
    // SELECT them get nulls back, matching first-run behavior.
    lastStatus: r.last_status ?? null,
    lastMessage: r.last_message ?? null,
    lastCheckedAt: r.last_checked_at ?? null,
    lastDurationMs: r.last_duration_ms ?? null,
    lastVerification: r.last_verification ?? null,
  };
}

/**
 * Per-entry drift-probe result. The shape mirrors what `probeRegistry`
 * returns plus the `checkedAt` the route/scheduler stamps so a single
 * batch shares one timestamp.
 */
export interface RegistryProbeRecord {
  id: string;
  status: string;
  message: string;
  durationMs: number;
  checkedAt: Date;
  /**
   * Task #413: how much this probe proved (ProbeVerification). Optional so
   * legacy callers compile; persisted as NULL when absent, which every
   * consumer classifies as unverified.
   */
  verification?: string | null;
}

export function createQvdRegistryMethods(db: AppDatabase) {
  return {
    async listQvdRegistry(): Promise<QvdRegistryEntry[]> {
      const rows = await db
        .selectFrom("qvd_source_registry")
        .selectAll()
        .orderBy("filename_pattern")
        .execute();
      return (rows as unknown as QvdRegistryProviderRow[]).map(toQvdRegistryEntry);
    },

    async getQvdRegistryEntry(id: string): Promise<QvdRegistryEntry | undefined> {
      const row = await db
        .selectFrom("qvd_source_registry")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row
        ? toQvdRegistryEntry(row as unknown as QvdRegistryProviderRow)
        : undefined;
    },

    async createQvdRegistryEntry(
      input: InsertQvdRegistryEntry,
    ): Promise<QvdRegistryEntry> {
      const row = await db
        .insertInto("qvd_source_registry")
        .values({
          filename_pattern: input.filenamePattern,
          upstream_kind: input.upstreamKind,
          upstream_config: JSON.stringify(input.upstreamConfig ?? {}),
          // Pins are stored CANONICAL (see canonicalDirPin) so the raw-column
          // composite unique index and the matcher agree on identity — a
          // differently-spelled duplicate must hit the index, not slip past it.
          source_dir_path: canonicalDirPin(input.sourceDirPath),
          content_sha256: canonicalShaPin(input.contentSha256),
          notes: input.notes ?? null,
          created_by: input.createdBy ?? null,
        } as any)
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toQvdRegistryEntry(row as unknown as QvdRegistryProviderRow);
    },

    async updateQvdRegistryEntry(
      id: string,
      updates: Partial<InsertQvdRegistryEntry>,
    ): Promise<QvdRegistryEntry | undefined> {
      const patch: any = { updated_at: new Date() };
      if (updates.filenamePattern !== undefined)
        patch.filename_pattern = updates.filenamePattern;
      if (updates.upstreamKind !== undefined)
        patch.upstream_kind = updates.upstreamKind;
      if (updates.upstreamConfig !== undefined)
        patch.upstream_config = JSON.stringify(updates.upstreamConfig);
      // Task #417 — explicit null CLEARS a pin (undefined leaves it alone).
      // Stored canonical so the raw-column unique index enforces identity.
      if (updates.sourceDirPath !== undefined)
        patch.source_dir_path = canonicalDirPin(updates.sourceDirPath);
      if (updates.contentSha256 !== undefined)
        patch.content_sha256 = canonicalShaPin(updates.contentSha256);
      if (updates.notes !== undefined) patch.notes = updates.notes;
      const row = await db
        .updateTable("qvd_source_registry")
        .set(patch)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row
        ? toQvdRegistryEntry(row as unknown as QvdRegistryProviderRow)
        : undefined;
    },

    /**
     * Task #37: persist drift-probe results. Called from both the
     * manual `/validate` endpoint and the nightly scheduler. Per-row
     * UPDATE so a row that vanished between the probe and the write
     * (admin deleted it concurrently) is silently skipped instead of
     * failing the whole batch — the next probe will simply omit it.
     * Each UPDATE deliberately writes the same `updated_at` it had
     * (no SET) so the existing `updated_at` semantics ("admin edited
     * the mapping") aren't conflated with "we re-probed it".
     */
    async recordRegistryProbeResults(
      results: RegistryProbeRecord[],
    ): Promise<void> {
      if (results.length === 0) return;
      for (const r of results) {
        await db
          .updateTable("qvd_source_registry")
          .set({
            last_status: r.status,
            last_message: r.message,
            last_checked_at: r.checkedAt,
            last_duration_ms: r.durationMs,
            // Task #413: NULL only for legacy writers; the drift
            // detector always stamps an explicit level ("none" when the
            // probe claimed nothing).
            last_verification: r.verification ?? null,
          })
          .where("id", "=", r.id)
          .execute();
      }
    },

    /**
     * Task #44: append-only per-row probe history. This is ancillary,
     * best-effort evidence and is not part of the status/audit transaction.
     *
     * Decision: one row per probe (NOT per status-change). A
     * status-change-only stream collapses three flaps into one row and
     * hides exactly the signal admins came here for. The table is
     * trimmed to `retainPerEntry` rows per registry_id (default 30) so
     * a registry of 500 mappings probed nightly settles at ~15k rows
     * total — well inside any SQL Server's no-care zone.
     *
     * Trim runs per touched registry_id only, not table-wide, so a row
     * that hasn't been probed in this batch keeps its existing history
     * intact. Done in the same loop as the insert because the row
     * count grew by exactly one per registry_id, so any over-N
     * condition is settled in one DELETE per touched id.
     *
     * Best-effort per-row try/catch is intentionally NOT wrapped here:
     * the drift detector catches a thrown insert and the next run can add
     * fresh history without affecting the authoritative latest status.
     */
    async appendRegistryProbeHistory(
      rows: Array<{
        registryId: string;
        status: string;
        message: string;
        durationMs: number;
        checkedAt: Date;
        /** Task #413: verification level; NULL only for legacy writers. */
        verification?: string | null;
      }>,
      retainPerEntry: number = DEFAULT_PROBE_HISTORY_RETAIN,
    ): Promise<void> {
      if (rows.length === 0) return;
      const retain = Math.max(1, Math.floor(retainPerEntry));
      const touched = new Set<string>();
      for (const r of rows) {
        await db
          .insertInto("qvd_registry_probe_history")
          .values({
            registry_id: r.registryId,
            status: r.status,
            message: r.message ?? null,
            duration_ms: r.durationMs,
            checked_at: r.checkedAt,
            verification: r.verification ?? null,
          } as any)
          .execute();
        touched.add(r.registryId);
      }
      // Trim each touched registry_id to the most recent `retain` rows.
      // Subquery picks the IDs to KEEP (top-N by checked_at DESC,
      // tie-broken by id DESC for determinism) and we delete everything
      // else. Row limiting goes through takeTop() (server/db/sqlCompat.ts):
      // TOP(n) on SQL Server — Kysely's MSSQL dialect does not translate
      // LIMIT — and LIMIT n on SQLite, which has no TOP.
      for (const registryId of Array.from(touched)) {
        const keep = db
          .selectFrom("qvd_registry_probe_history")
          .select("id")
          .where("registry_id", "=", registryId)
          .orderBy("checked_at", "desc")
          .orderBy("id", "desc")
          .$call((q) => takeTop(q, retain));
        await db
          .deleteFrom("qvd_registry_probe_history")
          .where("registry_id", "=", registryId)
          .where("id", "not in", keep)
          .execute();
      }
    },

    async listRegistryProbeHistory(
      registryId: string,
      limit: number = DEFAULT_PROBE_HISTORY_RETAIN,
    ): Promise<QvdRegistryProbeHistoryEntry[]> {
      const cap = Math.max(1, Math.min(500, Math.floor(limit)));
      const rows = await db
        .selectFrom("qvd_registry_probe_history")
        .selectAll()
        .where("registry_id", "=", registryId)
        .orderBy("checked_at", "desc")
        .orderBy("id", "desc")
        .$call((q) => takeTop(q, cap))
        .execute();
      return (rows as unknown as QvdRegistryProbeHistoryProviderRow[]).map((r) => ({
        id: r.id,
        registryId: r.registry_id,
        status: r.status,
        message: r.message ?? null,
        durationMs: r.duration_ms ?? 0,
        checkedAt: r.checked_at,
        verification: r.verification ?? null,
      }));
    },

    /**
     * Task #48: fleet-wide drift health trend. Aggregates
     * `qvd_registry_probe_history` rows over the last `days` days into
     * fixed-width time buckets (default 1 day) and returns per-bucket
     * status counts. Used by the admin dashboard chart to answer "is
     * overall registry health getting worse this month?".
     *
     * Decision: bucket in JS rather than SQL. At the design ceiling of
     * 500 mappings × nightly probes × 30 days = ~15k rows, fetching the
     * raw `(status, checked_at)` projection and grouping in Node is
     * cheap (sub-millisecond), keeps the query SQL Server-portable
     * (no DATEFROMPARTS / DATEADD bucketing tricks), and stays trivially
     * unit-testable against the existing Kysely chain mock.
     *
     * Args clamped: `days` to [1, 365], `bucketHours` to [1, 168] —
     * defends against accidental `?days=99999` blowing the row-set up.
     * Buckets with no probes are NOT inserted; the UI fills gaps.
     */
    async getRegistryHealthTrend(opts?: {
      days?: number;
      bucketHours?: number;
    }): Promise<
      Array<{
        bucketStart: Date;
        ok: number;
        // Task #413: ok split by verification (signedIn + reachableOnly === ok).
        signedIn: number;
        reachableOnly: number;
        unreachable: number;
        table_missing: number;
        error: number;
        not_supported: number;
        total: number;
      }>
    > {
      const days = Math.max(1, Math.min(365, Math.floor(opts?.days ?? 30)));
      const bucketHours = Math.max(
        1,
        Math.min(168, Math.floor(opts?.bucketHours ?? 24)),
      );
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const rows = await db
        .selectFrom("qvd_registry_probe_history")
        .select(["status", "verification", "checked_at"])
        .where("checked_at", ">=", since as never)
        .orderBy("checked_at", "asc")
        .execute();
      const bucketMs = bucketHours * 60 * 60 * 1000;
      type Counts = {
        ok: number;
        // Task #413: `ok` split by verification level. Invariant:
        // signedIn + reachableOnly === ok. Legacy rows (NULL
        // verification) count as reachableOnly — they can only
        // under-claim.
        signedIn: number;
        reachableOnly: number;
        unreachable: number;
        table_missing: number;
        error: number;
        not_supported: number;
        total: number;
      };
      const buckets = new Map<number, Counts>();
      for (const r of rows as unknown as Array<{
        status: string;
        verification: string | null;
        checked_at: Date;
      }>) {
        const t = new Date(r.checked_at).getTime();
        if (!Number.isFinite(t)) continue;
        const bucketStart = Math.floor(t / bucketMs) * bucketMs;
        let b = buckets.get(bucketStart);
        if (!b) {
          b = {
            ok: 0,
            signedIn: 0,
            reachableOnly: 0,
            unreachable: 0,
            table_missing: 0,
            error: 0,
            not_supported: 0,
            total: 0,
          };
          buckets.set(bucketStart, b);
        }
        switch (String(r.status)) {
          case "ok":
            b.ok++;
            if (String(r.verification ?? "") === "signed_in") b.signedIn++;
            else b.reachableOnly++;
            break;
          case "unreachable":
            b.unreachable++;
            break;
          case "table_missing":
            b.table_missing++;
            break;
          case "error":
            b.error++;
            break;
          case "not_supported":
            b.not_supported++;
            break;
          // Unknown status: still bumps `total` so the chart shows
          // "probes ran" but no typed bucket — see test coverage.
        }
        b.total++;
      }
      return Array.from(buckets.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([k, v]) => ({ bucketStart: new Date(k), ...v }));
    },

    async deleteQvdRegistryEntry(id: string): Promise<boolean> {
      const results = await db
        .deleteFrom("qvd_source_registry")
        .where("id", "=", id)
        .execute();
      // Kysely returns an array of DeleteResult for both SQLite and MSSQL.
      // Inspect every result rather than only index zero so provider/plugin
      // variations cannot fabricate or hide success.
      return results.some(
        (result: any) => Number(result?.numDeletedRows ?? 0) > 0,
      );
    },

    /**
     * Bulk create + update inside one transaction. Used by the CSV
     * importer and the Qlik-catalog importer — both build a plan via
     * `buildImportPlan` then call this with the create + update arrays.
     * All-or-nothing: a single insert/update failure rolls back every
     * row written in the same call so a half-applied import can never
     * leave the registry in an inconsistent state.
     */
    async bulkUpsertQvdRegistry(args: {
      create: Array<BulkCreateItem>;
      update: Array<BulkUpdateItem>;
      createdBy?: string | null;
    }): Promise<{ created: number; updated: number }> {
      if (args.create.length === 0 && args.update.length === 0) {
        return { created: 0, updated: 0 };
      }
      return await withOwnTransaction(db, async (trx) => {
        let created = 0;
        let updated = 0;
        for (const input of args.create) {
          try {
            await trx
              .insertInto("qvd_source_registry")
              .values({
                filename_pattern: input.filenamePattern,
                upstream_kind: input.upstreamKind,
                upstream_config: JSON.stringify(input.upstreamConfig ?? {}),
                source_dir_path: canonicalDirPin(input.sourceDirPath),
                content_sha256: canonicalShaPin(input.contentSha256),
                notes: input.notes ?? null,
                created_by: input.createdBy ?? args.createdBy ?? null,
              } as any)
              .execute();
          } catch (err) {
            // Wrap so the route handler can return `{rowNumber, reason}`
            // instead of leaking the raw tedious error. Re-throwing inside
            // the transaction callback rolls the whole batch back —
            // bulkUpsert remains all-or-nothing.
            throw toBulkImportRowError(err, {
              rowNumber: input.rowNumber ?? null,
              phase: "create",
              pattern: input.filenamePattern ?? null,
            });
          }
          created++;
        }
        for (const u of args.update) {
          const patch: any = { updated_at: new Date() };
          if (u.payload.filenamePattern !== undefined)
            patch.filename_pattern = u.payload.filenamePattern;
          if (u.payload.upstreamKind !== undefined)
            patch.upstream_kind = u.payload.upstreamKind;
          if (u.payload.upstreamConfig !== undefined)
            patch.upstream_config = JSON.stringify(u.payload.upstreamConfig);
          if (u.payload.sourceDirPath !== undefined)
            patch.source_dir_path = canonicalDirPin(u.payload.sourceDirPath);
          if (u.payload.contentSha256 !== undefined)
            patch.content_sha256 = canonicalShaPin(u.payload.contentSha256);
          if (u.payload.notes !== undefined) patch.notes = u.payload.notes;
          let result;
          try {
            result = await trx
              .updateTable("qvd_source_registry")
              .set(patch)
              .where("id", "=", u.id)
              .executeTakeFirst();
          } catch (err) {
            throw toBulkImportRowError(err, {
              rowNumber: u.rowNumber ?? null,
              phase: "update",
              pattern: u.payload.filenamePattern ?? null,
            });
          }
          if (Number(result.numUpdatedRows ?? 0) > 0) updated++;
        }
        return { created, updated };
      });
    },
  };
}

export type QvdRegistryMethods = ReturnType<typeof createQvdRegistryMethods>;
