/**
 * Task #400 — QVD supply-chain map: estate-wide per-file rollup with an
 * impact-ranked mapping queue.
 *
 * Composes four honest sources — never re-parses stored reports:
 *  - storage.getQvdRefRollup()            derived job_qvd_index rollup (per-file counts)
 *  - storage.listQvdRegistry()            admin mappings, matched with the SAME
 *                                         specificity lookup the emitter uses
 *  - buildMaterializedQvdLookup()         opt-in snapshot bindings (null when off)
 *  - storage.listQvdRegistrySuggestions   pending auto-mined suggestions
 *
 * Current-outcome precedence per file: mapped (registry) > snapshot >
 * placeholder. This mirrors emitter resolution order: a registry entry wins
 * over a materialized snapshot at conversion time, so the map colors files by
 * what a conversion RUN TODAY would produce — not by what old reports say.
 *
 * Impact ranking: "mapping file X unlocks N placeholder tables across M
 * conversions" where N sums per-basename qvd_placeholder_count (attributed
 * fidelity, migration 0050) and M counts requeue-ELIGIBLE jobs (job-level
 * placeholder gate + non-active status — findJobsAffectedByRegistryEntry
 * parity, so the number shown matches what the requeue dialog would offer).
 */

import { storage } from "../storage";
import { basenameOf, matchPattern } from "./qvdRegistry";
import {
  matchQvdComposite,
  pickBestQvdCandidate,
  type QvdIdentityEvidence,
  type QvdMatchTier,
} from "@shared/qvdPatternMatch";
import { buildMaterializedQvdLookup } from "./qvdMaterializedRegistry";
import {
  buildQvdCollisionGroups,
  type QvdCollisionGroup,
} from "./qvdCollisionDetector";
import type {
  QvdRefRollupRow,
  QvdSupplyChainConsumerRow,
  QvdSupplyChainProducerRow,
} from "../storage/qvdSupplyChain";

/** Requeue-scan "never touch" set — kept in lockstep with jobsRequeue.ts. */
const ACTIVE_STATUSES = new Set([
  "pending",
  "claimed",
  "parsing",
  "converting",
  "generating",
]);

const QUEUE_LIMIT = 10;
const QUEUE_PRODUCERS_CAP = 3;
const PRODUCERS_CAP = 10;
const CONSUMERS_CAP = 25;

export type QvdFileOutcome = "mapped" | "snapshot" | "placeholder";

/**
 * Task #417 — how the registry resolved for a file, composite-identity
 * aware. `matched` + `matchedByNameOnly` = the binding rests on nothing
 * but the filename (legacy label "matched by name only"); `ambiguous` =
 * two or more mappings tie and a conversion run today would emit the
 * honest placeholder instead of guessing.
 */
export interface SupplyChainRegistryMatch {
  status: "matched" | "ambiguous" | "none";
  matchedBy?: QvdMatchTier;
  matchedByNameOnly?: boolean;
  candidates?: Array<{
    id: string;
    filenamePattern: string;
    sourceDirPath: string | null;
  }>;
}

export interface SupplyChainProducer {
  jobId: string;
  jobName: string;
  status: string;
  completedAt: string | null;
  isSampleData: boolean;
}

export interface SupplyChainConsumer {
  jobId: string;
  jobName: string;
  status: string;
  origin: "standalone_upload" | "in_app_load";
  completedAt: string | null;
  isSampleData: boolean;
  qvdTables: number;
  realTables: number;
  placeholderTables: number;
  /** True when a registry mapping for this file would offer to requeue this job. */
  requeueEligible: boolean;
}

export interface SupplyChainSuggestionRef {
  id: string;
  filenamePattern: string;
  upstreamKind: string;
  confidence: string | null;
}

/**
 * Task #412 — name-collision warning embedded per file. The rollup numbers
 * on the same card still MERGE the colliding origins (changing the join key
 * is Task #417); this object is the honest disclosure that they do.
 */
