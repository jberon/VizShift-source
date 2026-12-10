/**
 * Task #449 — QVD-inventory confirmation status.
 *
 * Static analysis cannot resolve QVD paths built from Qlik variables,
 * loops, or unfetched $(Include=…) files. The parse-completeness caveats
 * (Task #296) already say so honestly — but nothing forced anyone to turn
 * those caveats into a CONFIRMED QVD list, so an app could look fully
 * inventoried while its real list was unverifiable. This module derives
 * the per-app answer every inventory consumer shows:
 *
 *   "auto"        — no indirection caveats; the static scan is the
 *                   authoritative inventory (includes scriptless
 *                   standalone-.qvd uploads, where the file itself IS the
 *                   inventory).
 *   "unconfirmed" — the script carries indirection caveats and no human
 *                   has confirmed the extracted list (or the confirmation
 *                   is stale — see below).
 *   "confirmed"   — a reviewer confirmed the list for THIS EXACT script
 *                   text (sha256-bound, like collision dismissals). A
 *                   re-conversion that changes the script automatically
 *                   flips the app back to "unconfirmed".
 *
 * Response-only, like the caveats themselves: status is recomputed from
 * the stored script + the qvd_inventory_reviews row on every read, so
 * detector improvements never need a report migration.
 *
 * Caveat scope: `dollar_expansion_not_evaluated` and
 * `control_flow_not_evaluated` are the task's variable/loop cases;
 * `includes_not_expanded` is deliberately included too — an unfetched
 * include file can hide entire loads, which is the exact "list may be
 * incomplete" failure this status exists to surface.
 * `no_statements_recognized` is deliberately EXCLUDED: it signals a parse
 * problem, not indirect references, and it is already surfaced loudly on
 * the analysis surfaces.
 */

import { createHash } from "node:crypto";
import {
  computeParseCompleteness,
  type ParseCompletenessCaveat,
} from "./scriptConverter";
import { basenameOf } from "./qvdRegistry";
import {
  MAX_CAPTURED_DIR_LENGTH,
  MAX_DIRS_PER_BASENAME,
} from "./qvdReferenceExtractor";
import { MAX_INDEXED_BASENAME_LENGTH } from "./jobQvdIndex";

/** Caveat codes that make the statically extracted QVD list unverifiable. */
export const QVD_INVENTORY_CAVEAT_CODES = [
  "includes_not_expanded",
  "dollar_expansion_not_evaluated",
  "control_flow_not_evaluated",
] as const;

export type QvdInventoryStatusCode = "auto" | "unconfirmed" | "confirmed";

/** One reviewer-added QVD reference, shaped exactly like scan output. */
export interface QvdManualRef {
  basename: string;
  dirPaths: string[];
}

export interface QvdInventoryConfirmationFacts {
  /** sha256 (lowercase hex) of the script text the reviewer confirmed. */
  scriptSha256: string;
}

export interface QvdInventoryStatusInfo {
  status: QvdInventoryStatusCode;
  /** Only the indirection caveats (subset of parse completeness). */
  caveats: ParseCompletenessCaveat[];
  /** sha256 of the current script text; null when the job has no script. */
  scriptSha256: string | null;
  /**
   * True when a confirmation exists but was made against a DIFFERENT
   * script text (the job was re-converted since) — status is
   * "unconfirmed" in that case, and surfaces may explain why.
   */
  staleConfirmation: boolean;
}

/** sha256 hex over the raw script text — no normalization, byte-honest. */
export function hashLoadScript(loadScript: string): string {
  return createHash("sha256").update(loadScript, "utf8").digest("hex");
}

/** Indirection caveats of a script ([] when there is no script). */
export function qvdInventoryCaveats(
  loadScript: string | null | undefined,
): ParseCompletenessCaveat[] {
  if (!loadScript || !loadScript.trim()) return [];
  const codes: readonly string[] = QVD_INVENTORY_CAVEAT_CODES;
  return computeParseCompleteness(loadScript).caveats.filter((c) =>
    codes.includes(c.code),
  );
}

