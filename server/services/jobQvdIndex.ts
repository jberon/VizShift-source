/**
 * Task #390 — pure computation of `job_qvd_index` rows from a conversion
 * report.
 *
 * This is the single source of truth for WHAT gets indexed. It mirrors —
 * extractor for extractor — what the legacy full-history scans in
 * `server/storage/jobsRequeue.ts` used to parse per call:
 *
 *   relation='store' : `extractStoreStatements(loadScript)` basenames — the
 *                      QVDs this job's script writes (producer facts, Task
 *                      #388 guidance).
 *   relation='ref'   : `extractQvdBasenames(loadScript)` — every QVD the
 *                      script touches (LOAD or STORE), the registry-impact
 *                      match universe (Task #64). For standalone `.qvd`
 *                      uploads with no load script, the uploaded file's own
 *                      basename (Task #388 parity fallback).
 *
 * Used by BOTH the write-time stamping (`server/storage/jobQvdIndexSync.ts`,
 * inside every conversion_report write transaction) and the one-time
 * backfill, so live rows and backfilled rows can never disagree. Any change
 * to the extraction rules here MUST bump `JOB_QVD_INDEX_BACKFILL_MARKER_KEY`
 * in jobQvdIndexSync.ts so existing installs re-index on next boot —
 * enforced by server/storage/jobQvdIndexParserLockstep.test.ts, which
 * hashes this file, both extractors, and `basenameOf` (Task #397).
 */

import type { ConversionReport } from "@shared/schema";
import {
  extractQvdBasenames,
  extractQvdReferences,
  MAX_CAPTURED_DIR_LENGTH,
  MAX_DIRS_PER_BASENAME,
} from "./qvdReferenceExtractor";
import { extractStoreStatements } from "./qvdSuggestionMiner";
import { basenameOf } from "./qvdRegistry";

export type JobQvdIndexRelation = "store" | "ref";

/**
 * Basenames longer than this are not indexed — `basename`/`basename_lower`
 * are NVARCHAR(450) key columns on SQL Server (900-byte index-key budget).
 * The legacy in-memory scan had no length limit; a >450-char "basename" is
 * not a real QVD filename (it's mis-parsed script noise), so dropping it is
 * an accepted, documented divergence rather than a write-path failure.
 */
export const MAX_INDEXED_BASENAME_LENGTH = 450;

export interface JobQvdIndexRowInput {
  relation: JobQvdIndexRelation;
  /** Original-case basename as first seen. */
  basename: string;
  /** Lowercased lookup key. */
  basenameLower: string;
  /** Extraction order within (job, relation). */
  ord: number;
  /** mFidelity.counts.placeholder of the owning report (same on every row). */
  placeholderCount: number;
  /**
   * Task #400 — per-BASENAME fidelity attribution, unlike `placeholderCount`
   * which is the whole report's total. Counts mFidelity table rows whose
   * `qvdBasename` (stamped via the same `basenameOf` that shapes index
   * basenames) matches this row's `basenameLower`. Lets the supply-chain
   * rollup say "mapping file X unlocks N placeholder tables" without
   * double-counting a job's other placeholder files.
   */
  qvdTableCount: number;
  /** Subset of qvdTableCount with fidelity === 'real'. */
  qvdRealCount: number;
  /** Subset of qvdTableCount with fidelity === 'placeholder'. */
  qvdPlaceholderCount: number;
  /**
   * Task #412 — distinct directory parts this basename was referenced from
   * (script paths for ref/store rows; always [] for the scriptless-upload
   * fallback row, which has no path evidence). Persisted as a JSON array so
   * the name-collision detector can tell "same name, different folders"
   * apart without changing row cardinality — every rollup keyed on
   * basename_lower is untouched.
   */
  dirPaths: string[];
  /**
   * Task #412 — sha256 of the uploaded file's bytes, ONLY on the
   * scriptless standalone-.qvd fallback row (there the source hash IS the
   * QVD's content). Script-referenced rows carry null: a QVW/QVF job's
   * source hash fingerprints the app file, not any QVD it touches.
   */
  contentSha256: string | null;
  /**
   * Task #412 — QVD header table name, same standalone-fallback-row-only
   * rule as contentSha256. Two same-named uploads whose hashes differ but
   * whose table names AGREE are treated as refreshes of one feed, not a
   * collision.
   */
  qvdTableName: string | null;
}

