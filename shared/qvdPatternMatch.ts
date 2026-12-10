/**
 * QVD filename-pattern matching — the single source of truth, shared by
 * server and client.
 *
 * Server: registry lookups, requeue scans, supply-chain rollups and
 * suggestion↔file joins all decide "does this pattern cover this basename?"
 * through this function (imported via server/services/qvdRegistry.ts, its
 * historical home).
 *
 * Client (Task #405): the registry page highlights the suggestion row(s)
 * covering the `?file=` basename a supply-chain deep link arrived with. That
 * highlight must agree with the server's `pendingSuggestion` join, so it
 * runs the SAME matcher instead of a re-inlined approximation.
 *
 * Matching is intentionally simple: case-insensitive equality OR a single
 * `*` glob (prefix, suffix, or middle). No regex — admins should be able to
 * look at a row and predict what it matches.
 */

/** True if the basename matches the pattern (case-insensitive, one-`*` glob). */
// (Composite identity — Task #417 — lives further down in this file:
// `matchQvdComposite` layers directory + content-fingerprint evidence on
// top of this basename glob without changing its semantics.)
export function matchPattern(pattern: string, basename: string): boolean {
  const p = pattern.toLowerCase();
  const b = basename.toLowerCase();
  if (!p.includes("*")) return p === b;
  if (p.startsWith("*") && p.endsWith("*")) {
    const mid = p.slice(1, -1);
    return mid.length === 0 ? true : b.includes(mid);
  }
  if (p.startsWith("*")) return b.endsWith(p.slice(1));
  if (p.endsWith("*")) return b.startsWith(p.slice(0, -1));
  // Single `*` somewhere in the middle — split into prefix + suffix.
  const star = p.indexOf("*");
  const prefix = p.slice(0, star);
  const suffix = p.slice(star + 1);
  return (
    b.length >= prefix.length + suffix.length &&
    b.startsWith(prefix) &&
    b.endsWith(suffix)
  );
}

/**
 * Pattern specificity — exact patterns beat globs, longer literal portions
 * beat shorter ones. Historical home was server/services/qvdRegistry.ts;
 * moved here (Task #417) so composite matching and the client agree on the
 * SAME precedence the server has always used.
 */
export function patternSpecificity(pattern: string): number {
  const stars = (pattern.match(/\*/g) || []).length;
  // No wildcard → highest specificity. Otherwise, longer literal portion wins.
  return stars === 0 ? 1_000_000 : pattern.replace(/\*/g, "").length;
}

// ─── Composite QVD identity (Task #417) ────────────────────────────────
//
// A basename is NOT an identity: finance/Sales.qvd and marketing/Sales.qvd
// are different files. Registry mappings can therefore carry optional pins —
// `sourceDirPath` (the folder the QVD lives in) and/or `contentSha256`
// (the exact file bytes) — and lookups match with precedence:
//
//   path+fingerprint  →  path  →  basename
//
// The basename glob is ALWAYS the coarse filter (a pin never widens a
// pattern). Pins narrow: when the reference carries evidence that
// CONTRADICTS a pin (a different single content hash, or directory
// evidence where no observed dir is compatible with the pinned dir), the
// entry is excluded. When the reference carries no evidence for a pin, the
// pin is unverifiable — the entry still matches, but only at the lowest
// tier ("basename": matched by name only). Two or more entries tied at the
// top tier and top specificity are an AMBIGUITY — callers must surface it,
// never silently pick one (that silent first-match is the bug class this
// replaces).

