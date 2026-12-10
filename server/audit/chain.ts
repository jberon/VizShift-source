/**
 * Tamper-evident audit log via SHA-256 hash chaining.
 *
 * Every row in `audit_logs` carries a SHA-256 `row_hash` over its canonical
 * payload PLUS the `row_hash` of the immediately preceding row (the chain).
 * Mutating any historical row, deleting one, or inserting one out-of-band
 * breaks the chain at that point and `verifyChain` will report the exact
 * ID where the break occurs.
 *
 * Concurrency (SQL Server): chain inserts are serialized inside a
 * transaction with `EXEC sp_getapplock @Resource='audit_chain',
 * @LockMode='Exclusive', @LockOwner='Transaction'`. The lock owner MUST be
 * 'Transaction' so MSSQL releases it on COMMIT/ROLLBACK — mirrors the
 * historical Postgres `pg_advisory_xact_lock` semantics. Audit volume is
 * modest (one row per user-visible action), so contention is negligible.
 * Queries (SELECT) are not affected.
 *
 * Pre-port history: this writer used to live in `chain.ts` (Postgres) and a
 * scaffold `chain.mssql.ts`; both have been merged here as part of step 4
 * of the SQL Server port (see .local/tasks/sqlserver-port.md).
 *
 * What this protects against:
 *   - DBA / attacker silently mutating a historical audit row
 *   - Selective deletion of incriminating rows
 *   - Out-of-band INSERT to forge a record
 *
 * What this does NOT protect against:
 *   - An attacker who can both rewrite the table AND replay the chain
 *     forward from a chosen point. To detect this, anchor the latest
 *     `row_hash` to an external WORM store (S3 Object Lock, signed
 *     external timestamp, blockchain notary, etc.) on a regular cadence.
 *     See docs/audit-integrity.md for the recommended cadence.
 */
import { createHash, randomUUID } from "crypto";
import { sql, type RawBuilder, type Transaction } from "kysely";
import { db } from "../db";
import { isSqlite } from "../db/sqlCompat";
import type { Database } from "@shared/schema.mssql";
import type { AuditDetailsDiagnostic } from "./detailsCodec";

/**
 * Stable advisory-lock identity for the audit chain. Documented in
 * docs/audit-integrity.md. Kept (with the original numeric value) for
 * backward compatibility with the verifier scripts that reference it.
 */
export const AUDIT_CHAIN_LOCK_KEY = 7919_0001;
const APPLOCK_RESOURCE = "audit_chain";
const APPLOCK_TIMEOUT_MS = 10_000;

/** Subset of audit-row fields that participate in the hash. */
export interface AuditChainPayload {
  id: string;
  jobId: string | null;
  action: string;
  details: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  userId: string | null;
  username: string | null;
  createdAt: Date;
}

/**
 * Stable JSON serialization with sorted keys at every nesting level.
 * `JSON.stringify` order is implementation-defined for objects, so we
 * sort explicitly. Dates are emitted as ISO-8601 (UTC); undefined values
 * are dropped.
 */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalize).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => JSON.stringify(k) + ":" + canonicalize(obj[k]));
  return "{" + parts.join(",") + "}";
}

/**
 * Compute the row hash for a single audit-log entry. The previous row's
 * hash is mixed in *before* the payload so a swap or splice of two
 * adjacent rows still breaks the chain.
 */
export function computeRowHash(
  prevHash: string | null,
  payload: Omit<AuditChainPayload, "id" | "createdAt"> & {
    id?: string;
    createdAt?: Date;
  },
): string {
  const h = createHash("sha256");
  h.update(prevHash ?? "GENESIS");
  h.update("\n");
  h.update(canonicalize(payload));
  return h.digest("hex");
}

/** Public payload type for the writer (id + createdAt are server-assigned). */
export type AuditWritePayload = {
  jobId: string | null;
  action: string;
  details: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  userId: string | null;
  username: string | null;
};

