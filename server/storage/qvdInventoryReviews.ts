/**
 * Task #449 — storage for confirmed QVD inventories (qvd_inventory_reviews).
 *
 * One row per job: a reviewer looked at a script whose QVD list static
 * analysis cannot fully enumerate (variables / loops / unfetched includes),
 * added any missed references, and confirmed the list. The confirmation is
 * sha256-bound to the exact script text; `saveQvdInventoryReview` re-checks
 * that hash INSIDE the write transaction (TOCTOU guard — a conversion
 * finishing between the reviewer's read and their confirm must not attach
 * the confirmation to a script they never saw) and re-stamps job_qvd_index
 * through the same `syncJobQvdIndexInTrx` the report write paths use, so
 * reviewer-added refs land atomically with the row that justifies them.
 *
 * SERIALIZATION CONTRACT: every transaction here that re-stamps
 * job_qvd_index first takes the conversion_jobs row X lock (no-op
 * self-assignment UPDATE — the same lock `updateConversionJob`'s report
 * write takes) BEFORE reading the report. Under MSSQL read-committed a
 * plain SELECT holds nothing, so without the lock a re-conversion could
 * commit a new script + scan-only index between our read and our re-stamp,
 * leaving manual rows stamped from a report that no longer exists. With
 * one shared lock order (job row → reviews → index) whichever writer
 * commits second re-stamps from the state the first one left. sqlite's
 * single-writer engine makes the guard a harmless no-op there.
 *
 * Who/when history lives in the audit chain (routes append
 * `qvd_registry_changed` + details.op inventory_confirmed / …_revoked);
 * revoking is a plain delete + re-sync back to scan-only rows.
 */

import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { takeTop } from "../db/sqlCompat";
import { parseReportForIndex } from "../services/jobQvdIndex";
import {
  hashLoadScript,
  parseStoredAddedRefs,
  qvdInventoryCaveats,
  type QvdManualRef,
} from "../services/qvdInventoryStatus";
import { syncJobQvdIndexInTrx } from "./jobQvdIndexSync";

export interface QvdInventoryReviewRow {
  jobId: string;
  scriptSha256: string;
  addedRefs: QvdManualRef[];
  note: string | null;
  confirmedBy: string | null;
  /** Username resolved via users join; null when the account is gone. */
  confirmedByUsername: string | null;
  /** ISO timestamp (TEXT on sqlite, DATETIME2 on MSSQL — normalized here). */
  confirmedAt: string | null;
}

/** Slim per-job facts for bulk status derivation (landing requirements). */
export interface QvdInventoryReviewFacts {
  jobId: string;
  scriptSha256: string;
}

export type SaveQvdInventoryReviewResult =
  | { ok: true; review: QvdInventoryReviewRow; indexRows: number }
  | {
      ok: false;
      reason: "job_not_found" | "no_script" | "script_changed";
      /** Present on script_changed so the client can offer a re-review. */
      currentScriptSha256?: string;
    };