export function deriveQvdInventoryStatus(
  loadScript: string | null | undefined,
  confirmation: QvdInventoryConfirmationFacts | null | undefined,
): QvdInventoryStatusInfo {
  const caveats = qvdInventoryCaveats(loadScript);
  const scriptSha256 =
    loadScript && loadScript.trim() ? hashLoadScript(loadScript) : null;
  if (caveats.length === 0) {
    // Nothing indirect to confirm — the static scan is authoritative.
    return { status: "auto", caveats, scriptSha256, staleConfirmation: false };
  }
  if (
    confirmation &&
    scriptSha256 !== null &&
    confirmation.scriptSha256.toLowerCase() === scriptSha256
  ) {
    return { status: "confirmed", caveats, scriptSha256, staleConfirmation: false };
  }
  return {
    status: "unconfirmed",
    caveats,
    scriptSha256,
    staleConfirmation: Boolean(confirmation),
  };
}

/**
 * One-line export detail composed ONLY from structured caveat counts —
 * no invented facts, mirroring the landing-requirements honesty contract.
 */
export function describeQvdInventoryCaveats(
  caveats: ParseCompletenessCaveat[],
): string {
  const parts: string[] = [];
  for (const c of caveats) {
    if (c.code === "dollar_expansion_not_evaluated") {
      parts.push(`${c.count} variable expansion${c.count === 1 ? "" : "s"} $(…)`);
    } else if (c.code === "control_flow_not_evaluated") {
      parts.push(
        `${c.count} control-flow statement${c.count === 1 ? "" : "s"} (IF/FOR/SUB/…)`,
      );
    } else if (c.code === "includes_not_expanded") {
      parts.push(
        `${c.count} unfetched $(Include=…) script file${c.count === 1 ? "" : "s"}`,
      );
    }
  }
  const joined =
    parts.length <= 1
      ? (parts[0] ?? "constructs")
      : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `Load script contains ${joined} that static analysis cannot evaluate — the extracted QVD list may be incomplete until a reviewer confirms it.`;
}

/**
 * Parse ONE reviewer-entered QVD path into scan-shaped reference facts.
 * Same gates as the automatic extractor (basenameOf shaping, .qvd suffix,
 * basename/dir length caps) so a manual entry can never smuggle in a row
 * the scan itself would have refused. Returns an error string (for a 400)
 * instead of throwing.
 */
export function parseManualQvdPath(
  rawPath: string,
): { ok: true; ref: QvdManualRef } | { ok: false; error: string } {
  const trimmed = (rawPath ?? "").trim();
  if (!trimmed) return { ok: false, error: "Empty QVD path" };
  const basename = basenameOf(trimmed).trim();
  if (!basename || !/\.qvd$/i.test(basename)) {
    return {
      ok: false,
      error: `"${trimmed.slice(0, 120)}" does not name a .qvd file`,
    };
  }
  if (basename.length > MAX_INDEXED_BASENAME_LENGTH) {
    return {
      ok: false,
      error: `QVD file name exceeds ${MAX_INDEXED_BASENAME_LENGTH} characters`,
    };
  }
  // Directory part: same split rule as the extractor's dirOf — root-only
  // and separator-less paths have no directory evidence.
  const sepIdx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  let dirPaths: string[] = [];
  if (sepIdx > 0) {
    const dir = trimmed.slice(0, sepIdx).replace(/[\\/]+$/, "");
    if (dir && dir.length <= MAX_CAPTURED_DIR_LENGTH) dirPaths = [dir];
  }
  return { ok: true, ref: { basename, dirPaths } };
}

/**
 * Tolerant parse of the stored added_refs JSON column. Malformed content
 * yields [] — a bad row must never fail an index write or a status read.
 */
export function parseStoredAddedRefs(raw: unknown): QvdManualRef[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const out: QvdManualRef[] = [];
  for (const entry of parsed) {
    const basename =
      typeof (entry as any)?.basename === "string"
        ? ((entry as any).basename as string).trim()
        : "";
    if (!basename || basename.length > MAX_INDEXED_BASENAME_LENGTH) continue;
    const rawDirs = Array.isArray((entry as any)?.dirPaths)
      ? ((entry as any).dirPaths as unknown[])
      : [];
    const dirPaths = rawDirs
      .filter(
        (d): d is string =>
          typeof d === "string" && d.length > 0 && d.length <= MAX_CAPTURED_DIR_LENGTH,
      )
      .slice(0, MAX_DIRS_PER_BASENAME);
    out.push({ basename, dirPaths });
  }
  return out;
}