/**
 * Append a single audit-log row inside an exclusive `sp_getapplock`
 * transaction. Reads the previous row's `row_hash`, computes the new
 * `row_hash`, and INSERTs.
 */
export async function appendAuditLog(payload: AuditWritePayload): Promise<string> {
  // When a statement error dooms the SQL Server transaction (e.g. a type
  // conversion failure), the server auto-rolls-back; Kysely's own ROLLBACK
  // then throws "The ROLLBACK TRANSACTION request has no corresponding
  // BEGIN TRANSACTION", which would REPLACE the real error. Capture the
  // body error and re-throw it so callers see the true cause.
  let bodyError: unknown;
  try {
    return await db.transaction().execute(async (trx) => {
      try {
        return await appendBody(trx, payload);
      } catch (e) {
        bodyError = e;
        throw e;
      }
    });
  } catch (outerError) {
    throw bodyError ?? outerError;
  }
}

// `audit_logs.user_id` is UNIQUEIDENTIFIER. Synthetic principals (the
// AUTH_DISABLED / PORTAL_ONLY "anonymous" admin injected by `requireAuth`)
// carry non-GUID ids; passing one through would fail the INSERT with a
// string→uniqueidentifier conversion error and doom the whole transaction.
// Persist such principals honestly as username-only attribution (user_id
// NULL, username falls back to the synthetic id so no attribution is lost).
// Sanitization happens BEFORE hashing so the persisted row and the
// recomputed verification hash agree.
const GUID_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
function sanitizePrincipal(
  userId: string | null,
  username: string | null,
): { userId: string | null; username: string | null } {
  if (userId === null) return { userId, username };
  if (GUID_RE.test(userId)) return { userId: normalizeGuid(userId), username };
  return { userId: null, username: username ?? userId };
}

/**
 * Canonical-GUID contract for the hash chain: every GUID that participates
 * in a row hash is lowercased before hashing, and the verifier lowercases
 * the read-back values the same way. SQL Server's UNIQUEIDENTIFIER type
 * round-trips GUIDs UPPERCASE, while `randomUUID()` emits lowercase — 
 * without one canonical case, write-side and verify-side hash inputs
 * diverge and every row reads as broken. See docs/audit-integrity.md.
 */
export function normalizeGuid(value: string | null): string | null {
  return value === null ? null : value.toLowerCase();
}

/**
 * Timestamp contract for the hash chain: `created_at` is generated in JS,
 * clamped to strict monotonicity against the current chain tail, and
 * inserted via CAST of its ISO-8601 string so the persisted DATETIME2(3)
 * value is bit-exact with the hashed value.
 *
 * Why not a plain Date parameter: kysely's MssqlDialect binds JS Dates as
 * tedious legacy `DateTime` (1/300s ticks), so the stored millisecond can
 * drift (e.g. .175 → .177) from the value that was hashed — permanently
 * unverifiable rows.
 *
 * Why monotonic: verification replays rows ordered by (created_at asc,
 * id asc); two rows sharing a millisecond (near-certain inside the batch
 * writer's loop) could verify in a different order than they were chained,
 * producing a false break. The applock serializes all writers, so bumping
 * to tail+1ms is race-free.
 */
function nextChainTimestamp(tail: Date | null): Date {
  const now = new Date();
  if (tail !== null && now.getTime() <= tail.getTime()) {
    return new Date(tail.getTime() + 1);
  }
  return now;
}

/** ISO-8601 without the trailing Z — SQL Server rejects a tz suffix on DATETIME2. */
function toSqlDatetime2(d: Date): string {
  return d.toISOString().replace("Z", "");
}

/**
 * Exclusive writer lock for the chain — MSSQL only. SQLite deliberately
 * takes no applock: better-sqlite3 is a single synchronous connection, so
 * transactions fully serialize and the applock's job (serializing
 * concurrent writers across pooled connections / processes) is
 * structurally satisfied. sp_getapplock doesn't exist there.
 */
