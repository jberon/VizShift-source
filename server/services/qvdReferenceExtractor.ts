/**
 * Task #64 — pure helper that mines all QVD basenames a load script
 * touches (LOAD `FROM [path/file.qvd] (qvd);` and STORE
 * `INTO [path/file.qvd] (qvd);`). Used by the registry "affected
 * jobs" detector to decide whether a newly-saved registry entry
 * covers a past conversion that landed with a placeholder partition.
 *
 * Deliberately permissive: matches anything ending in `.qvd` inside
 * `[...]`, `'...'`, `"..."`, or unquoted runs of non-whitespace. Comments
 * are stripped before the scan so commented-out `LOAD FROM Foo.qvd` lines
 * don't false-positive.
 *
 * Task #412 — `extractQvdReferences` additionally keeps the DIRECTORY part
 * of every matched path (the piece all basename-keyed rollups used to throw
 * away). Two different files that share a basename usually differ exactly
 * there, so the collision detector compares directories per basename.
 * `extractQvdBasenames` is now a thin projection of it and its output is
 * unchanged: lowercased-deduplicated, first casing wins, script order kept
 * (matchPattern is case-insensitive; de-dup at the basename layer keeps the
 * downstream `matchPattern` walks linear).
 *
 * INDEX LOCKSTEP (Task #397): `extractQvdBasenames`/`extractQvdReferences`
 * output is persisted per job as `job_qvd_index` rows (relation='ref') at
 * conversion time; producer lookups and registry-impact scans read those
 * rows instead of re-parsing scripts. If you change what this file extracts
 * (QVD_PATH_RE, comment stripping, de-dup, dir capture caps), bump
 * JOB_QVD_INDEX_BACKFILL_MARKER_KEY in server/storage/jobQvdIndexSync.ts so
 * existing installs re-index their history on next boot —
 * server/storage/jobQvdIndexParserLockstep.test.ts fails until that
 * decision is made.
 */

import { basenameOf, matchPattern } from "./qvdRegistry";

/** Strip `/* ... *\/` and `// ...` so commented-out QVD refs don't match. */
function stripComments(script: string): string {
  return script
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

// Match `.qvd` filenames inside `[...]`, `'...'`, `"..."`, or unquoted
// runs of non-whitespace/non-paren/non-semicolon characters. Captures
// 1..4 hold whichever delimiter shape matched.
const QVD_PATH_RE =
  /\[([^\]]+\.qvd)\]|'([^']+\.qvd)'|"([^"]+\.qvd)"|([^\s();,\[\]'"]+\.qvd)/gi;

/**
 * Directory strings longer than this are mis-parsed script noise, not real
 * paths (same reasoning as MAX_INDEXED_BASENAME_LENGTH on the basename
 * side) — they are dropped rather than truncated, so a mangled prefix can
 * never masquerade as a distinct origin.
 */
export const MAX_CAPTURED_DIR_LENGTH = 512;

/**
 * Per-basename cap on captured distinct directories. A script referencing
 * one basename from 9+ different folders is pathological; the first 8 are
 * plenty of collision evidence.
 */
export const MAX_DIRS_PER_BASENAME = 8;

export interface QvdScriptReference {
  /** Original-case basename as first seen in the script. */
  basename: string;
  /**
   * Distinct directory parts seen for this basename, first-seen order and
   * casing, deduplicated case-insensitively with `\` and `/` treated alike.
   * Empty when every reference was bare (`Sales.qvd` with no path).
   */
  dirPaths: string[];
}

/** Directory part of a matched QVD path, or null when there is none. */
function dirOf(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  // idx <= 0 covers "no separator" and root-only paths like "/Sales.qvd",
  // whose directory part is empty.
  if (idx <= 0) return null;
  const dir = trimmed.slice(0, idx).replace(/[\\/]+$/, "");
  if (!dir || dir.length > MAX_CAPTURED_DIR_LENGTH) return null;
  return dir;
}

/**
 * Every QVD basename the script touches, with the distinct directories it
 * was referenced from. Basename de-dup semantics are IDENTICAL to the
 * original extractQvdBasenames (first casing wins, script order preserved);
 * directories accumulate across repeat references to the same basename.
 */
export function extractQvdReferences(
  loadScript: string | null | undefined,
): QvdScriptReference[] {
  if (!loadScript || !loadScript.trim()) return [];
  const cleaned = stripComments(loadScript);
  const byKey = new Map<string, { basename: string; dirPaths: string[]; dirKeys: Set<string> }>();
  const order: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = QVD_PATH_RE.exec(cleaned)) !== null) {
    const path = m[1] || m[2] || m[3] || m[4];
    if (!path) continue;
    const base = basenameOf(path).trim();
    if (!base) continue;
    const key = base.toLowerCase();
    let entry = byKey.get(key);
    if (!entry) {
      entry = { basename: base, dirPaths: [], dirKeys: new Set() };
      byKey.set(key, entry);
      order.push(key);
    }
    const dir = dirOf(path);
    if (dir && entry.dirPaths.length < MAX_DIRS_PER_BASENAME) {
      const dirKey = dir.replace(/\\/g, "/").toLowerCase();
      if (!entry.dirKeys.has(dirKey)) {
        entry.dirKeys.add(dirKey);
        entry.dirPaths.push(dir);
      }
    }
  }
  return order.map((k) => {
    const e = byKey.get(k)!;
    return { basename: e.basename, dirPaths: e.dirPaths };
  });
}

export function extractQvdBasenames(loadScript: string | null | undefined): string[] {
  return extractQvdReferences(loadScript).map((r) => r.basename);
}

/** True if the script references any QVD basename matching `pattern`. */
export function loadScriptMatchesPattern(
  loadScript: string | null | undefined,
  pattern: string,
): { matched: boolean; basenames: string[] } {
  const all = extractQvdBasenames(loadScript);
  const matches = all.filter((b) => matchPattern(pattern, b));
  return { matched: matches.length > 0, basenames: matches };
}
