/**
 * Row-attributed error for bulk-import flows (CSV + Qlik catalog).
 *
 * The transactional bulk upsert in `qvdRegistry.ts` runs every insert/update
 * inside one `db.transaction()`. When SQL Server rejects one row mid-batch
 * (FK violation, unique-index collision, value-too-long, NOT NULL, …) the
 * whole transaction rolls back — but the raw `tedious` error doesn't tell
 * the admin **which** row caused it. The storage layer catches the throw,
 * looks up the row metadata it was working on, parses the SQL Server error
 * number into a friendly reason, and re-throws as a `BulkImportRowError`.
 * The route handler then responds with `{ error, rowError: { rowNumber,
 * reason, code } }` so the admin can fix that one row and retry.
 */

export type BulkImportPhase = "create" | "update";

export interface BulkImportRowErrorDetails {
  /** 1-based CSV / catalog row number, when available. */
  rowNumber: number | null;
  /** "create" or "update" — which side of the plan this row was on. */
  phase: BulkImportPhase;
  /** Filename pattern for the offending row, useful in the UI message. */
  pattern: string | null;
  /** Friendly reason derived from the SQL Server error number. */
  reason: string;
  /** SQL Server error number, when we could parse one out (else null). */
  sqlNumber: number | null;
}

export class BulkImportRowError extends Error {
  readonly details: BulkImportRowErrorDetails;
  readonly cause: unknown;
  constructor(details: BulkImportRowErrorDetails, cause: unknown) {
    super(
      `Bulk import failed on row ${details.rowNumber ?? "?"} (${details.phase}` +
        (details.pattern ? ` ${details.pattern}` : "") +
        `): ${details.reason}`,
    );
    this.name = "BulkImportRowError";
    this.details = details;
    this.cause = cause;
  }
}

/**
 * Map a SQL Server error number to a human reason. We only special-case the
 * handful that bulk-import realistically hits; anything else receives a
 * fixed generic reason. Raw driver text is never retained in public details.
 *
 * Reference: https://learn.microsoft.com/sql/relational-databases/errors-events/
 *   - 2627 / 2601: unique constraint / unique index violation
 *   - 547:        FK / CHECK constraint violation
 *   - 515:        Cannot insert NULL into NOT NULL column
 *   - 8152 / 2628: String/binary data would be truncated
 *   - 245:        Conversion failed (bad type)
 */
export function reasonForSqlNumber(n: number | null): string {
  switch (n) {
    case 2627:
    case 2601:
      return "Duplicate of an existing pattern (unique-index violation)";
    case 547:
      return "Foreign-key or CHECK constraint violation";
    case 515:
      return "A required column is null";
    case 8152:
    case 2628:
      return "Value too long for the destination column";
    case 245:
      return "Type conversion failed";
    default:
      return "Database rejected the row";
  }
}

/**
 * Best-effort: pull a SQL Server error number out of an unknown thrown value.
 * `tedious` exposes `.number` on RequestError; some wrappers stash it under
 * `.cause`, `.originalError`, or just embed it in the message text. We try
 * each, then give up and return null so the caller uses a fixed generic reason.
 */
export function extractSqlNumber(err: unknown): number | null {
  const e: any = err;
  const direct = e?.number ?? e?.code ?? e?.errno;
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  const nested =
    e?.cause?.number ??
    e?.cause?.code ??
    e?.originalError?.number ??
    e?.originalError?.code;
  if (typeof nested === "number" && Number.isFinite(nested)) return nested;
  // Fallback: SQL Server messages embed the number, e.g.
  //   "Violation of UNIQUE KEY constraint 'ux_qsr_pattern' ... Error 2627"
  const msg = typeof e?.message === "string" ? e.message : "";
  const m = /\b(?:Error|Msg)\s+(\d{2,5})\b/i.exec(msg);
  if (m) return Number(m[1]);
  return null;
}

/** Convert any caught error into a BulkImportRowError with row attribution. */
export function toBulkImportRowError(
  err: unknown,
  ctx: {
    rowNumber: number | null;
    phase: BulkImportPhase;
    pattern: string | null;
  },
): BulkImportRowError {
  if (err instanceof BulkImportRowError) return err;
  const sqlNumber = extractSqlNumber(err);
  const reason = reasonForSqlNumber(sqlNumber);
  return new BulkImportRowError(
    { ...ctx, sqlNumber, reason },
    err,
  );
}