async function acquireChainApplock(trx: Transaction<Database>): Promise<void> {
  if (isSqlite()) return;
  const lockResult = await sql<{ result: number }>`
    DECLARE @r INT;
    EXEC @r = sp_getapplock
      @Resource = ${APPLOCK_RESOURCE},
      @LockMode = 'Exclusive',
      @LockOwner = 'Transaction',
      @LockTimeout = ${APPLOCK_TIMEOUT_MS};
    SELECT @r AS result;
  `.execute(trx);
  const code = lockResult.rows[0]?.result ?? -999;
  if (code < 0) {
    throw new Error(
      `audit_chain sp_getapplock failed: code=${code} (timeout=${APPLOCK_TIMEOUT_MS}ms)`,
    );
  }
}

/** Current chain tail under the active provider's row-limit syntax. */
async function readChainTail(
  trx: Transaction<Database>,
): Promise<{ row_hash: string; created_at: Date } | null> {
  const prev = isSqlite()
    ? await sql<{ row_hash: string; created_at: Date }>`
        SELECT row_hash, created_at
        FROM audit_logs
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `.execute(trx)
    : await sql<{ row_hash: string; created_at: Date }>`
        SELECT TOP 1 row_hash, created_at
        FROM audit_logs
        ORDER BY created_at DESC, id DESC
      `.execute(trx);
  return prev.rows[0] ?? null;
}

/**
 * `created_at` VALUES fragment. MSSQL: CAST of the ISO string to
 * DATETIME2(3) (a plain Date parameter binds as tedious legacy DateTime
 * with 1/300s ticks — stored ms drifts from the hashed ms). SQLite:
 * a plain ISO-8601 TEXT parameter — TEXT storage is bit-exact by
 * construction and matches the strftime('%Y-%m-%dT%H:%M:%fZ') format the
 * type-conversion plugin parses back into a millisecond-exact Date, so
 * the verify-side recomputation sees the identical timestamp.
 */
function chainCreatedAtValue(createdAt: Date): RawBuilder<unknown> {
  return isSqlite()
    ? sql`${createdAt.toISOString()}`
    : sql`CAST(${toSqlDatetime2(createdAt)} AS DATETIME2(3))`;
}

async function appendBody(
  trx: Transaction<Database>,
  payload: AuditWritePayload,
): Promise<string> {
  {
    await acquireChainApplock(trx);

    const tail = await readChainTail(trx);
    const prevHash = tail?.row_hash ?? null;
    const tailCreatedAt = tail?.created_at ?? null;

    const detailsJson =
      payload.details === null || payload.details === undefined
        ? null
        : JSON.stringify(payload.details);

    // Generate id + createdAt in JS (not via DDL DEFAULTs) so they can be
    // mixed into the hash. `verifyChain()` recomputes with id+createdAt
    // included; if we let the DB assign them via NEWID() / SYSUTCDATETIME()
    // we'd never see those values here and the persisted row_hash would
    // be permanently un-verifiable. Including id+createdAt strengthens
    // G5 — a DBA can't renumber rows or backdate them without breaking
    // the chain. GUIDs are lowercased and createdAt is inserted via
    // CAST(iso AS DATETIME2(3)) per the canonicalization contract above.
    const id = normalizeGuid(randomUUID())!;
    const jobId = normalizeGuid(payload.jobId);
    const createdAt = nextChainTimestamp(tailCreatedAt);
    const principal = sanitizePrincipal(payload.userId, payload.username);
    const rowHash = computeRowHash(prevHash, {
      id,
      jobId,
      action: payload.action,
      details: payload.details ?? null,
      ipAddress: payload.ipAddress,
      userAgent: payload.userAgent,
      userId: principal.userId,
      username: principal.username,
      createdAt,
    });

    await sql`
      INSERT INTO audit_logs (
        id, job_id, action, details, ip_address, user_agent,
        user_id, username, prev_hash, row_hash, created_at
      )
      VALUES (
        ${id}, ${jobId}, ${payload.action}, ${detailsJson},
        ${payload.ipAddress}, ${payload.userAgent},
        ${principal.userId}, ${principal.username}, ${prevHash}, ${rowHash},
        ${chainCreatedAtValue(createdAt)}
      )
    `.execute(trx);

    return rowHash;
  }
}