export type SupplyChainFileCollision = Pick<
  QvdCollisionGroup,
  | "reasons"
  | "dirs"
  | "dirsOmitted"
  | "uploads"
  | "uploadsOmitted"
  | "signature"
  | "dismissed"
  | "previouslyDismissed"
  | "dismissalNote"
>;

export interface SupplyChainFile {
  basename: string;
  basenameLower: string;
  outcome: QvdFileOutcome;
  registryEntry: { id: string; filenamePattern: string; upstreamKind: string } | null;
  /** Task #417 — composite-identity resolution detail behind `outcome`. */
  registryMatch: SupplyChainRegistryMatch;
  snapshot: { materializedAt: string; sourceJobId: string | null } | null;
  pendingSuggestion: SupplyChainSuggestionRef | null;
  tables: { total: number; real: number; placeholder: number; manualReview: number };
  consumerJobs: number;
  producerJobs: number;
  placeholderJobs: number;
  requeueEligibleJobs: number;
  producers: SupplyChainProducer[];
  producersOmitted: number;
  consumers: SupplyChainConsumer[];
  consumersOmitted: number;
  /** Task #412 — non-null when this basename shows collision evidence. */
  collision: SupplyChainFileCollision | null;
}

export interface SupplyChainQueueItem {
  basename: string;
  basenameLower: string;
  outcome: Exclude<QvdFileOutcome, "mapped">;
  placeholderTables: number;
  placeholderJobs: number;
  requeueEligibleJobs: number;
  consumerJobs: number;
  pendingSuggestion: SupplyChainSuggestionRef | null;
  producers: Array<{ jobId: string; jobName: string }>;
  producersOmitted: number;
}

export interface SupplyChainCoverage {
  qvdTables: number;
  realTables: number;
  placeholderTables: number;
  manualReviewTables: number;
  /** % of recorded QVD tables bound to a real source; null when none recorded. */
  coveragePct: number | null;
  distinctFiles: number;
  mappedFiles: number;
  snapshotFiles: number;
  placeholderFiles: number;
  filesWithPlaceholders: number;
  /** Task #412 — files with an ACTIVE (undismissed) name-collision warning. */
  collisionFiles: number;
  /**
   * Task #417 — files where the registry lookup is AMBIGUOUS (≥2 mappings
   * tie). These convert as placeholders until an admin pins one mapping.
   */
  ambiguousFiles: number;
}

export interface QvdSupplyChainResponse {
  coverage: SupplyChainCoverage;
  queue: SupplyChainQueueItem[];
  files: SupplyChainFile[];
  total: number;
  limit: number;
  offset: number;
  filters: { file: string | null; pattern: string | null };
}

function toIso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString();
  return String(d);
}

function manualReviewOf(r: QvdRefRollupRow): number {
  return Math.max(0, r.qvdTables - r.realTables - r.placeholderTables);
}