function toIso(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

/** Chunk size for `IN (...)` lists — stays well under MSSQL's 2100-parameter cap. */
const IN_CHUNK = 500;

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * De-dup reviewer entries on the lowercased basename (first wins — same
 * rule as the index builder's addRef) merging directory evidence, so the
 * stored JSON is already in index shape.
 */
export function dedupeManualRefs(refs: readonly QvdManualRef[]): QvdManualRef[] {
  const byLower = new Map<string, QvdManualRef>();
  for (const ref of refs) {
    const lower = ref.basename.toLowerCase();
    const existing = byLower.get(lower);
    if (!existing) {
      byLower.set(lower, { basename: ref.basename, dirPaths: [...ref.dirPaths] });
      continue;
    }
    for (const d of ref.dirPaths) {
      const key = d.replace(/\\/g, "/").toLowerCase();
      if (
        !existing.dirPaths.some((x) => x.replace(/\\/g, "/").toLowerCase() === key)
      ) {
        existing.dirPaths.push(d);
      }
    }
  }
  return Array.from(byLower.values());
}

export function createQvdInventoryReviewMethods(db: AppDatabase) {
  return {
    async getQvdInventoryReview(jobId: string): Promise<QvdInventoryReviewRow | undefined> {
      const row = await db
        .selectFrom("qvd_inventory_reviews as r")
        .leftJoin("users as u", "u.id", "r.confirmed_by")
        .select([
          "r.job_id as job_id",
          "r.script_sha256 as script_sha256",
          "r.added_refs as added_refs",
          "r.note as note",
          "r.confirmed_by as confirmed_by",
          "u.username as confirmed_by_username",
          "r.confirmed_at as confirmed_at",
        ])
        .where("r.job_id", "=", jobId)
        .executeTakeFirst();
      if (!row) return undefined;
      const r = row as any;
      return {
        jobId: r.job_id as string,
        scriptSha256: String(r.script_sha256 ?? "").toLowerCase(),
        addedRefs: parseStoredAddedRefs(r.added_refs),
        note: (r.note as string | null) ?? null,
        confirmedBy: (r.confirmed_by as string | null) ?? null,
        confirmedByUsername: (r.confirmed_by_username as string | null) ?? null,
        confirmedAt: toIso(r.confirmed_at),
      };
    },

    async listQvdInventoryReviewFacts(
      jobIds: readonly string[],
    ): Promise<QvdInventoryReviewFacts[]> {
      if (jobIds.length === 0) return [];
      const out: QvdInventoryReviewFacts[] = [];
      for (const chunk of chunked([...jobIds], IN_CHUNK)) {
        const rows = await db
          .selectFrom("qvd_inventory_reviews")
          .select(["job_id", "script_sha256"])
          .where("job_id", "in", chunk)
          .execute();
        for (const r of rows as any[]) {
          out.push({
            jobId: r.job_id as string,
            scriptSha256: String(r.script_sha256 ?? "").toLowerCase(),
          });
        }
      }
      return out;
    },

    async saveQvdInventoryReview(input: {
      jobId: string;
      /** sha256 the reviewer confirmed against — must match the CURRENT script. */
      expectedScriptSha256: string;
      addedRefs: readonly QvdManualRef[];
      note: string | null;
      confirmedBy: string | null;
    }): Promise<SaveQvdInventoryReviewResult> {
      return await db.transaction().execute(async (trx) => {
        // Row lock FIRST (see SERIALIZATION CONTRACT in the file header):
        // matched-row count doubles as the existence check.
        const lockRes = await trx
          .updateTable("conversion_jobs")
          .set({ progress: sql`progress` } as any)
          .where("id", "=", input.jobId)
          .execute();
        const jobExists =
          Array.isArray(lockRes) &&
          lockRes.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
        if (!jobExists) return { ok: false as const, reason: "job_not_found" as const };
        const jobRow = await trx
          .selectFrom("conversion_jobs")
          .select(["conversion_report", "source_file_name"])
          .where("id", "=", input.jobId)
          .executeTakeFirst();
        if (!jobRow) return { ok: false as const, reason: "job_not_found" as const };
        const report = parseReportForIndex((jobRow as any).conversion_report);
        const script = report?.qvdMetadata?.loadScript;
        if (!script || !script.trim()) {
          return { ok: false as const, reason: "no_script" as const };
        }
        const currentSha = hashLoadScript(script);
        if (currentSha !== input.expectedScriptSha256.toLowerCase()) {
          return {
            ok: false as const,
            reason: "script_changed" as const,
            currentScriptSha256: currentSha,
          };
        }

        const refs = dedupeManualRefs(input.addedRefs);
        const values = {
          script_sha256: currentSha,
          added_refs: refs.length > 0 ? JSON.stringify(refs) : null,
          note: input.note,
          confirmed_by: input.confirmedBy,
          confirmed_at: new Date(),
        };
        // Update-then-insert (qvd_collision_dismissals pattern): dialect-free
        // upsert; the insert-race catch only counts as converged when a row
        // demonstrably exists, so real constraint failures still surface.
        const updated = await trx
          .updateTable("qvd_inventory_reviews")
          .set(values as any)
          .where("job_id", "=", input.jobId)
          .execute();
        const didUpdate =
          Array.isArray(updated) &&
          updated.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
        if (!didUpdate) {
          try {
            await trx
              .insertInto("qvd_inventory_reviews")
              .values({ job_id: input.jobId, ...values } as any)
              .execute();
          } catch (insertErr) {
            const converged = await trx
              .updateTable("qvd_inventory_reviews")
              .set(values as any)
              .where("job_id", "=", input.jobId)
              .execute();
            const ok =
              Array.isArray(converged) &&
              converged.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
            if (!ok) throw insertErr;
          }
        }

        // Same-transaction re-stamp: reviewer-added refs become index rows
        // atomically with the review row that justifies them (the sync
        // helper re-reads the review INSIDE this trx and sees our write).
        const indexRows = await syncJobQvdIndexInTrx(trx as unknown as AppDatabase, {
          jobId: input.jobId,
          conversionReport: (jobRow as any).conversion_report,
          sourceFileName: ((jobRow as any).source_file_name as string | null) ?? null,
        });

        return {
          ok: true as const,
          review: {
            jobId: input.jobId,
            scriptSha256: currentSha,
            addedRefs: refs,
            note: input.note,
            confirmedBy: input.confirmedBy,
            confirmedByUsername: null,
            confirmedAt: new Date().toISOString(),
          },
          indexRows,
        };
      });
    },

    async deleteQvdInventoryReview(jobId: string): Promise<boolean> {
      return await db.transaction().execute(async (trx) => {
        // Row lock FIRST (see SERIALIZATION CONTRACT in the file header).
        // 0 matched rows ⇒ job gone ⇒ the FK-CASCADE review is gone too.
        const lockRes = await trx
          .updateTable("conversion_jobs")
          .set({ progress: sql`progress` } as any)
          .where("id", "=", jobId)
          .execute();
        const jobExists =
          Array.isArray(lockRes) &&
          lockRes.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
        if (!jobExists) return false;
        const existing = await trx
          .selectFrom("qvd_inventory_reviews")
          .select(["job_id"])
          .where("job_id", "=", jobId)
          .executeTakeFirst();
        if (!existing) return false;
        await trx
          .deleteFrom("qvd_inventory_reviews")
          .where("job_id", "=", jobId)
          .execute();
        // Re-stamp back to scan-only rows in the SAME transaction.
        const jobRow = await trx
          .selectFrom("conversion_jobs")
          .select(["conversion_report", "source_file_name"])
          .where("id", "=", jobId)
          .executeTakeFirst();
        if (jobRow && (jobRow as any).conversion_report != null) {
          await syncJobQvdIndexInTrx(trx as unknown as AppDatabase, {
            jobId,
            conversionReport: (jobRow as any).conversion_report,
            sourceFileName: ((jobRow as any).source_file_name as string | null) ?? null,
          });
        }
        return true;
      });
    },

    /**
     * Every job (any status) whose CURRENT script carries indirection
     * caveats without a fresh confirmation — the registry-impact overlay's
     * "apps that may reference this file unseen". Walks reports in keyset
     * pages (backfill pattern); per-report JSON parse is bounded by fleet
     * size, which the affected-jobs scan already accepts.
     */
    async listJobsWithUnconfirmedQvdInventory(): Promise<
      Array<{ id: string; name: string | null }>
    > {
      const pageSize = 200;
      const out: Array<{ id: string; name: string | null }> = [];
      let lastId: string | null = null;
      for (;;) {
        let q = db
          .selectFrom("conversion_jobs as j")
          .leftJoin("qvd_inventory_reviews as r", "r.job_id", "j.id")
          .select([
            "j.id as id",
            "j.name as name",
            "j.conversion_report as conversion_report",
            "r.script_sha256 as review_sha",
          ])
          .where("j.conversion_report", "is not", null)
          .orderBy("j.id")
          .$call((qb) => takeTop(qb, pageSize));
        if (lastId !== null) q = q.where("j.id", ">", lastId);
        const page = await q.execute();
        if (page.length === 0) break;
        for (const row of page as any[]) {
          lastId = row.id as string;
          const report = parseReportForIndex(row.conversion_report);
          const script = report?.qvdMetadata?.loadScript;
          if (!script || !script.trim()) continue;
          if (qvdInventoryCaveats(script).length === 0) continue;
          const reviewSha =
            typeof row.review_sha === "string" ? row.review_sha.toLowerCase() : null;
          if (reviewSha && reviewSha === hashLoadScript(script)) continue;
          out.push({ id: row.id as string, name: (row.name as string | null) ?? null });
        }
        if (page.length < pageSize) break;
      }
      out.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
      return out;
    },
  };
}