/** Lowercase, forward slashes, no trailing separators. */
export function normalizeQvdDir(dir: string): string {
  return dir.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * Canonical STORED form of a directory pin. The composite unique index
 * compares raw column bytes, so every write path must persist the same
 * canonical spelling `normalizeQvdDir` produces — otherwise `Finance\Out`
 * and `finance/out` would be distinct to the database but identical to
 * the matcher, and a concurrent create (or a direct bulk write) could
 * slip a duplicate logical identity past the route-level 409.
 * Blank / whitespace / separator-only input canonicalizes to null
 * ("no pin"), matching the schema transform.
 */
export function canonicalDirPin(dir: string | null | undefined): string | null {
  const t = dir?.trim();
  if (!t) return null;
  return normalizeQvdDir(t) || null;
}

/** Canonical STORED form of a content-fingerprint pin (lowercased hex). */
export function canonicalShaPin(sha: string | null | undefined): string | null {
  const t = sha?.trim().toLowerCase();
  return t ? t : null;
}

/**
 * Path segments that carry identity. `.`/`..` are navigation, not identity —
 * a dir that is ONLY navigation (e.g. "..") has no comparable identity and
 * is treated like missing evidence. (Same rule as the collision detector.)
 */
export function qvdDirSegments(dir: string): string[] {
  return normalizeQvdDir(dir)
    .split("/")
    .filter((s) => s.length > 0 && s !== "." && s !== "..");
}

function isSegmentSuffix(candidate: string[], full: string[]): boolean {
  if (candidate.length > full.length) return false;
  for (let i = 1; i <= candidate.length; i++) {
    if (candidate[candidate.length - i] !== full[full.length - i]) return false;
  }
  return true;
}

/**
 * Two directory spellings are COMPATIBLE when either's segment list is a
 * suffix of the other's — `Data\Sales` and `C:\Qlik\Data\Sales` are the
 * same folder seen from different roots. Mirrors the collision detector's
 * `definitelyDifferentDirs` rule (inverted). A dir with no identity-bearing
 * segments (e.g. "..") is treated as missing evidence ⇒ compatible.
 */
export function qvdDirsCompatible(a: string, b: string): boolean {
  const sa = qvdDirSegments(a);
  const sb = qvdDirSegments(b);
  if (sa.length === 0 || sb.length === 0) return true;
  return isSegmentSuffix(sa, sb) || isSegmentSuffix(sb, sa);
}

/** What a registry mapping (or suggestion) pins its identity to. */
export interface QvdCompositePin {
  filenamePattern: string;
  /** Folder the QVD lives in; null/undefined = not pinned. */
  sourceDirPath?: string | null;
  /** sha256 (64 hex) of the exact file bytes; null/undefined = not pinned. */
  contentSha256?: string | null;
}

/** Evidence observed about one QVD reference (a path in a script, an upload…). */
export interface QvdIdentityEvidence {
  basename: string;
  /** Directories the estate has seen this basename referenced from. */
  dirPaths?: readonly string[];
  /** Distinct content hashes observed (uploads). Usually 0 or 1. */
  contentSha256s?: readonly string[];
}

export type QvdMatchTier = "path_fingerprint" | "path" | "basename";

const TIER_RANK: Record<QvdMatchTier, number> = {
  path_fingerprint: 3,
  path: 2,
  basename: 1,
};

export interface QvdCompositeMatch<T extends QvdCompositePin> {
  /**
   * zero / one / many — "many" (`ambiguous`) is a first-class outcome that
   * callers MUST surface; it is never collapsed to a first match here.
   */
  status: "none" | "matched" | "ambiguous";
  /** Present when status === "matched". */
  entry?: T;
  /**
   * How the winner matched. "basename" ⇒ matched by name only (legacy
   * label); "path" ⇒ the pinned dir is compatible with observed dirs;
   * "path_fingerprint" ⇒ the pinned content hash matched an observed hash.
   */
  matchedBy?: QvdMatchTier;
  /**
   * status "matched": the winner (index 0) plus any lower-precedence
   * survivors. status "ambiguous": ALL tied top-tier entries, best-first.
   * status "none": empty.
   */
  candidates: T[];
}

/**
 * Classify one entry against the evidence.
 * Returns null when a pin is CONTRADICTED (exclude), otherwise the tier.
 */
function classifyEntry(entry: QvdCompositePin, evidence: QvdIdentityEvidence): QvdMatchTier | null {
  const pinHash = entry.contentSha256?.trim().toLowerCase() || null;
  const pinDir = entry.sourceDirPath && qvdDirSegments(entry.sourceDirPath).length > 0
    ? entry.sourceDirPath
    : null;
  const seenHashes = (evidence.contentSha256s ?? [])
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
  const distinctHashes = Array.from(new Set(seenHashes));
  const seenDirs = (evidence.dirPaths ?? []).filter((d) => qvdDirSegments(d).length > 0);

  if (pinHash) {
    if (distinctHashes.includes(pinHash)) {
      // Content identity proven — strongest evidence there is. A dir
      // mismatch does NOT demote or exclude (files move; bytes don't lie).
      return "path_fingerprint";
    }
    // One observed hash that differs from the pin ⇒ this is provably a
    // DIFFERENT file. With ≥2 observed hashes the estate holds several
    // versions/files under this name and absence of the pinned hash proves
    // nothing (an older refresh we never hashed) — unverifiable, not
    // contradicted.
    if (distinctHashes.length === 1) return null;
  }

  if (pinDir) {
    if (seenDirs.length > 0) {
      const anyCompatible = seenDirs.some((d) => qvdDirsCompatible(pinDir, d));
      if (!anyCompatible) return null; // every observed origin contradicts the pin
      return "path";
    }
    // No dir evidence ⇒ pin unverifiable ⇒ basename tier.
  }

  return "basename";
}

/**
 * Composite registry lookup: returns zero, one, or MANY.
 *
 * Precedence: tier (path_fingerprint > path > basename) then pattern
 * specificity. A unique survivor at the top (tier, specificity) is
 * `matched`; two or more tied there are `ambiguous` — the caller decides
 * what honesty looks like on its surface (placeholder + disclosure,
 * resolution UI, …). Deterministic: ties are ordered by pattern, then
 * pinned dir, then pinned hash, so candidate lists are stable across runs.
 */
export function matchQvdComposite<T extends QvdCompositePin>(
  entries: readonly T[],
  evidence: QvdIdentityEvidence,
): QvdCompositeMatch<T> {
  const eligible: Array<{ entry: T; tier: QvdMatchTier }> = [];
  for (const entry of entries) {
    if (!matchPattern(entry.filenamePattern, evidence.basename)) continue;
    const tier = classifyEntry(entry, evidence);
    if (tier === null) continue; // pin contradicted by evidence
    eligible.push({ entry, tier });
  }
  if (eligible.length === 0) return { status: "none", candidates: [] };

  eligible.sort((a, b) => {
    const byTier = TIER_RANK[b.tier] - TIER_RANK[a.tier];
    if (byTier !== 0) return byTier;
    const bySpec =
      patternSpecificity(b.entry.filenamePattern) - patternSpecificity(a.entry.filenamePattern);
    if (bySpec !== 0) return bySpec;
    const byPattern = a.entry.filenamePattern.localeCompare(b.entry.filenamePattern);
    if (byPattern !== 0) return byPattern;
    const byDir = (a.entry.sourceDirPath ?? "").localeCompare(b.entry.sourceDirPath ?? "");
    if (byDir !== 0) return byDir;
    return (a.entry.contentSha256 ?? "").localeCompare(b.entry.contentSha256 ?? "");
  });

  const top = eligible[0];
  const contenders = eligible.filter(
    (e) =>
      e.tier === top.tier &&
      patternSpecificity(e.entry.filenamePattern) ===
        patternSpecificity(top.entry.filenamePattern),
  );
  if (contenders.length > 1) {
    return {
      status: "ambiguous",
      matchedBy: top.tier,
      candidates: contenders.map((e) => e.entry),
    };
  }
  return {
    status: "matched",
    entry: top.entry,
    matchedBy: top.tier,
    candidates: eligible.map((e) => e.entry),
  };
}

/**
 * True when observed row evidence CONTRADICTS an entry's pins (same rules
 * as `matchQvdComposite`'s exclusion step). Used by requeue scans to skip
 * jobs whose references provably point at a different file than the entry.
 */
export function pinContradicted(
  entry: QvdCompositePin,
  evidence: QvdIdentityEvidence,
): boolean {
  return classifyEntry(entry, evidence) === null;
}

/**
 * Deterministic "best candidate" for ADVISORY surfaces (e.g. which pending
 * suggestion to show for a basename). Binding decisions must never use
 * this — they go through `matchQvdComposite` and honor `ambiguous`.
 */
export function pickBestQvdCandidate<T extends QvdCompositePin>(
  entries: readonly T[],
  evidence: QvdIdentityEvidence,
): T | null {
  const result = matchQvdComposite(entries, evidence);
  if (result.status === "matched") return result.entry ?? null;
  if (result.status === "ambiguous") return result.candidates[0] ?? null;
  return null;
}
