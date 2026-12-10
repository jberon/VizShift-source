/**
 * Storage layer for AI-suggested DAX (Task #55).
 *
 * One row per (job, expression_name) — the unique index in migration
 * 0010 enforces this. The worker calls `bulkInsertAiDaxSuggestions`
 * after every conversion that produced flagged expressions; each row
 * lands in `proposed` state. Analysts review on the conversion-report
 * "AI suggestions" tab and one-click Accept/Reject, which calls
 * `decideAiDaxSuggestion`.
 *
 * Idempotent insert: any row whose (job, expression) already exists
 * (regardless of state) is skipped. We don't overwrite an already-
 * accepted DAX with a new proposal — analyst intent wins.
 */
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";
import type {
  AiDaxSuggestion,
  InsertAiDaxSuggestion,
  AiSuggestionStatus,
  AiSuggestionConfidence,
} from "@shared/schema";
import type { Selectable } from "kysely";
import type { AiDaxSuggestionsTable } from "@shared/schema.mssql";

type SuggestionRow = Selectable<AiDaxSuggestionsTable>;

function toSuggestion(r: SuggestionRow): AiDaxSuggestion {
  let context: Record<string, unknown> | null = null;
  if (r.context_snapshot) {
    try {
      context = JSON.parse(r.context_snapshot);
    } catch {
      context = null;
    }
  }
  return {
    id: r.id,
    jobId: r.job_id,
    expressionName: r.expression_name,
    qlikExpression: r.qlik_expression,
    proposedDax: r.proposed_dax,
    confidence: r.confidence as AiSuggestionConfidence,
    reasoning: r.reasoning ?? null,
    contextSnapshot: context,
    status: r.status as AiSuggestionStatus,
    decidedBy: r.decided_by ?? null,
    decidedAt: (r.decided_at as unknown as Date | null) ?? null,
    model: r.model ?? null,
    createdAt: r.created_at as unknown as Date,
  };
}

export function createAiSuggestionsMethods(db: AppDatabase) {
  return {
    async listAiDaxSuggestionsForJob(jobId: string): Promise<AiDaxSuggestion[]> {
      const rows = await db
        .selectFrom("ai_dax_suggestions")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("created_at", "desc")
        .execute();
      return (rows as SuggestionRow[]).map(toSuggestion);
    },

    async getAiDaxSuggestion(id: string): Promise<AiDaxSuggestion | undefined> {
      const row = await db
        .selectFrom("ai_dax_suggestions")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toSuggestion(row as SuggestionRow) : undefined;
    },

    /**
     * Insert N suggestions, skipping any (job_id, expression_name) pair
     * already present. Returns only the rows actually inserted so the
     * worker can audit "N proposed". Each insert is wrapped in
     * try/catch around the unique-index error so a race between two
     * concurrent fixer invocations doesn't blow up the batch.
     */
    async bulkInsertAiDaxSuggestions(
      candidates: InsertAiDaxSuggestion[],
    ): Promise<AiDaxSuggestion[]> {
      if (candidates.length === 0) return [];

      // Pre-check existing pairs to skip the obvious duplicates without
      // hitting the unique-index error path. The race-window catch
      // below still handles any concurrent inserts.
      const jobIds = Array.from(new Set(candidates.map((c) => c.jobId)));
      const existing = await db
        .selectFrom("ai_dax_suggestions")
        .select(["job_id", "expression_name"])
        .where("job_id", "in", jobIds)
        .execute();
      const known = new Set(
        existing.map((r) => `${r.job_id}::${r.expression_name}`),
      );

      const inserted: AiDaxSuggestion[] = [];
      for (const c of candidates) {
        const key = `${c.jobId}::${c.expressionName}`;
        if (known.has(key)) continue;
        try {
          const row = await db
            .insertInto("ai_dax_suggestions")
            .values({
              job_id: c.jobId,
              expression_name: c.expressionName,
              qlik_expression: c.qlikExpression,
              proposed_dax: c.proposedDax,
              confidence: c.confidence,
              reasoning: c.reasoning ?? null,
              context_snapshot: c.contextSnapshot
                ? JSON.stringify(c.contextSnapshot)
                : null,
              model: c.model ?? null,
            })
            .$call(returnAll)
            .executeTakeFirstOrThrow();
          inserted.push(toSuggestion(row as SuggestionRow));
          known.add(key);
        } catch (err) {
          // Race: another fixer may have inserted the same (job, expr)
          // pair between our pre-check and INSERT. The unique index
          // protects us; swallow and move on.
          if (
            !/UNIQUE|duplicate|2627|2601/i.test(
              String((err as Error)?.message),
            )
          ) {
            throw err;
          }
        }
      }
      return inserted;
    },

    /**
     * Atomically transition a `proposed` suggestion to `accepted` or
     * `rejected`. Status check in the WHERE clause makes this a CAS:
     * a second click on Accept after the first one wins returns
     * undefined and the route surfaces 409.
     */
    async decideAiDaxSuggestion(args: {
      id: string;
      status: "accepted" | "rejected";
      decidedBy: string | null;
    }): Promise<AiDaxSuggestion | undefined> {
      const row = await db
        .updateTable("ai_dax_suggestions")
        .set({
          status: args.status,
          decided_by: args.decidedBy,
          decided_at: new Date(),
        })
        .where("id", "=", args.id)
        .where("status", "=", "proposed")
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toSuggestion(row as SuggestionRow) : undefined;
    },
  };
}

export type AiSuggestionsMethods = ReturnType<typeof createAiSuggestionsMethods>;
