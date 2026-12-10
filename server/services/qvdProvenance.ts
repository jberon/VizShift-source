/**
 * Task #388 — producer-aware placeholder guidance for QVD references.
 *
 * A placeholder QVD row ("qvd_requires_upstream_conversion") is honest but
 * generic. Very often the estate already knows something better:
 *
 *   1. A PENDING registry suggestion covers the basename — the fix is one
 *      admin click away (QVD Registry → Suggestions).
 *   2. Some other converted job's load script STOREs this QVD — the
 *      producing app is known; registering ITS upstream unlocks this table.
 *      When we find such a producer we re-run the same suggestion miner an
 *      in-app STORE triggers at its own conversion time (idempotent — the
 *      storage layer dedups by signature), so a standalone upload feeds the
 *      estate graph exactly like an embedded reference does.
 *   3. The bare QVD's own header names its producing app (CreatorDoc) — the
 *      app hasn't been converted here, but we can still tell the operator
 *      WHO produces the file instead of shrugging.
 *
 * This module stamps structured facts onto `mFidelity.tables[].guidance`;
 * all human-readable copy lives client-side (MFidelityPanel) so standalone
 * and in-app rows render identical vocabulary. Best-effort by contract:
 * callers wrap it in try/catch and a failure must never block a conversion.
 */
import type { MFidelitySummary, QvdPlaceholderGuidance } from "../conversion";
import { pickBestQvdCandidate } from "@shared/qvdPatternMatch";
import { mineQvdSuggestions } from "./qvdSuggestionMiner";
import type {
  InsertQvdRegistrySuggestion,
  SuggestionStatus,
} from "@shared/schema";

/** One "job X STOREs basename B" fact from the completed-jobs scan. */
export interface QvdProducerHit {
  basename: string;
  jobId: string;
  jobName: string;
  loadScript: string | null;
}

/**
 * Structural slice of the storage layer this module needs — keeps the
 * service unit-testable with a plain object fake.
 */
export interface QvdGuidanceStorage {
  listQvdRegistrySuggestions(
    status?: SuggestionStatus,
  ): Promise<
    Array<{
      filenamePattern: string;
      confidence?: string | null;
      /** Task #417 — dir pin, when the miner saw the script's directory. */
      sourceDirPath?: string | null;
    }>
  >;
  findJobsStoringQvds(
    basenames: string[],
    opts?: { excludeJobId?: string | null },
  ): Promise<QvdProducerHit[]>;
  bulkInsertQvdRegistrySuggestions(
    candidates: InsertQvdRegistrySuggestion[],
  ): Promise<unknown[]>;
}

/**
 * Enrich placeholder QVD rows in `summary.tables` with producer-aware
 * guidance. Mutates the summary in place (it is stamped onto the
 * conversion report immediately afterwards) and returns how many rows
 * received guidance.
 */
export async function enrichQvdPlaceholderGuidance(
  summary: Pick<MFidelitySummary, "tables">,
  opts: {
    storage: QvdGuidanceStorage;
    /** Excluded from the producer scan — a job is never its own producer. */
    currentJobId?: string | null;
    /** CreatorDoc stamp from a bare QVD's header (standalone uploads only). */
    creatorApp?: string | null;
  },
): Promise<number> {
  const targets = summary.tables.filter(
    (t) =>
      t.fidelity === "placeholder" &&
      t.sourceKind === "qvd" &&
      t.qvdBasename &&
      // Task #417 — never overwrite guidance stamped upstream (the
      // fidelity analyzer stamps `registry_ambiguous` at emit time; that
      // disclosure outranks any advisory hint this pass could add).
      !t.guidance,
  );
  if (targets.length === 0) return 0;

  // Group placeholder rows by basename so each lookup runs once even when
  // several tables load the same QVD.
  const groups = new Map<string, typeof targets>();
  for (const t of targets) {
    const key = t.qvdBasename!.toLowerCase();
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }

  const assign = (key: string, guidance: QvdPlaceholderGuidance): number => {
    const rows = groups.get(key) ?? [];
    for (const row of rows) row.guidance = guidance;
    groups.delete(key);
    return rows.length;
  };

  let enriched = 0;

  // ── 1. Pending registry suggestions ─────────────────────────────────────
  let pending: Array<{ filenamePattern: string; confidence?: string | null }> = [];
  try {
    pending = await opts.storage.listQvdRegistrySuggestions("pending");
  } catch {
    pending = [];
  }
  for (const [key, rows] of Array.from(groups.entries())) {
    const basename = rows[0].qvdBasename!;
    // Task #417 — deterministic best candidate (specificity-aware, pin-
    // aware) instead of storage-order first match. Advisory surface only.
    const sug = pickBestQvdCandidate(pending, { basename });
    if (sug) {
      enriched += assign(key, {
        kind: "suggestion_pending",
        ...(sug.confidence ? { suggestionConfidence: sug.confidence } : {}),
      });
    }
  }

  // ── 2. Producer jobs (some converted app STOREs this QVD) ──────────────
  if (groups.size > 0) {
    let producers: QvdProducerHit[] = [];
    try {
      producers = await opts.storage.findJobsStoringQvds(
        Array.from(groups.values(), (rows) => rows[0].qvdBasename!),
        { excludeJobId: opts.currentJobId ?? null },
      );
    } catch {
      producers = [];
    }
    for (const producer of producers) {
      const key = producer.basename.toLowerCase();
      if (!groups.has(key)) continue;

      // Re-mine the producer's script — the exact mining its own conversion
      // ran (or predated). Signature dedup in storage makes this idempotent,
      // and an insert count of 0 means the suggestion already exists in some
      // non-pending state (e.g. dismissed) — in that case we must NOT claim
      // a pending suggestion is waiting.
      let mined: InsertQvdRegistrySuggestion | undefined;
      if (producer.loadScript) {
        try {
          const candidates = mineQvdSuggestions(producer.loadScript, {
            sourceJobId: producer.jobId,
          }).filter(
            (c) => c.filenamePattern.toLowerCase() === key,
          );
          if (candidates.length > 0) {
            const inserted =
              await opts.storage.bulkInsertQvdRegistrySuggestions(candidates);
            if (inserted.length > 0) mined = candidates[0];
          }
        } catch {
          mined = undefined;
        }
      }

      enriched += assign(
        key,
        mined
          ? {
              kind: "suggestion_pending",
              producerJobId: producer.jobId,
              producerJobName: producer.jobName,
              ...(mined.confidence
                ? { suggestionConfidence: mined.confidence }
                : {}),
            }
          : {
              kind: "produced_by_job",
              producerJobId: producer.jobId,
              producerJobName: producer.jobName,
            },
      );
    }
  }

  // ── 3. Creator stamp from the QVD header (standalone uploads) ──────────
  const creator = (opts.creatorApp ?? "").trim();
  if (groups.size > 0 && creator && creator.toLowerCase() !== "unknown") {
    for (const key of Array.from(groups.keys())) {
      enriched += assign(key, { kind: "produced_by_app", producerApp: creator });
    }
  }

  return enriched;
}
