/**
 * Task #412 — QVD name-collision detection.
 *
 * Every rollup in the estate keys QVD files by lowercase basename, which
 * silently MERGES two different files that happen to share a name
 * (finance/Sales.qvd vs marketing/Sales.qvd). This detector never changes
 * those join keys (that's Task #417); it surfaces a warning wherever one
 * basename demonstrably refers to more than one thing.
 *
 * Evidence (captured by server/services/jobQvdIndex.ts):
 *  - dirPaths        — directories each script referenced the basename from
 *  - contentSha256   — upload content hash (standalone-.qvd fallback rows)
 *  - qvdTableName    — QVD header table name (same rows)
 *
 * Rules — tuned so the expensive mistake is a FALSE alarm, not a missed one:
 *  1. Directories conflict only when two normalized paths "definitely
 *     differ": neither's segment list is a suffix of the other's. This
 *     suppresses relative-vs-absolute spellings of the SAME folder
 *     (`Data\Sales.qvd` vs `C:\Qlik\Data\Sales.qvd` — suffix ⇒ compatible)
 *     while `finance/data` vs `marketing/data` still flags.
 *  2. Content hashes conflict when ≥2 distinct hashes exist — UNLESS every
 *     hash-bearing upload carries a table name and they all agree, which
 *     reads as a data refresh of one feed, not two different files.
 *  3. Table names conflict when ≥2 distinct names exist (strong signal even
 *     without hashes: the same file re-uploaded keeps its header name).
 *  4. Missing evidence (NULL dir/hash/name) never counts as distinct —
 *     absence of proof is not proof of difference.
 *
 * A dismissal stores the sha256 `signature` of the evidence set the admin
 * saw (sorted dirs + hashes + table names). New evidence ⇒ new signature ⇒
 * the warning resurfaces with `previouslyDismissed` set.
 */

import { createHash } from "node:crypto";
import { storage } from "../storage";
import { matchPattern } from "./qvdRegistry";
import {
  normalizeQvdDir,
  patternSpecificity,
  qvdDirSegments,
  qvdDirsCompatible,
} from "@shared/qvdPatternMatch";
import type {
  QvdCollisionDismissalRow,
  QvdCollisionSignalRow,
} from "../storage/qvdCollisions";

export type QvdCollisionReason = "directories" | "content" | "table_names";

export interface QvdCollisionDirOrigin {
  /** Display path (first-seen casing/separators). */
  dirPath: string;
  /** Distinct jobs that referenced the basename from this directory. */
  jobCount: number;
  /**
   * Task #417 — registry entry whose pattern matches this basename AND
   * whose dir pin covers this origin. Null = no pinned mapping claims it
   * (the "Map this origin" call-to-action). Display-only advisory; binding
   * decisions run the composite matcher at conversion time.
   */
  pinnedEntryId: string | null;
}

export interface QvdCollisionUploadOrigin {
  jobId: string;
  jobName: string | null;
  isSampleData: boolean;
  /** First 12 hex chars — enough to tell apart, short enough to render. */
  sha256Prefix: string | null;
  /**
   * Task #417 — the FULL content hash, so the resolution UI can prefill a
   * fingerprint pin without a second fetch. Null when the row carried only
   * a table name.
   */
  sha256: string | null;
  tableName: string | null;
  /** Task #417 — registry entry whose fingerprint pin matches this upload. */
  pinnedEntryId: string | null;
}

export interface QvdCollisionGroup {
  basename: string;
  basenameLower: string;
  /** Why this flagged — at least one entry, fixed order. */
  reasons: QvdCollisionReason[];
  dirs: QvdCollisionDirOrigin[];
  /** Distinct directories beyond the display cap. */
  dirsOmitted: number;
  uploads: QvdCollisionUploadOrigin[];
  uploadsOmitted: number;
  /** Fingerprint of the full evidence set (dismissal concurrency token). */
  signature: string;
  /** True when a dismissal matches the CURRENT evidence signature. */
  dismissed: boolean;
  /** True when a dismissal exists but the evidence has since changed. */
  previouslyDismissed: boolean;
  dismissedBy: string | null;
  dismissedAt: string | null;
  dismissalNote: string | null;
}

const DIR_DISPLAY_CAP = 6;
const UPLOAD_DISPLAY_CAP = 6;

// Dir normalization/compatibility now live in shared/qvdPatternMatch.ts
// (Task #417 moved them so the composite registry matcher and this detector
// can never drift apart on what "same folder" means). `qvdDirsCompatible`
// is the inverse of the old local `definitelyDifferentDirs`.

/**
 * Task #417 — the slice of a registry entry the detector needs to annotate
 * origins with "already pinned" badges. Optional third input to
 * `computeQvdCollisions` so the pure function stays DB-free in tests.
 */
export interface CollisionRegistryPin {
  id: string;
  filenamePattern: string;
  sourceDirPath?: string | null;
  contentSha256?: string | null;
}