/**
 * Sprint #14: append N audit-log rows inside an *existing* transaction so
 * they participate in the caller's atomic boundary (e.g.
 * `completeConversionJobWithSuite`). Acquires `sp_getapplock` once for the
 * whole batch, walks the prev-hash forward in JS as each row is inserted,
 * so the on-disk chain remains identical to N sequential
 * `appendAuditLog()` calls. The applock is released automatically on the
 * outer COMMIT/ROLLBACK because LockOwner='Transaction'.
 */
export async function appendAuditLogsInTrx(
  trx: Transaction<Database>,
  payloads: AuditWritePayload[],
): Promise<string[]> {
  if (payloads.length === 0) return [];

  await acquireChainApplock(trx);

  const tail = await readChainTail(trx);
  let prevHash: string | null = tail?.row_hash ?? null;
  let lastCreatedAt: Date | null = tail?.created_at ?? null;

  const rowHashes: string[] = [];
  for (const payload of payloads) {
    const detailsJson =
      payload.details === null || payload.details === undefined
        ? null
        : JSON.stringify(payload.details);
    const id = normalizeGuid(randomUUID())!;
    const jobId = normalizeGuid(payload.jobId);
    // Strictly monotonic within the batch too — successive loop iterations
    // land in the same millisecond, and verification replays by
    // (created_at asc, id asc), so equal timestamps could reorder rows.
    const createdAt = nextChainTimestamp(lastCreatedAt);
    lastCreatedAt = createdAt;
    const principal = sanitizePrincipal(payload.userId, payload.username);
    const rowHash = computeRowHash(prevHash, {
      id,
      jobId,
      action: payload.action,
      details: payload.details ?? null,
      ipAddress: payload.ipAddress,
      userAgent: payload.userAgent,
      userId: principal.userId,
      username: principal.username,
      createdAt,
    });
    await sql`
      INSERT INTO audit_logs (
        id, job_id, action, details, ip_address, user_agent,
        user_id, username, prev_hash, row_hash, created_at
      )
      VALUES (
        ${id}, ${jobId}, ${payload.action}, ${detailsJson},
        ${payload.ipAddress}, ${payload.userAgent},
        ${principal.userId}, ${principal.username}, ${prevHash}, ${rowHash},
        ${chainCreatedAtValue(createdAt)}
      )
    `.execute(trx);
    rowHashes.push(rowHash);
    prevHash = rowHash;
  }
  return rowHashes;
}

/**
 * Walk an array of audit rows (in insertion order — i.e. ordered by
 * createdAt asc, then id asc as a tiebreaker) and verify the chain.
 * Returns a structured report; the caller decides how loud to be.
 */
export interface VerifyResult {
  ok: boolean;
  totalRows: number;
  firstBreak?: {
    id: string;
    expectedRowHash: string;
    actualRowHash: string;
    expectedPrevHash: string | null;
    actualPrevHash: string | null;
  };
  brokenRowIds: string[];
  /** Rows whose original hash payload was unavailable and cannot be recomputed. */
  unverifiableRowIds?: string[];
  corruptDetails?: {
    count: number;
    rowIds: string[];
    diagnostics: AuditDetailsDiagnostic[];
  };
}

export interface AuditChainRow extends AuditChainPayload {
  prevHash: string | null;
  rowHash: string;
  detailsDiagnostic?: AuditDetailsDiagnostic;
}

/**
 * Streaming chain-verification state. Carries the running hash and break
 * bookkeeping across successive chunks so the chain can be verified with
 * bounded memory (feed one ordered chunk at a time) instead of holding
 * every row in RAM at once. See `server/storage/core.ts::verifyAuditChain`
 * for the keyset-paginated driver.
 */