/**
 * Tolerant report parse: accepts the already-parsed object (worker completion
 * path hands us `updates.conversionReport` before stringification) or the
 * stored JSON string (backfill path). Unparseable/absent → null, which the
 * legacy scans treated as "job has no facts" — so callers write zero rows.
 */
export function parseReportForIndex(conversionReport: unknown): ConversionReport | null {
  if (conversionReport == null) return null;
  if (typeof conversionReport === "string") {
    try {
      return JSON.parse(conversionReport) as ConversionReport;
    } catch {
      return null;
    }
  }
  if (typeof conversionReport === "object") return conversionReport as ConversionReport;
  return null;
}

/**
 * Compute the full replacement row set for one job. Deterministic and pure —
 * same report in, same rows out, whether stamped live or backfilled.
 */
export function computeJobQvdIndexRows(opts: {
  conversionReport: unknown;
  sourceFileName: string | null | undefined;
  /**
   * Task #449 — reviewer-added references from a CONFIRMED (sha-fresh) QVD
   * inventory review. The caller (jobQvdIndexSync) passes these only while
   * the stored confirmation still matches the current script text, so a
   * re-converted job automatically falls back to scan-only rows.
   */
  manualRefs?: readonly { basename: string; dirPaths: string[] }[];
}): JobQvdIndexRowInput[] {
  const report = parseReportForIndex(opts.conversionReport);
  if (!report) return [];

  // Legacy gate parity: `report.mFidelity?.counts?.placeholder ?? 0`, coerced
  // defensively so a malformed report can't fail the INT column insert.
  const rawPlaceholder = Number(report.mFidelity?.counts?.placeholder ?? 0);
  const placeholderCount = Number.isFinite(rawPlaceholder)
    ? Math.max(0, Math.trunc(rawPlaceholder))
    : 0;

  // Task #400 — per-basename fidelity tallies from mFidelity.tables. Rows
  // carrying a qvdBasename attribute directly (the emitter stamps it through
  // the SAME basenameOf as the ref extraction, so the lowercase keys line up
  // with basenameLower). Malformed shapes tally nothing rather than failing
  // the write.
  const fidelityByBasename = new Map<
    string,
    { tables: number; real: number; placeholder: number }
  >();
  const fidelityTables = Array.isArray(report.mFidelity?.tables)
    ? report.mFidelity.tables
    : [];
  // qvd-kind rows WITHOUT a qvdBasename: reports stamped before the basename
  // existed on fidelity rows (pre-#388). Collected separately for the
  // single-file fallback below.
  const unattributed = { tables: 0, real: 0, placeholder: 0 };
  for (const t of fidelityTables) {
    const rawName = typeof t?.qvdBasename === "string" ? t.qvdBasename.trim() : "";
    if (!rawName) {
      const kind = typeof t?.sourceKind === "string" ? t.sourceKind : "";
      if (kind === "qvd" || kind === "qvd_file") {
        unattributed.tables += 1;
        if (t.fidelity === "real") unattributed.real += 1;
        else if (t.fidelity === "placeholder") unattributed.placeholder += 1;
      }
      continue;
    }
    const key = rawName.toLowerCase();
    let tally = fidelityByBasename.get(key);
    if (!tally) {
      tally = { tables: 0, real: 0, placeholder: 0 };
      fidelityByBasename.set(key, tally);
    }
    tally.tables += 1;
    if (t.fidelity === "real") tally.real += 1;
    else if (t.fidelity === "placeholder") tally.placeholder += 1;
  }

  // Determine the ref universe FIRST so legacy unattributed counts can be
  // folded in before rows are emitted.
  const normalize = (rawBasename: string): { basename: string; lower: string } | null => {
    const basename = (rawBasename ?? "").trim();
    if (!basename || basename.length > MAX_INDEXED_BASENAME_LENGTH) return null;
    return { basename, lower: basename.toLowerCase() };
  };

  type IndexedName = { basename: string; lower: string; dirPaths: string[] };
  const refList: IndexedName[] = [];
  const refSeen = new Set<string>();
  const storeList: IndexedName[] = [];
  const storeSeen = new Map<string, IndexedName>();
  const addRef = (raw: string, dirPaths: string[] = []) => {
    const n = normalize(raw);
    if (!n || refSeen.has(n.lower)) return;
    refSeen.add(n.lower);
    refList.push({ ...n, dirPaths });
  };

  // Task #412 — content facts for the scriptless standalone-upload fallback
  // row only (see JobQvdIndexRowInput docs for why script rows stay null).
  let standaloneContentSha256: string | null = null;
  let standaloneQvdTableName: string | null = null;

  const loadScript = report.qvdMetadata?.loadScript;
  const hasLoadScript = Boolean(loadScript && loadScript.trim());
  if (hasLoadScript) {
    // extractQvdReferences de-dups basenames exactly like the old
    // extractQvdBasenames walk and additionally carries each basename's
    // distinct directory parts (Task #412 collision evidence).
    for (const ref of extractQvdReferences(loadScript)) addRef(ref.basename, ref.dirPaths);
    // Legacy producer-scan parity: an extractor throw meant "this job has no
    // store facts", never a failed call.
    try {
      for (const store of extractStoreStatements(loadScript!)) {
        const n = normalize(store.qvdBasename);
        if (!n) continue;
        let entry = storeSeen.get(n.lower);
        if (!entry) {
          entry = { ...n, dirPaths: [] };
          storeSeen.set(n.lower, entry);
          storeList.push(entry);
        }
        const dir = store.qvdDirPath;
        if (
          dir &&
          dir.length <= MAX_CAPTURED_DIR_LENGTH &&
          entry.dirPaths.length < MAX_DIRS_PER_BASENAME
        ) {
          const dirKey = dir.replace(/\\/g, "/").toLowerCase();
          const seen = entry.dirPaths.some(
            (d) => d.replace(/\\/g, "/").toLowerCase() === dirKey,
          );
          if (!seen) entry.dirPaths.push(dir);
        }
      }
    } catch {
      /* no store rows */
    }
  } else {
    // Task #388 parity — standalone .qvd uploads carry no load script, but
    // the uploaded file ITSELF is the QVD a registry entry may cover. Never
    // a 'store' row: a bare upload is not evidence of a producer app.
    const fileName = opts.sourceFileName;
    if (fileName && /\.qvd$/i.test(fileName)) {
      addRef(basenameOf(fileName));
      if (refList.length === 1) {
        // Task #412 — the upload's content facts describe the QVD itself.
        // sha256 is worker-stamped (strict 64-hex or nothing — a malformed
        // value must not become a phantom "distinct content"); the header
        // table name skips the parser's "Unknown" fallback for the same
        // reason.
        const sha = report.qvdMetadata?.sourceSha256;
        if (typeof sha === "string" && /^[0-9a-f]{64}$/i.test(sha.trim())) {
          standaloneContentSha256 = sha.trim().toLowerCase();
        }
        const rawTable =
          typeof report.qvdMetadata?.tableName === "string"
            ? report.qvdMetadata.tableName.trim()
            : "";
        if (
          rawTable &&
          rawTable.toLowerCase() !== "unknown" &&
          rawTable.length <= MAX_INDEXED_BASENAME_LENGTH
        ) {
          standaloneQvdTableName = rawTable;
        }
      }
    }
  }

  // Single-file fallback: when the job's facts reference exactly ONE QVD file,
  // unattributed qvd-kind fidelity rows can only belong to that file — fold
  // them in so pre-#388 reports still produce honest per-file counts. With
  // two or more referenced files the attribution would be a guess, so the
  // counts stay unclaimed (0) rather than fabricated.
  //
  // Load-side evidence guard: extractQvdBasenames captures EVERY .qvd path in
  // the script, including STORE INTO targets. A qvd-kind fidelity row comes
  // from a LOAD, so folding it into a file the script only WRITES would
  // overclaim ("mapping X unlocks this table" when it wouldn't). Re-extract
  // with STORE statements stripped and fold only when the sole file is
  // load-referenced (self-feed STORE+LOAD of the same file still qualifies).
  // The strip errs toward skipping the fold, never toward attributing.
  if (unattributed.tables > 0 && refList.length === 1) {
    let loadSideEvidence = true;
    if (loadScript && loadScript.trim()) {
      const storeStripped = loadScript.replace(/\bSTORE\b[^;]*(;|$)/gi, " ");
      loadSideEvidence = extractQvdBasenames(storeStripped).some(
        (b) => b.trim().toLowerCase() === refList[0].lower,
      );
    }
    if (loadSideEvidence) {
      const key = refList[0].lower;
      let tally = fidelityByBasename.get(key);
      if (!tally) {
        tally = { tables: 0, real: 0, placeholder: 0 };
        fidelityByBasename.set(key, tally);
      }
      tally.tables += unattributed.tables;
      tally.real += unattributed.real;
      tally.placeholder += unattributed.placeholder;
    }
  }

  // Task #449 — reviewer-added references from a confirmed QVD inventory.
  // Merged AFTER the scan and AFTER the single-file fidelity fold:
  //   • addRef de-dups on the lowercased name, so a manual duplicate of a
  //     scanned reference can never displace or double the scan row;
  //   • the fold above reasons over SCAN evidence only — a manual addition
  //     must not flip its "exactly one referenced file" gate;
  //   • per-basename fidelity tallies still attach naturally in emit() (the
  //     mFidelity emitter stamps qvdBasename even when the path itself was
  //     built from a variable, so a manual row can legitimately own counts).
  // Script-carrying jobs only: the scriptless standalone-upload fallback row
  // IS the upload (content facts ride it, see emit()), and confirmations are
  // only ever stored for scripts with indirection caveats — manual refs
  // without a script are dropped rather than mis-shaped into upload rows.
  if (hasLoadScript && opts.manualRefs) {
    for (const manual of opts.manualRefs) {
      const dirs: string[] = [];
      for (const d of manual.dirPaths) {
        if (!d || d.length > MAX_CAPTURED_DIR_LENGTH) continue;
        if (dirs.length >= MAX_DIRS_PER_BASENAME) break;
        const key = d.replace(/\\/g, "/").toLowerCase();
        if (!dirs.some((x) => x.replace(/\\/g, "/").toLowerCase() === key)) {
          dirs.push(d);
        }
      }
      addRef(manual.basename, dirs);
    }
  }

  const rows: JobQvdIndexRowInput[] = [];
  const emit = (relation: JobQvdIndexRelation, n: IndexedName, ord: number) => {
    const tally = fidelityByBasename.get(n.lower);
    // Content facts only ever ride the scriptless-upload fallback row —
    // when there is no script, the only possible ref row IS the upload.
    const isStandaloneUploadRow = relation === "ref" && !hasLoadScript;
    rows.push({
      relation,
      basename: n.basename,
      basenameLower: n.lower,
      ord,
      placeholderCount,
      qvdTableCount: tally?.tables ?? 0,
      qvdRealCount: tally?.real ?? 0,
      qvdPlaceholderCount: tally?.placeholder ?? 0,
      dirPaths: n.dirPaths,
      contentSha256: isStandaloneUploadRow ? standaloneContentSha256 : null,
      qvdTableName: isStandaloneUploadRow ? standaloneQvdTableName : null,
    });
  };
  // Ref rows first, then store rows — preserves the original emission order
  // (extractQvdBasenames de-dups internally; first casing wins per relation).
  refList.forEach((n, i) => emit("ref", n, i));
  storeList.forEach((n, i) => emit("store", n, i));

  return rows;
}