/**
 * Deterministic advisory pick: entries whose pattern matches the basename
 * and whose pin covers the origin, best specificity first. Display-only —
 * binding decisions go through `matchQvdComposite`.
 */
function pickPinnedEntry(
  candidates: CollisionRegistryPin[],
): CollisionRegistryPin | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort(
    (a, b) =>
      patternSpecificity(b.filenamePattern) - patternSpecificity(a.filenamePattern) ||
      a.filenamePattern.localeCompare(b.filenamePattern) ||
      (a.sourceDirPath ?? "").localeCompare(b.sourceDirPath ?? ""),
  )[0];
}

function evidenceSignature(opts: {
  normalizedDirs: string[];
  hashes: string[];
  tableNames: string[];
}): string {
  const payload = JSON.stringify({
    d: [...opts.normalizedDirs].sort(),
    h: [...opts.hashes].sort(),
    t: [...opts.tableNames].sort(),
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Pure grouping + rules. Exported separately from the IO wrapper so unit
 * tests feed synthetic rows without a database.
 */
export function computeQvdCollisions(
  signals: QvdCollisionSignalRow[],
  dismissals: QvdCollisionDismissalRow[],
  registry: CollisionRegistryPin[] = [],
): QvdCollisionGroup[] {
  const dismissalBy = new Map<string, QvdCollisionDismissalRow>();
  for (const d of dismissals) dismissalBy.set(d.basenameLower, d);

  type Bucket = {
    basename: string;
    /** normalized dir -> { display, jobIds } */
    dirs: Map<string, { display: string; jobIds: Set<string> }>;
    /** jobId -> upload facts (a job has at most one fallback row). */
    uploads: Map<string, QvdCollisionUploadOrigin>;
  };
  const buckets = new Map<string, Bucket>();

  for (const row of signals) {
    let bucket = buckets.get(row.basenameLower);
    if (!bucket) {
      bucket = { basename: row.basename, dirs: new Map(), uploads: new Map() };
      buckets.set(row.basenameLower, bucket);
    }
    for (const rawDir of row.dirPaths) {
      if (typeof rawDir !== "string" || rawDir.trim().length === 0) continue;
      const norm = normalizeQvdDir(rawDir.trim());
      if (!norm) continue;
      let entry = bucket.dirs.get(norm);
      if (!entry) {
        entry = { display: rawDir.trim(), jobIds: new Set() };
        bucket.dirs.set(norm, entry);
      }
      entry.jobIds.add(row.jobId);
    }
    if (row.contentSha256 !== null || row.qvdTableName !== null) {
      const existing = bucket.uploads.get(row.jobId);
      if (!existing) {
        bucket.uploads.set(row.jobId, {
          jobId: row.jobId,
          jobName: row.jobName,
          isSampleData: row.isSampleData,
          sha256Prefix: row.contentSha256 ? row.contentSha256.slice(0, 12) : null,
          sha256: row.contentSha256 ? row.contentSha256.toLowerCase() : null,
          tableName: row.qvdTableName,
          pinnedEntryId: null,
        });
      }
    }
  }

  const groups: QvdCollisionGroup[] = [];
  for (const [lower, bucket] of Array.from(buckets.entries())) {
    const normalizedDirs = Array.from(bucket.dirs.keys());
    // Rule 1 — directories: only comparable (identity-bearing) dirs count.
    const comparable = normalizedDirs
      .map((n) => ({ norm: n, segs: qvdDirSegments(n) }))
      .filter((d) => d.segs.length > 0);
    let dirConflict = false;
    outer: for (let i = 0; i < comparable.length; i++) {
      for (let j = i + 1; j < comparable.length; j++) {
        if (!qvdDirsCompatible(comparable[i].norm, comparable[j].norm)) {
          dirConflict = true;
          break outer;
        }
      }
    }

    // Rules 2+3 — upload content facts.
    const uploadRows = Array.from(bucket.uploads.values());
    const hashes = new Set<string>();
    const tableNamesAll = new Set<string>();
    const tableNamesOnHashRows = new Set<string>();
    let hashRowsMissingTableName = 0;
    for (const u of uploadRows) {
      if (u.tableName) tableNamesAll.add(u.tableName.toLowerCase());
    }
    // Count full hashes from the raw signals (prefixes are display-only).
    const fullHashesByJob = new Map<string, string>();
    for (const row of signals) {
      if (row.basenameLower !== lower || row.contentSha256 === null) continue;
      fullHashesByJob.set(row.jobId, row.contentSha256.toLowerCase());
      if (row.qvdTableName) tableNamesOnHashRows.add(row.qvdTableName.toLowerCase());
      else hashRowsMissingTableName += 1;
    }
    fullHashesByJob.forEach((h) => hashes.add(h));

    // Rule 2 exoneration: every hash-bearing upload named its table and they
    // all agree ⇒ same feed refreshed, not two files.
    const exonerated =
      hashes.size >= 2 && hashRowsMissingTableName === 0 && tableNamesOnHashRows.size === 1;
    const contentConflict = hashes.size >= 2 && !exonerated;
    const tableNameConflict = tableNamesAll.size >= 2;

    const reasons: QvdCollisionReason[] = [];
    if (dirConflict) reasons.push("directories");
    if (contentConflict) reasons.push("content");
    if (tableNameConflict) reasons.push("table_names");
    if (reasons.length === 0) continue;

    const signature = evidenceSignature({
      normalizedDirs,
      hashes: Array.from(hashes),
      tableNames: Array.from(tableNamesAll),
    });

    const dismissal = dismissalBy.get(lower) ?? null;
    const dismissed = dismissal !== null && dismissal.signature === signature;
    const previouslyDismissed = dismissal !== null && dismissal.signature !== signature;

    // Task #417 — annotate each origin with the registry entry that pins
    // it (if any), so the resolution UI can show "pinned ✓" vs "Map this
    // origin". Pattern must match the basename; the dir pin must be
    // compatible with the origin dir / the fingerprint pin must equal the
    // upload hash. Advisory only — never affects reasons or signature.
    const patternMatched = registry.filter((e) => {
      try {
        return matchPattern(e.filenamePattern, bucket.basename);
      } catch {
        return false;
      }
    });
    const dirOrigins = Array.from(bucket.dirs.values())
      .map((d) => ({
        dirPath: d.display,
        jobCount: d.jobIds.size,
        pinnedEntryId:
          pickPinnedEntry(
            patternMatched.filter(
              (e) =>
                e.sourceDirPath &&
                qvdDirSegments(e.sourceDirPath).length > 0 &&
                qvdDirsCompatible(e.sourceDirPath, d.display),
            ),
          )?.id ?? null,
      }))
      .sort((a, b) => b.jobCount - a.jobCount || a.dirPath.localeCompare(b.dirPath));
    const uploadOrigins = uploadRows
      .map((u) => ({
        ...u,
        pinnedEntryId: u.sha256
          ? (pickPinnedEntry(
              patternMatched.filter(
                (e) => e.contentSha256 && e.contentSha256.toLowerCase() === u.sha256,
              ),
            )?.id ?? null)
          : null,
      }))
      .sort((a, b) => (a.jobName ?? "").localeCompare(b.jobName ?? ""));

    groups.push({
      basename: bucket.basename,
      basenameLower: lower,
      reasons,
      dirs: dirOrigins.slice(0, DIR_DISPLAY_CAP),
      dirsOmitted: Math.max(0, dirOrigins.length - DIR_DISPLAY_CAP),
      uploads: uploadOrigins.slice(0, UPLOAD_DISPLAY_CAP),
      uploadsOmitted: Math.max(0, uploadOrigins.length - UPLOAD_DISPLAY_CAP),
      signature,
      dismissed,
      previouslyDismissed,
      dismissedBy: dismissed || previouslyDismissed ? dismissal!.dismissedBy : null,
      dismissedAt: dismissed || previouslyDismissed ? dismissal!.dismissedAt : null,
      dismissalNote: dismissed || previouslyDismissed ? dismissal!.note : null,
    });
  }

  // Active warnings first, then alphabetical — deterministic across providers.
  groups.sort((a, b) =>
    Number(a.dismissed) - Number(b.dismissed) || a.basenameLower.localeCompare(b.basenameLower),
  );
  return groups;
}

export interface QvdCollisionGroupWithMatches extends QvdCollisionGroup {
  /** Registry entries whose pattern matches this basename (warning badges). */
  matchingRegistryEntryIds: string[];
}

/**
 * IO wrapper: fetch signals + dismissals + registry, compute, annotate.
 * Task #417 — callers that already hold any of the three inputs (the
 * supply-chain builder reads signals for its own evidence map) pass them
 * in to avoid duplicate full-table reads.
 */
export async function buildQvdCollisionGroups(preloaded?: {
  signals?: QvdCollisionSignalRow[];
  dismissals?: QvdCollisionDismissalRow[];
  registry?: Awaited<ReturnType<typeof storage.listQvdRegistry>>;
}): Promise<QvdCollisionGroupWithMatches[]> {
  const [signals, dismissals, registry] = await Promise.all([
    preloaded?.signals ?? storage.listQvdCollisionSignals(),
    preloaded?.dismissals ?? storage.listQvdCollisionDismissals(),
    preloaded?.registry ?? storage.listQvdRegistry(),
  ]);
  const groups = computeQvdCollisions(signals, dismissals, registry);
  return groups.map((g) => ({
    ...g,
    matchingRegistryEntryIds: registry
      .filter((e) => {
        try {
          return matchPattern(e.filenamePattern, g.basename);
        } catch {
          return false;
        }
      })
      .map((e) => e.id),
  }));
}
