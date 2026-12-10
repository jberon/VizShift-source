/**
 * Task #249 — shipped, testable external audit-anchoring.
 *
 * The tamper-evident hash chain (`server/audit/chain.ts`) detects a DBA or
 * attacker mutating, deleting, or forging historical rows. It does NOT, on
 * its own, detect an attacker who can both rewrite the table AND replay the
 * chain forward from a chosen point. The defense against that is to anchor
 * the current tail `rowHash` to an EXTERNAL WORM store (S3 Object Lock,
 * Azure Blob immutability, NetApp SnapLock, …) on a regular cadence, so a
 * silently-replayed chain no longer matches the last externally-recorded
 * tail.
 *
 * This module is the *shipped, testable* core of that job (previously only
 * an operator instruction in docs). It is deliberately **dependency-light**:
 * it imports only a type from `./chain` (erased at runtime) and `node:path`,
 * so both the DB-backed CronJob CLI (`scripts/audit-anchor-job.ts`) and the
 * HTTP-based WORM helper (`scripts/anchor-audit-chain.ts`) can import the
 * pure document builders without pulling in the storage/DB layer. All I/O —
 * chain verification, tail lookup, file write, and the auditable record —
 * is injected via {@link AnchorDeps} so the orchestration is unit-testable
 * with no running server or database.
 *
 * Invariants:
 *   - A **broken** chain is NEVER anchored (no file, no audit record) —
 *     anchoring a tampered tail would grant it forensic legitimacy.
 *   - An **empty** (greenfield) chain is a no-op (no file, no audit record).
 *   - A successful anchor writes the file FIRST, then emits the auditable
 *     record, so a recorded anchor always refers to a file that exists.
 */
import { join } from "node:path";
import type { VerifyResult } from "./chain";

/** Anchor schema version — bump if the document shape changes. */
export const ANCHOR_SCHEMA = "vizshift.audit-anchor.v1" as const;

/** The tail (most-recent) audit row an anchor pins. */
export interface AnchorTailRow {
  id: string;
  /** ISO-8601 UTC timestamp. */
  createdAt: string;
  action: string;
  username: string | null;
  rowHash: string;
  prevHash: string | null;
}

export interface AnchorDocument {
  schema: typeof ANCHOR_SCHEMA;
  capturedAt: string;
  capturedBy: string;
  source: string;
  verify: { ok: boolean; totalRows: number };
  tail: AnchorTailRow;
}

/** Minimal auditable record emitted for each successful anchor. */
export interface AnchorAuditRecord {
  tailId: string;
  tailRowHash: string;
  totalRows: number;
  anchorPath: string;
  capturedAt: string;
}

export interface AnchorDeps {
  /** Verify the chain end-to-end (bounded memory). */
  verifyChain(): Promise<VerifyResult>;
  /** Fetch the current tail row, or null when the chain is empty. */
  getTailRow(): Promise<AnchorTailRow | null>;
  /** Durably write the anchor document to `path`. */
  writeAnchorFile(path: string, contents: string): Promise<void>;
  /** Emit the tamper-evident auditable record of this anchor. */
  recordAnchorAudit(record: AnchorAuditRecord): Promise<void>;
  /** Injectable clock (defaults to `new Date()`). */
  now?: () => Date;
  /** Injectable hostname (defaults to empty string). */
  hostname?: () => string;
}

export interface AnchorOptions {
  outDir: string;
  /** Free-text provenance of the anchored instance (base URL / host). */
  source?: string;
}

export type AnchorResult =
  | { status: "anchored"; anchorPath: string; document: AnchorDocument; verify: VerifyResult }
  | { status: "empty"; verify: VerifyResult }
  | { status: "broken"; verify: VerifyResult };

export function buildAnchorDocument(input: {
  verify: VerifyResult;
  tail: AnchorTailRow;
  capturedAt: string;
  capturedBy: string;
  source: string;
}): AnchorDocument {
  return {
    schema: ANCHOR_SCHEMA,
    capturedAt: input.capturedAt,
    capturedBy: input.capturedBy,
    source: input.source,
    verify: { ok: input.verify.ok, totalRows: input.verify.totalRows },
    tail: {
      id: input.tail.id,
      createdAt: input.tail.createdAt,
      action: input.tail.action,
      username: input.tail.username,
      rowHash: input.tail.rowHash,
      prevHash: input.tail.prevHash,
    },
  };
}

/**
 * Deterministic anchor file name from a captured-at ISO timestamp. Colons
 * are stripped so the name is safe on every filesystem and as an S3 key.
 */
export function anchorFileName(capturedAtIso: string): string {
  return `vizshift-anchor-${capturedAtIso.replace(/:/g, "-")}.json`;
}

/**
 * Orchestrate one anchor run. Pure control-flow over injected I/O; see the
 * module header for the broken/empty/anchored invariants.
 */
export async function runAuditAnchor(
  deps: AnchorDeps,
  opts: AnchorOptions,
): Promise<AnchorResult> {
  // 1) Verify FIRST — never anchor a tampered state.
  const verify = await deps.verifyChain();
  if (!verify.ok) {
    return { status: "broken", verify };
  }

  // 2) Fetch the tail. Empty chain (greenfield) → nothing to anchor.
  const tail = await deps.getTailRow();
  if (!tail || !tail.rowHash) {
    return { status: "empty", verify };
  }

  // 3) Compose the (small, textual) anchor document.
  const capturedAt = (deps.now ? deps.now() : new Date()).toISOString();
  const capturedBy = deps.hostname ? deps.hostname() : "";
  const document = buildAnchorDocument({
    verify,
    tail,
    capturedAt,
    capturedBy,
    source: opts.source ?? "",
  });
  const anchorPath = join(opts.outDir, anchorFileName(capturedAt));

  // 4) Write the file BEFORE recording the audit row, so a recorded anchor
  //    always refers to a file that exists.
  await deps.writeAnchorFile(anchorPath, JSON.stringify(document, null, 2) + "\n");

  // 5) Emit the auditable record of this anchor.
  await deps.recordAnchorAudit({
    tailId: tail.id,
    tailRowHash: tail.rowHash,
    totalRows: verify.totalRows,
    anchorPath,
    capturedAt,
  });

  return { status: "anchored", anchorPath, document, verify };
}