export interface ChainVerifierState {
  /**
   * Whether we've passed the contiguous legacy prefix (pre-Sprint-9 rows
   * with an empty `rowHash`). Those rows are *history*, not part of the
   * verifiable chain, and must be skipped only while contiguous at the
   * very start — a later empty rowHash is a genuine break. Tracked here so
   * the skip survives chunk boundaries. See docs/audit-integrity.md
   * ("Backfilling pre-Sprint-9 rows").
   */
  started: boolean;
  runningPrev: string | null;
  totalRows: number;
  brokenRowIds: string[];
  unverifiableRowIds: string[];
  corruptDetailsDiagnostics: AuditDetailsDiagnostic[];
  firstBreak?: VerifyResult["firstBreak"];
}

export function initChainVerifierState(): ChainVerifierState {
  return {
    started: false,
    runningPrev: null,
    totalRows: 0,
    brokenRowIds: [],
    unverifiableRowIds: [],
    corruptDetailsDiagnostics: [],
  };
}

/**
 * Feed one ordered chunk of rows (createdAt asc, then id asc) into the
 * verifier state, mutating it in place. Rows MUST arrive in the same
 * order the chain was written. Detection semantics are bit-identical to
 * the original whole-array `verifyChain`.
 */
export function feedChainRows(state: ChainVerifierState, rows: AuditChainRow[]): void {
  for (const row of rows) {
    if (!state.started) {
      if (row.rowHash === "" || row.rowHash == null) {
        // Still inside the contiguous legacy prefix — skip, don't count.
        continue;
      }
      state.started = true;
    }
    state.totalRows++;
    const expectedPrev = state.runningPrev;
    if (row.detailsDiagnostic) {
      state.brokenRowIds.push(row.id);
      state.unverifiableRowIds.push(row.id);
      state.corruptDetailsDiagnostics.push(row.detailsDiagnostic);
      // The original details no longer exist in a decodable form, so no
      // expected row hash can honestly be computed. Continue from the actual
      // stored hash to avoid making every healthy successor look broken.
      state.runningPrev = row.rowHash;
      continue;
    }
    const expectedHash = computeRowHash(expectedPrev, {
      id: row.id,
      jobId: row.jobId,
      action: row.action,
      details: row.details,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      userId: row.userId,
      username: row.username,
      createdAt: row.createdAt,
    });

    if (row.prevHash !== expectedPrev || row.rowHash !== expectedHash) {
      state.brokenRowIds.push(row.id);
      if (!state.firstBreak) {
        state.firstBreak = {
          id: row.id,
          expectedRowHash: expectedHash,
          actualRowHash: row.rowHash,
          expectedPrevHash: expectedPrev,
          actualPrevHash: row.prevHash,
        };
      }
    }
    // Continue from the actual (possibly tampered) hash so a single edit
    // reports as one break, not a cascade — same as the original.
    state.runningPrev = row.rowHash;
  }
}

export function finalizeChainVerification(state: ChainVerifierState): VerifyResult {
  const corrupt =
    state.corruptDetailsDiagnostics.length > 0
      ? {
          unverifiableRowIds: state.unverifiableRowIds,
          corruptDetails: {
            count: state.corruptDetailsDiagnostics.length,
            rowIds: state.unverifiableRowIds,
            diagnostics: state.corruptDetailsDiagnostics,
          },
        }
      : {};
  return {
    ok: state.brokenRowIds.length === 0,
    totalRows: state.totalRows,
    firstBreak: state.firstBreak,
    brokenRowIds: state.brokenRowIds,
    ...corrupt,
  };
}

export function verifyChain(rows: AuditChainRow[]): VerifyResult {
  const state = initChainVerifierState();
  feedChainRows(state, rows);
  return finalizeChainVerification(state);
}
