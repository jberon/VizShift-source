/**
 * Bounded decoder for the untrusted, persisted audit_logs.details column.
 *
 * The database contract is NVARCHAR/TEXT, so both supported drivers return a
 * string (or null).  Other shapes are rejected rather than being mistaken for
 * already-decoded JSON.
 */
export const CORRUPT_AUDIT_DETAILS_MARKER = "[CORRUPT AUDIT DETAILS REDACTED]" as const;
export const MAX_AUDIT_DETAILS_CHARS = 64 * 1024;
export const MAX_AUDIT_DETAILS_DEPTH = 64;
export const MAX_AUDIT_DETAILS_NODES = 10_000;

export type AuditDetailsProvider = "sqlite" | "mssql";
export type AuditDetailsCorruptReason =
  | "malformed_json"
  | "oversized"
  | "max_depth"
  | "node_budget"
  | "unsupported_provider_shape";

export interface AuditDetailsDiagnostic {
  rowId: string;
  provider: AuditDetailsProvider;
  reason: AuditDetailsCorruptReason;
}

export type DecodedAuditDetails =
  | { state: "absent"; value: null }
  | { state: "valid"; value: unknown }
  | {
      state: "corrupt";
      value: typeof CORRUPT_AUDIT_DETAILS_MARKER;
      diagnostic: AuditDetailsDiagnostic;
    };

function safeRowId(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const bounded = value.slice(0, 128);
  return /^[A-Za-z0-9._:-]+$/.test(bounded) ? bounded : "invalid";
}

function corrupt(
  rowId: unknown,
  provider: AuditDetailsProvider,
  reason: AuditDetailsCorruptReason,
): Extract<DecodedAuditDetails, { state: "corrupt" }> {
  return {
    state: "corrupt",
    value: CORRUPT_AUDIT_DETAILS_MARKER,
    diagnostic: { rowId: safeRowId(rowId), provider, reason },
  };
}

export function decodePersistedAuditDetails(
  raw: unknown,
  context: { rowId: unknown; provider: AuditDetailsProvider },
): DecodedAuditDetails {
  if (raw === null) return { state: "absent", value: null };
  if (typeof raw !== "string") {
    return corrupt(context.rowId, context.provider, "unsupported_provider_shape");
  }
  // Check code units before parsing. This is deliberately cheap and prevents
  // an attacker-controlled giant value from reaching JSON.parse.
  if (raw.length > MAX_AUDIT_DETAILS_CHARS) {
    return corrupt(context.rowId, context.provider, "oversized");
  }

  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    return corrupt(context.rowId, context.provider, "malformed_json");
  }

  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let nodes = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    nodes++;
    if (nodes > MAX_AUDIT_DETAILS_NODES) {
      return corrupt(context.rowId, context.provider, "node_budget");
    }
    if (current.depth > MAX_AUDIT_DETAILS_DEPTH) {
      return corrupt(context.rowId, context.provider, "max_depth");
    }
    if (current.value !== null && typeof current.value === "object") {
      for (const child of Object.values(current.value as Record<string, unknown>)) {
        pending.push({ value: child, depth: current.depth + 1 });
      }
    }
  }
  return { state: "valid", value };
}