export async function buildQvdSupplyChain(opts: {
  limit: number;
  offset: number;
  file?: string | null;
  pattern?: string | null;
}): Promise<QvdSupplyChainResponse> {
  // Task #417 — collision signals double as the estate's identity evidence
  // (dirs each script referenced a basename from + upload content hashes).
  // Fetch once, share with the collision detector below.
  const [rollup, registryEntries, pendingSuggestions, materializedLookup, collisionSignals] =
    await Promise.all([
      storage.getQvdRefRollup(),
      storage.listQvdRegistry(),
      storage.listQvdRegistrySuggestions("pending"),
      buildMaterializedQvdLookup(),
      storage.listQvdCollisionSignals(),
    ]);
  // Task #412 — same derived-index read path as the rollup; a failure
  // here is a DB failure the rollup would hit too, so no silent catch.
  const collisionGroups = await buildQvdCollisionGroups({
    signals: collisionSignals,
    registry: registryEntries,
  });
  const collisionBy = new Map(collisionGroups.map((g) => [g.basenameLower, g]));

  // Per-basename identity evidence for the composite matcher.
  const evidenceBy = new Map<string, { dirs: string[]; hashes: string[] }>();
  for (const row of collisionSignals) {
    let ev = evidenceBy.get(row.basenameLower);
    if (!ev) {
      ev = { dirs: [], hashes: [] };
      evidenceBy.set(row.basenameLower, ev);
    }
    for (const d of row.dirPaths) {
      if (typeof d === "string" && d.trim() && !ev.dirs.includes(d)) ev.dirs.push(d);
    }
    if (row.contentSha256) {
      const h = row.contentSha256.toLowerCase();
      if (!ev.hashes.includes(h)) ev.hashes.push(h);
    }
  }

  // Per-file classification over the FULL estate (coverage + queue ignore
  // pagination and filters). Task #417: the composite matcher replaces the
  // old first-basename-match lookup — pins narrow, ambiguity surfaces.
  const classified = rollup.map((r) => {
    const ev = evidenceBy.get(r.basenameLower);
    const evidence: QvdIdentityEvidence = {
      basename: r.basename,
      ...(ev && ev.dirs.length > 0 ? { dirPaths: ev.dirs } : {}),
      ...(ev && ev.hashes.length > 0 ? { contentSha256s: ev.hashes } : {}),
    };
    const match = matchQvdComposite(registryEntries, evidence);
    const entry = match.status === "matched" ? match.entry! : null;
    const ambiguous = match.status === "ambiguous";
    // Ambiguity blocks the snapshot fallback too (emitter parity): the
    // snapshot was produced under the same identity confusion.
    const snapshotHit =
      entry || ambiguous ? null : (materializedLookup?.(r.basename) ?? null);
    const outcome: QvdFileOutcome = entry ? "mapped" : snapshotHit ? "snapshot" : "placeholder";
    const registryMatch: SupplyChainRegistryMatch =
      match.status === "matched"
        ? {
            status: "matched",
            matchedBy: match.matchedBy,
            matchedByNameOnly: match.matchedBy === "basename",
          }
        : match.status === "ambiguous"
          ? {
              status: "ambiguous",
              matchedBy: match.matchedBy,
              candidates: match.candidates.map((c) => ({
                id: c.id,
                filenamePattern: c.filenamePattern,
                sourceDirPath: c.sourceDirPath ?? null,
              })),
            }
          : { status: "none" };
    // Suggestion-pending parity with report guidance: deterministic best
    // pending suggestion for this file's evidence (advisory surface).
    const suggestion = pickBestQvdCandidate(pendingSuggestions, evidence);
    return { rollup: r, entry, registryMatch, snapshotHit, outcome, suggestion };
  });

  const coverage: SupplyChainCoverage = {
    qvdTables: 0,
    realTables: 0,
    placeholderTables: 0,
    manualReviewTables: 0,
    coveragePct: null,
    distinctFiles: classified.length,
    mappedFiles: 0,
    snapshotFiles: 0,
    placeholderFiles: 0,
    filesWithPlaceholders: 0,
    collisionFiles: collisionGroups.filter((g) => !g.dismissed).length,
    ambiguousFiles: classified.filter((c) => c.registryMatch.status === "ambiguous").length,
  };
  for (const c of classified) {
    coverage.qvdTables += c.rollup.qvdTables;
    coverage.realTables += c.rollup.realTables;
    coverage.placeholderTables += c.rollup.placeholderTables;
    coverage.manualReviewTables += manualReviewOf(c.rollup);
    if (c.outcome === "mapped") coverage.mappedFiles += 1;
    else if (c.outcome === "snapshot") coverage.snapshotFiles += 1;
    else coverage.placeholderFiles += 1;
    if (c.rollup.placeholderTables > 0) coverage.filesWithPlaceholders += 1;
  }
  coverage.coveragePct =
    coverage.qvdTables > 0
      ? Math.round((coverage.realTables / coverage.qvdTables) * 1000) / 10
      : null;

  // Impact queue: unmapped files that still have placeholder tables, ranked
  // by what a mapping would unlock.
  const queueCandidates = classified
    .filter((c) => c.outcome !== "mapped" && c.rollup.placeholderTables > 0)
    .sort(
      (a, b) =>
        b.rollup.placeholderTables - a.rollup.placeholderTables ||
        b.rollup.requeueEligibleJobs - a.rollup.requeueEligibleJobs ||
        a.rollup.basenameLower.localeCompare(b.rollup.basenameLower),
    )
    .slice(0, QUEUE_LIMIT);

  // Filters apply to the files LIST only.
  const fileFilter = opts.file?.trim() ? basenameOf(opts.file.trim()).toLowerCase() : null;
  const patternFilter = opts.pattern?.trim() ? opts.pattern.trim() : null;
  let filtered = classified;
  if (fileFilter) filtered = filtered.filter((c) => c.rollup.basenameLower === fileFilter);
  if (patternFilter)
    filtered = filtered.filter((c) => matchPattern(patternFilter, c.rollup.basename));

  const sorted = filtered.sort(
    (a, b) =>
      b.rollup.placeholderTables - a.rollup.placeholderTables ||
      b.rollup.consumerJobs - a.rollup.consumerJobs ||
      a.rollup.basenameLower.localeCompare(b.rollup.basenameLower),
  );
  const total = sorted.length;
  const page = sorted.slice(opts.offset, opts.offset + opts.limit);

  // One bounded details fetch: page files ∪ queue files.
  const detailKeys = Array.from(
    new Set([
      ...page.map((c) => c.rollup.basenameLower),
      ...queueCandidates.map((c) => c.rollup.basenameLower),
    ]),
  );
  const details = await storage.getQvdSupplyChainDetails(detailKeys);

  const producersBy = new Map<string, QvdSupplyChainProducerRow[]>();
  for (const p of details.producers) {
    const list = producersBy.get(p.basenameLower) ?? [];
    list.push(p);
    producersBy.set(p.basenameLower, list);
  }
  const consumersBy = new Map<string, QvdSupplyChainConsumerRow[]>();
  for (const c of details.consumers) {
    const list = consumersBy.get(c.basenameLower) ?? [];
    list.push(c);
    consumersBy.set(c.basenameLower, list);
  }
  // Producers: newest completion first (findJobsStoringQvds parity — the
  // newest completed producer is the one lineage would credit).
  producersBy.forEach((list) => {
    list.sort((a, b) => {
      const at = a.completedAt ? new Date(a.completedAt).getTime() : -Infinity;
      const bt = b.completedAt ? new Date(b.completedAt).getTime() : -Infinity;
      return bt - at || a.jobName.localeCompare(b.jobName);
    });
  });
  // Consumers: most-impacted first.
  consumersBy.forEach((list) => {
    list.sort((a, b) => {
      const pt = b.placeholderTables - a.placeholderTables;
      if (pt !== 0) return pt;
      const at = a.completedAt ? new Date(a.completedAt).getTime() : -Infinity;
      const bt = b.completedAt ? new Date(b.completedAt).getTime() : -Infinity;
      return bt - at || a.jobName.localeCompare(b.jobName);
    });
  });

  const toSuggestionRef = (
    s: (typeof pendingSuggestions)[number] | null,
  ): SupplyChainSuggestionRef | null =>
    s
      ? {
          id: s.id,
          filenamePattern: s.filenamePattern,
          upstreamKind: s.upstreamKind,
          confidence: (s as { confidence?: string | null }).confidence ?? null,
        }
      : null;

  const files: SupplyChainFile[] = page.map((c) => {
    const producers = producersBy.get(c.rollup.basenameLower) ?? [];
    const consumers = consumersBy.get(c.rollup.basenameLower) ?? [];
    const collisionGroup = collisionBy.get(c.rollup.basenameLower) ?? null;
    return {
      basename: c.rollup.basename,
      basenameLower: c.rollup.basenameLower,
      outcome: c.outcome,
      registryEntry: c.entry
        ? { id: c.entry.id, filenamePattern: c.entry.filenamePattern, upstreamKind: c.entry.upstreamKind }
        : null,
      registryMatch: c.registryMatch,
      snapshot: c.snapshotHit
        ? { materializedAt: c.snapshotHit.materializedAt, sourceJobId: c.snapshotHit.sourceJobId }
        : null,
      pendingSuggestion: toSuggestionRef(c.suggestion),
      tables: {
        total: c.rollup.qvdTables,
        real: c.rollup.realTables,
        placeholder: c.rollup.placeholderTables,
        manualReview: manualReviewOf(c.rollup),
      },
      consumerJobs: c.rollup.consumerJobs,
      producerJobs: c.rollup.producerJobs,
      placeholderJobs: c.rollup.placeholderJobs,
      requeueEligibleJobs: c.rollup.requeueEligibleJobs,
      producers: producers.slice(0, PRODUCERS_CAP).map((p) => ({
        jobId: p.jobId,
        jobName: p.jobName,
        status: p.status,
        completedAt: toIso(p.completedAt),
        isSampleData: p.isSampleData,
      })),
      producersOmitted: Math.max(0, producers.length - PRODUCERS_CAP),
      consumers: consumers.slice(0, CONSUMERS_CAP).map((r) => ({
        jobId: r.jobId,
        jobName: r.jobName,
        status: r.status,
        origin: r.sourceFileType === "qvd" ? "standalone_upload" : "in_app_load",
        completedAt: toIso(r.completedAt),
        isSampleData: r.isSampleData,
        qvdTables: r.qvdTables,
        realTables: r.realTables,
        placeholderTables: r.placeholderTables,
        requeueEligible: r.jobPlaceholderCount > 0 && !ACTIVE_STATUSES.has(r.status),
      })),
      consumersOmitted: Math.max(0, consumers.length - CONSUMERS_CAP),
      collision: collisionGroup
        ? {
            reasons: collisionGroup.reasons,
            dirs: collisionGroup.dirs,
            dirsOmitted: collisionGroup.dirsOmitted,
            uploads: collisionGroup.uploads,
            uploadsOmitted: collisionGroup.uploadsOmitted,
            signature: collisionGroup.signature,
            dismissed: collisionGroup.dismissed,
            previouslyDismissed: collisionGroup.previouslyDismissed,
            dismissalNote: collisionGroup.dismissalNote,
          }
        : null,
    };
  });

  const queue: SupplyChainQueueItem[] = queueCandidates.map((c) => {
    const producers = producersBy.get(c.rollup.basenameLower) ?? [];
    return {
      basename: c.rollup.basename,
      basenameLower: c.rollup.basenameLower,
      outcome: c.outcome as Exclude<QvdFileOutcome, "mapped">,
      placeholderTables: c.rollup.placeholderTables,
      placeholderJobs: c.rollup.placeholderJobs,
      requeueEligibleJobs: c.rollup.requeueEligibleJobs,
      consumerJobs: c.rollup.consumerJobs,
      pendingSuggestion: toSuggestionRef(c.suggestion),
      producers: producers
        .slice(0, QUEUE_PRODUCERS_CAP)
        .map((p) => ({ jobId: p.jobId, jobName: p.jobName })),
      producersOmitted: Math.max(0, producers.length - QUEUE_PRODUCERS_CAP),
    };
  });

  return {
    coverage,
    queue,
    files,
    total,
    limit: opts.limit,
    offset: opts.offset,
    filters: { file: fileFilter, pattern: patternFilter },
  };
}
