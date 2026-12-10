/**
 * Task #58 — Auto-rebind suggester.
 *
 * When the drift detector marks a registry row `table_missing` (the
 * upstream physically exists but the named table no longer does — most
 * commonly because someone renamed `Sales` → `Sales_v2` or rotated to
 * `Sales_2024`), this module:
 *
 *   1. Lists every table on the same server / schema (info-schema
 *      query via the existing probe credential infrastructure).
 *   2. Scores each candidate against the broken table name with a
 *      Levenshtein distance + rename-pattern heuristic.
 *   3. Returns the top N as `RebindCandidate[]` for the storage layer
 *      to persist as `pending` suggestions.
 *
 * The heuristic is intentionally conservative: only candidates that
 * either start with the broken name's stem or are within Levenshtein 4
 * of it are returned. Spurious "every table on the server" noise would
 * train admins to ignore the dialog within a week.
 */
import type { QvdRegistryEntry, QvdUpstreamKind, QvdUpstreamConfig } from "@shared/schema";
import { createHash } from "node:crypto";

/** Common rename-pattern suffixes we explicitly reward. */
const RENAME_PATTERNS: Array<{ re: RegExp; reason: string; bonus: number }> = [
  { re: /_v\d+$/i, reason: "rename_pattern_versioned", bonus: 40 },
  { re: /_new$/i, reason: "rename_pattern_new", bonus: 35 },
  { re: /_archive$/i, reason: "rename_pattern_archive", bonus: 25 },
  { re: /_old$/i, reason: "rename_pattern_old", bonus: 25 },
  { re: /_\d{4}$/i, reason: "rename_pattern_year_suffix", bonus: 35 },
  { re: /_\d{6}$/i, reason: "rename_pattern_yyyymm_suffix", bonus: 30 },
  { re: /_\d{8}$/i, reason: "rename_pattern_yyyymmdd_suffix", bonus: 30 },
];

/** Iterative Levenshtein with single-row buffer. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const al = a.length;
  const bl = b.length;
  let prev = new Array<number>(bl + 1);
  let curr = new Array<number>(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[bl];
}

export interface CandidateTable {
  schema: string | null;
  table: string;
}

export interface ScoredCandidate {
  schema: string | null;
  table: string;
  score: number;
  confidence: "high" | "medium" | "low";
  reason: string;
}

/**
 * Score one candidate against the broken (renamed) table name.
 * Returns null when the candidate is too dissimilar to be worth
 * proposing — keeps the dialog signal:noise high.
 */
export function scoreCandidate(brokenTable: string, candidate: CandidateTable): ScoredCandidate | null {
  const broken = brokenTable.trim();
  const cand = candidate.table.trim();
  if (!broken || !cand) return null;
  if (broken.toLowerCase() === cand.toLowerCase()) return null; // same name — caller would have detected.

  const lo = broken.toLowerCase();
  const candLo = cand.toLowerCase();

  // Rename-pattern: candidate is `${broken}<suffix>` for a known suffix.
  for (const p of RENAME_PATTERNS) {
    if (candLo.startsWith(lo) && p.re.test(candLo.slice(lo.length))) {
      const score = Math.min(100, 60 + p.bonus);
      return {
        schema: candidate.schema,
        table: cand,
        score,
        confidence: score >= 90 ? "high" : "medium",
        reason: p.reason,
      };
    }
  }

  // Levenshtein. Cap the meaningful range so a 30-char name where 28
  // chars match counts as more similar than two-char "OK".
  const dist = levenshtein(lo, candLo);
  const maxLen = Math.max(lo.length, candLo.length);
  if (maxLen === 0) return null;
  // Reject anything beyond half-the-name distance to keep noise out.
  if (dist > Math.max(4, Math.floor(maxLen / 2))) return null;
  const similarity = 1 - dist / maxLen;
  const score = Math.round(similarity * 80); // levenshtein-only never reaches 'high'.
  if (score < 30) return null;
  return {
    schema: candidate.schema,
    table: cand,
    score,
    confidence: score >= 70 ? "medium" : "low",
    reason: dist <= 2 ? "levenshtein_close" : "levenshtein_loose",
  };
}

export function scoreAndRank(
  brokenTable: string,
  candidates: CandidateTable[],
  limit = 5,
): ScoredCandidate[] {
  const scored: ScoredCandidate[] = [];
  for (const c of candidates) {
    const s = scoreCandidate(brokenTable, c);
    if (s) scored.push(s);
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit));
}

/** Stable signature so duplicate proposals collapse on the unique index. */
export function rebindSignature(registryId: string, schema: string | null, table: string): string {
  const key = `${registryId}:${(schema ?? "").toLowerCase()}:${table.toLowerCase()}`;
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Per-driver "list tables similar to X on the same schema" function.
 * Wired through the existing probe credential infrastructure; an entry
 * with no stored credential yields `[]` (no suggestions, but never
 * throws — the drift run continues).
 */
export type ListSimilarTablesFn = (input: {
  kind: QvdUpstreamKind;
  cfg: QvdUpstreamConfig;
  brokenTable: string;
}) => Promise<CandidateTable[]>;

export interface RebindCandidatesResult {
  candidates: ScoredCandidate[];
  /** When the upstream kind/config can't be probed (no creds, oracle, file source). */
  skipped: boolean;
  reason?: string;
}

/**
 * High-level: given a broken registry entry, return the top scored
 * rebind candidates. All errors are caught and surfaced as
 * `{skipped: true, reason}` so a flaky upstream cannot wedge the
 * drift loop.
 */
export async function generateRebindCandidatesForEntry(args: {
  entry: QvdRegistryEntry;
  listSimilar: ListSimilarTablesFn;
  limit?: number;
}): Promise<RebindCandidatesResult> {
  const { entry, listSimilar, limit } = args;
  const brokenTable = entry.upstreamConfig.table;
  if (!brokenTable) {
    return { candidates: [], skipped: true, reason: "no_table_name" };
  }
  let raw: CandidateTable[];
  try {
    raw = await listSimilar({
      kind: entry.upstreamKind,
      cfg: entry.upstreamConfig,
      brokenTable,
    });
  } catch (err) {
    return {
      candidates: [],
      skipped: true,
      reason: `list_failed:${(err as Error).message}`.slice(0, 200),
    };
  }
  if (raw.length === 0) {
    return { candidates: [], skipped: true, reason: "no_candidates" };
  }
  const scored = scoreAndRank(brokenTable, raw, limit ?? 5);
  return { candidates: scored, skipped: false };
}
