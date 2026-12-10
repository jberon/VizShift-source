/**
 * Storage layer for Task #58 — QVD registry auto-rebind suggestions.
 *
 * One row per (registry_id, candidate). The drift detector calls
 * `bulkInsertRebindSuggestions` after each `table_missing` probe; the
 * unique signature index dedups across runs so the same proposal isn't
 * re-inserted on every nightly tick.
 *
 * Auto-dismiss helpers:
 *   - `dismissPendingRebindSuggestionsForRegistry({op})` flips ALL
 *     pending suggestions for a registry id to `dismissed` and stamps
 *     the reviewer; called when an admin manually edits the row OR
 *     when drift clears (status returns to ok).
 */
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";
import type {
  QvdRegistryRebindSuggestion,
  InsertQvdRegistryRebindSuggestion,
  SuggestionConfidence,
  SuggestionStatus,
} from "@shared/schema";

function toSuggestion(r: any): QvdRegistryRebindSuggestion {
  return {
    id: r.id,
    registryId: r.registry_id,
    candidateSchema: r.candidate_schema ?? null,
    candidateTable: r.candidate_table,
    confidence: r.confidence as SuggestionConfidence,
    score: Number(r.score ?? 0),
    reason: r.reason ?? null,
    signature: r.signature,
    status: r.status as SuggestionStatus,
    reviewedBy: r.reviewed_by ?? null,
    reviewedAt: r.reviewed_at ?? null,
    createdAt: r.created_at,
  };
}

export function createQvdRegistryRebindSuggestionsMethods(db: AppDatabase) {
  return {
    async listRebindSuggestions(
      status: SuggestionStatus = "pending",
    ): Promise<QvdRegistryRebindSuggestion[]> {
      const rows = await db
        .selectFrom("qvd_registry_rebind_suggestions")
        .selectAll()
        .where("status", "=", status)
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toSuggestion);
    },

    async listRebindSuggestionsForRegistry(
      registryId: string,
      status: SuggestionStatus = "pending",
    ): Promise<QvdRegistryRebindSuggestion[]> {
      const rows = await db
        .selectFrom("qvd_registry_rebind_suggestions")
        .selectAll()
        .where("registry_id", "=", registryId)
        .where("status", "=", status)
        .orderBy("score", "desc")
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toSuggestion);
    },

    async getRebindSuggestion(id: string): Promise<QvdRegistryRebindSuggestion | undefined> {
      const row = await db
        .selectFrom("qvd_registry_rebind_suggestions")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toSuggestion(row) : undefined;
    },

    /**
     * Insert N candidates skipping any whose signature already exists.
     * Returns only the rows actually inserted so the drift detector
     * can audit "added M new rebind suggestions" accurately.
     */
    async bulkInsertRebindSuggestions(
      candidates: InsertQvdRegistryRebindSuggestion[],
    ): Promise<QvdRegistryRebindSuggestion[]> {
      if (candidates.length === 0) return [];
      const sigs = Array.from(new Set(candidates.map((c) => c.signature)));
      const existing = await db
        .selectFrom("qvd_registry_rebind_suggestions")
        .select("signature")
        .where("signature", "in", sigs)
        .execute();
      const known = new Set(existing.map((e: any) => e.signature));
      const fresh = candidates.filter((c) => !known.has(c.signature));
      if (fresh.length === 0) return [];
      const inserted: QvdRegistryRebindSuggestion[] = [];
      for (const c of fresh) {
        try {
          const row = await db
            .insertInto("qvd_registry_rebind_suggestions")
            .values({
              registry_id: c.registryId,
              candidate_schema: c.candidateSchema ?? null,
              candidate_table: c.candidateTable,
              confidence: c.confidence,
              score: c.score,
              reason: c.reason ?? null,
              signature: c.signature,
            } as any)
            .$call(returnAll)
            .executeTakeFirstOrThrow();
          inserted.push(toSuggestion(row));
        } catch (err) {
          // Race-safe: another caller may have inserted the same
          // signature between our pre-check and the INSERT. Swallow
          // the unique-violation; rethrow anything else.
          if (!/UNIQUE|duplicate|2627|2601/i.test(String((err as Error)?.message))) {
            throw err;
          }
        }
      }
      return inserted;
    },

    /**
     * CAS-flip a single suggestion. `WHERE status='pending'` so two
     * admins double-clicking Accept/Dismiss don't both win — the
     * second click sees `undefined` and the route 409s.
     */
    async markRebindSuggestion(
      id: string,
      status: "accepted" | "dismissed",
      reviewedBy: string | null,
    ): Promise<QvdRegistryRebindSuggestion | undefined> {
      const row = await db
        .updateTable("qvd_registry_rebind_suggestions")
        .set({
          status,
          reviewed_by: reviewedBy,
          reviewed_at: new Date(),
        } as any)
        .where("id", "=", id)
        .where("status", "=", "pending")
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toSuggestion(row) : undefined;
    },

    /**
     * Bulk-dismiss every pending suggestion for one registry id. Used
     * when (a) admin manually edits the row, OR (b) drift clears (row
     * goes back to `ok`). Returns the number of rows updated so the
     * caller can decide whether to write an audit row.
     */
    async dismissPendingRebindSuggestionsForRegistry(
      registryId: string,
      reviewedBy: string | null,
    ): Promise<number> {
      const result = await db
        .updateTable("qvd_registry_rebind_suggestions")
        .set({
          status: "dismissed",
          reviewed_by: reviewedBy,
          reviewed_at: new Date(),
        } as any)
        .where("registry_id", "=", registryId)
        .where("status", "=", "pending")
        .execute();
      return result.reduce((sum: number, r: any) => sum + Number(r.numUpdatedRows ?? 0), 0);
    },
  };
}

export type QvdRegistryRebindSuggestionsMethods = ReturnType<
  typeof createQvdRegistryRebindSuggestionsMethods
>;
