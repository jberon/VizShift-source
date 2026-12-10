/**
 * Task #469 — persistence for VizShift-driven Fabric data movement.
 *
 * Two app_settings rows + one table:
 *
 *   `fabric_movement.config`     — plain JSON: workspace / lakehouse ids +
 *                                  enabled flag. GUIDs are not secrets.
 *   `fabric_movement.credential` — AES-256-GCM envelope (secretCrypto,
 *                                  same as probe credentials): the Entra
 *                                  service principal for the Fabric API.
 *                                  NEVER echoed back; summaries only.
 *   `fabric_movement_items`      — one row per mapping: the Copy job item
 *                                  id, source-binding check, last run.
 *                                  Every field is something the Fabric
 *                                  API actually told us, stamped with
 *                                  when we heard it.
 *
 * Movement state deliberately lives in its OWN table, not an app_settings
 * blob: the helm deployment runs 2+ web replicas, so create/run/poll
 * guards must be enforced by the database, not by in-process promise
 * chains. Three DB-level mechanisms (see migrations/sqlite/0009 /
 * migrations/mssql/0056):
 *
 *   * PRIMARY KEY claim — creating an item starts with an INSERT of a
 *     placeholder row (state NULL). Exactly one writer wins the PK, and
 *     only the winner calls Fabric; a Fabric failure releases the claim.
 *   * Lease takeover — a crashed create leaves the placeholder behind;
 *     after CLAIM_LEASE_MS a new claimant inherits it via a conditional
 *     UPDATE gated on `version`, so exactly one writer takes over.
 *   * Optimistic CAS — every state write is UPDATE … WHERE version =
 *     <version read>. Concurrent run/poll updates retry on conflict and
 *     merge against FRESH state, so nothing is silently clobbered and a
 *     run-status transition is persisted at most once — concurrent
 *     pollers cannot duplicate it (the audit append that follows is
 *     best-effort, per the platform audit posture, and disclosed to the
 *     caller when it fails).
 *
 * The credential deliberately does NOT reuse the probe-credential
 * fingerprint store: fingerprints key on `<kind>:<host>:<port>` (a data
 * source), while this credential is scoped to a WORKSPACE — forcing it
 * into that shape would corrupt the fingerprint vocabulary the credential
 * continuity reporting depends on.
 */

import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import { encryptSecret, decryptSecret } from "./secretCrypto";
import {
  normalizeFabricAuthMode,
  FABRIC_AUTH_MODE_LABELS,
  type FabricAuthMode,
} from "@shared/fabricProbeAuth";
import { extractCertificateNotAfter } from "./qvdProbeCredentials";
import type { SourceBinding, BindingBasis, FabricJobStatus } from "./fabricApi";
import type {
  MovementVerificationRecord,
  MovementPhiStateFacts,
  MovementPhiTrigger,
} from "@shared/fabricMovement";

export const MOVEMENT_CONFIG_KEY = "fabric_movement.config";
export const MOVEMENT_CREDENTIAL_KEY = "fabric_movement.credential";

// ─── Config ─────────────────────────────────────────────────────────────

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const movementConfigSchema = z.object({
  /** Fabric workspace the Copy job items are created in. */
  workspaceId: z.string().regex(GUID_RE, "workspaceId must be a GUID"),
  /**
   * Optional destination Lakehouse item id — surfaced in guidance and the
   * runbook; the actual destination binding happens in the Fabric UI (see
   * shared/fabricMovement.ts on why we never fabricate content schemas).
   */
  lakehouseId: z
    .string()
    .regex(GUID_RE, "lakehouseId must be a GUID")
    .nullish()
    .transform((v) => v ?? null),
  enabled: z.boolean(),
});

export type MovementConfig = z.infer<typeof movementConfigSchema>;

export async function getMovementConfig(): Promise<MovementConfig | null> {
  const row = await storage.getAppSetting(MOVEMENT_CONFIG_KEY);
  if (!row) return null;
  try {
    const parsed = movementConfigSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function setMovementConfig(cfg: MovementConfig, updatedBy: string | null): Promise<void> {
  await storage.setAppSetting(MOVEMENT_CONFIG_KEY, JSON.stringify(cfg), updatedBy);
}

// ─── Credential ─────────────────────────────────────────────────────────

export interface MovementCredential {
  authMode: FabricAuthMode;
  tenantId?: string;
  clientId?: string;
  clientSecret?: string;
  certificatePem?: string;
}

/** Non-secret snapshot for GET responses — no secret material, ever. */
export interface MovementCredentialSummary {
  authMode: FabricAuthMode;
  modeLabel: string;
  tenantId?: string;
  clientId?: string;
  hasClientSecret: boolean;
  hasCertificate: boolean;
  /** Extracted server-side at save time (Task #433 machinery); metadata, not secret. */
  certificateNotAfter?: string;
  undecryptable?: boolean;
}

export async function getMovementCredential(): Promise<
  | { present: false }
  | { present: true; credential: MovementCredential | null; summary: MovementCredentialSummary }
> {
  const row = await storage.getAppSetting(MOVEMENT_CREDENTIAL_KEY);
  if (!row) return { present: false };
  try {
    const parsed = JSON.parse(decryptSecret(row.value)) as MovementCredential & {
      certificateNotAfter?: string;
    };
    const authMode = normalizeFabricAuthMode(parsed.authMode);
    return {
      present: true,
      credential: { ...parsed, authMode },
      summary: {
        authMode,
        modeLabel: FABRIC_AUTH_MODE_LABELS[authMode],
        ...(parsed.tenantId ? { tenantId: parsed.tenantId } : {}),
        ...(parsed.clientId ? { clientId: parsed.clientId } : {}),
        hasClientSecret: Boolean(parsed.clientSecret),
        hasCertificate: Boolean(parsed.certificatePem),
        ...(parsed.certificateNotAfter ? { certificateNotAfter: parsed.certificateNotAfter } : {}),
      },
    };
  } catch {
    // Undecryptable (KEK rotated away, corrupt row): the admin must see
    // the row EXISTS but is unusable — silence would read as "no
    // credential" and invite a confusing re-save-then-works mystery.
    return {
      present: true,
      credential: null,
      summary: {
        authMode: "client_secret",
        modeLabel: "(undecryptable)",
        hasClientSecret: false,
        hasCertificate: false,
        undecryptable: true,
      },
    };
  }
}

export async function setMovementCredential(
  cred: MovementCredential,
  updatedBy: string | null,
): Promise<MovementCredentialSummary> {
  const payload: MovementCredential & { certificateNotAfter?: string } = {
    ...cred,
    authMode: normalizeFabricAuthMode(cred.authMode),
  };
  // Server-side expiry extraction, same rules as probe credentials: a
  // certificate bundle that cannot be parsed is rejected at save time,
  // not discovered at the next 2am run.
  if (payload.authMode === "certificate" && payload.certificatePem) {
    const extracted = extractCertificateNotAfter(payload.certificatePem);
    if (!extracted.ok) {
      throw new MovementCredentialError(extracted.error);
    }
    payload.certificateNotAfter = extracted.notAfter;
  }
  await storage.setAppSetting(
    MOVEMENT_CREDENTIAL_KEY,
    encryptSecret(JSON.stringify(payload)),
    updatedBy,
  );
  return {
    authMode: payload.authMode,
    modeLabel: FABRIC_AUTH_MODE_LABELS[payload.authMode],
    ...(payload.tenantId ? { tenantId: payload.tenantId } : {}),
    ...(payload.clientId ? { clientId: payload.clientId } : {}),
    hasClientSecret: Boolean(payload.clientSecret),
    hasCertificate: Boolean(payload.certificatePem),
    ...(payload.certificateNotAfter ? { certificateNotAfter: payload.certificateNotAfter } : {}),
  };
}

export class MovementCredentialError extends Error {}

export async function deleteMovementCredential(): Promise<void> {
  await storage.deleteAppSetting(MOVEMENT_CREDENTIAL_KEY);
}

// ─── Per-mapping movement state (fabric_movement_items table) ───────────

export interface MovementRunState {
  jobInstanceId: string;
  /** Last status Microsoft's API reported — never locally invented. */
  status: FabricJobStatus | "Unknown";
  startedAt: string;
  /** When VizShift last heard this status from the API. */
  refreshedAt?: string;
  failureReason?: string;
  /** Microsoft-reported run timestamps (Task #491) — duration is always
   * derived from THESE two, never from VizShift's own clock. */
  startTimeUtc?: string;
  endTimeUtc?: string;
  /** Microsoft's correlation id for this run — what a support ticket cites. */
  rootActivityId?: string;
  /**
   * Task #492 — stamped when the server-side run follower STOPPED polling
   * this run after repeated consecutive failures. Honest "nobody is
   * watching this server-side anymore" marker (the page shows it);
   * cleared by the next successful status poll from anyone.
   */
  followerStalledAt?: string;
  /** Sanitized message of the failure that exhausted the follower's budget. */
  followerStalledReason?: string;
  /**
   * When the run follower last CLAIMED an arrival-verification attempt
   * for this Completed run (durable CAS marker, bookkeeping only — never
   * a verdict). Lets exactly one replica retry a lost or blocked
   * verification per retry gap; irrelevant once `verification` records
   * this run's jobInstanceId.
   */
  followerVerifyAttemptAt?: string;
}

export interface MovementItemState {
  itemId: string;
  displayName: string;
  workspaceId: string;
  createdAt: string;
  /**
   * Result of the last getDefinition read-back. "unknown" until a read
   * succeeds — and stays "unknown" for any changed definition, because
   * the read can only prove still-minimal vs changed (per-connector
   * payload schemas are undocumented, so "bound" is never claimed).
   */
  sourceBinding: SourceBinding;
  /** What the last successful read proved (minimal / modified / unreadable). */
  bindingBasis?: BindingBasis;
  bindingCheckedAt?: string;
  lastRun?: MovementRunState;
  /**
   * Task #491 — arrival-verification verdict, keyed to the exact run it
   * checked via `verification.jobInstanceId`. Written only when that run
   * is still this item's lastRun at CAS time; a UI must treat a verdict
   * whose jobInstanceId differs from lastRun's as belonging to an EARLIER
   * run, never this one.
   */
  verification?: MovementVerificationRecord;
  /**
   * True when this record ADOPTED an item found in the workspace under
   * this mapping's deterministic display name (a previous create's
   * outcome was lost) instead of creating a new one.
   */
  adopted?: boolean;
  /**
   * PHI-gate facts frozen at the moment an action (create / run) passed
   * the gate — the durable "what the gate knew then" record. The live
   * snapshot always recomputes the current classification; this block
   * never substitutes for it.
   */
  phi?: MovementPhiStateFacts;
}

export type MovementState = Record<string, MovementItemState>;

/** A create claim older than this is presumed crashed and can be taken over. */
// INVARIANT: the lease must exceed the worst-case CLIENT-SIDE lifetime of
// the create path (token + adopt-lookup + create POST + LRO budget +
// result fetch — all individually time-bounded in fabricApi). That makes
// "takeover while the original claimant's side-effecting request is still
// live" impossible: by the time a placeholder is takeable, the original
// request has provably ended (succeeded → state != NULL, no takeover;
// definitively failed → released; outcome-unknown → no further Fabric
// activity, and the takeover's adopt-by-name lookup recovers its item if
// it landed). Pinned by a test in the movement route suite — if a Fabric
// timeout grows, this lease must grow with it.
export const CLAIM_LEASE_MS = 5 * 60_000;

/** Thrown when a claim's completion no longer matches its row (pathological
 * lease takeover during a >5min-stalled create). The Fabric item EXISTS but
 * could not be recorded — callers must surface that honestly. */
export class MovementStateConflictError extends Error {}

function parseItemState(raw: string | null): MovementItemState | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as MovementItemState;
    }
    return null;
  } catch {
    return null;
  }
}

/** claimed_at comes back as an ISO string (sqlite TEXT) or a Date (MSSQL
 * DATETIME2 via tedious) depending on the provider — normalize to epoch ms. */
function toEpochMs(v: unknown): number | null {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "string" || typeof v === "number") {
    const t = new Date(v).getTime();
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

export async function getMovementState(): Promise<MovementState> {
  const rows = await db
    .selectFrom("fabric_movement_items")
    .select(["mapping_id", "state"])
    .execute();
  const out: MovementState = {};
  for (const row of rows) {
    const state = parseItemState(row.state);
    if (state) out[row.mapping_id] = state;
  }
  return out;
}

export async function getMovementItem(
  mappingId: string,
): Promise<{ state: MovementItemState | null; pendingClaim: boolean } | null> {
  const row = await db
    .selectFrom("fabric_movement_items")
    .select(["state"])
    .where("mapping_id", "=", mappingId)
    .executeTakeFirst();
  if (!row) return null;
  return { state: parseItemState(row.state), pendingClaim: row.state === null };
}

export type ClaimResult =
  | { claimed: true; claimVersion: number }
  | { claimed: false; reason: "exists"; itemId: string }
  | { claimed: false; reason: "in_progress" };

/**
 * Durable create guard: INSERT a placeholder row (state NULL) BEFORE any
 * Fabric call. The PK makes this a cross-replica arbiter — exactly one
 * claimant wins; losers see `exists` (an item is already recorded) or
 * `in_progress` (someone else's create is mid-flight). A placeholder older
 * than CLAIM_LEASE_MS is presumed crashed and taken over via a
 * version-gated conditional UPDATE, so takeover is also single-winner.
 */
export async function claimMovementItem(
  mappingId: string,
  updatedBy: string | null,
): Promise<ClaimResult> {
  try {
    await db
      .insertInto("fabric_movement_items")
      .values({
        mapping_id: mappingId,
        state: null,
        version: 0,
        claimed_at: new Date(),
        updated_at: new Date(),
        updated_by: updatedBy,
      })
      .execute();
    return { claimed: true, claimVersion: 0 };
  } catch (err) {
    // PK violation is expected contention; anything else must surface.
    const row = await db
      .selectFrom("fabric_movement_items")
      .select(["state", "version", "claimed_at"])
      .where("mapping_id", "=", mappingId)
      .executeTakeFirst();
    if (!row) throw err;
    const state = parseItemState(row.state);
    if (row.state !== null) {
      return { claimed: false, reason: "exists", itemId: state?.itemId ?? "(unrecorded)" };
    }
    const claimedAtMs = toEpochMs(row.claimed_at);
    const stale = claimedAtMs === null || Date.now() - claimedAtMs > CLAIM_LEASE_MS;
    if (!stale) return { claimed: false, reason: "in_progress" };
    const takeover = await db
      .updateTable("fabric_movement_items")
      .set({
        claimed_at: new Date(),
        updated_at: new Date(),
        updated_by: updatedBy,
        version: row.version + 1,
      })
      .where("mapping_id", "=", mappingId)
      .where("state", "is", null)
      .where("version", "=", row.version)
      .executeTakeFirst();
    if (Number(takeover.numUpdatedRows) === 1) {
      return { claimed: true, claimVersion: row.version + 1 };
    }
    return { claimed: false, reason: "in_progress" };
  }
}

/**
 * Record the created Fabric item on the claim placeholder. Gated on the
 * claim's version so a lease-takeover (another replica inherited a stalled
 * claim) can never be overwritten silently — that pathological case throws
 * MovementStateConflictError instead, because the caller's Fabric item
 * exists but is NOT the one on record.
 */
export async function completeMovementClaim(
  mappingId: string,
  claimVersion: number,
  state: MovementItemState,
  updatedBy: string | null,
): Promise<void> {
  const res = await db
    .updateTable("fabric_movement_items")
    .set({
      state: JSON.stringify(state),
      claimed_at: null,
      updated_at: new Date(),
      updated_by: updatedBy,
      version: claimVersion + 1,
    })
    .where("mapping_id", "=", mappingId)
    .where("state", "is", null)
    .where("version", "=", claimVersion)
    .executeTakeFirst();
  if (Number(res.numUpdatedRows) !== 1) {
    throw new MovementStateConflictError(
      "The create claim was taken over while this create was in flight; the created item could not be recorded.",
    );
  }
}

/** Compensation for a failed Fabric create: drop the placeholder so the
 * mapping can be claimed again. Version-gated for the same reason as
 * completeMovementClaim; releasing an already-released or taken-over claim
 * is a no-op. */
export async function releaseMovementClaim(
  mappingId: string,
  claimVersion: number,
): Promise<void> {
  await db
    .deleteFrom("fabric_movement_items")
    .where("mapping_id", "=", mappingId)
    .where("state", "is", null)
    .where("version", "=", claimVersion)
    .execute();
}

export type CasPatchResult =
  | { ok: true; written: boolean; state: MovementItemState; prev: MovementItemState }
  | { ok: false; reason: "not_found" | "conflict" };

/**
 * Optimistic-CAS state update. `compute` receives the CURRENT state (fresh
 * on every attempt) and returns a patch, or null for "nothing to write".
 * The UPDATE is gated on the version read, so a concurrent writer forces a
 * retry against fresh state instead of a silent clobber. `prev` is the
 * state the WINNING attempt actually replaced — callers derive
 * "did I perform this transition?" from it (at-most-once audit dedupe:
 * concurrent writers can never both observe the same transition).
 */
export async function casPatchMovementState(
  mappingId: string,
  compute: (current: MovementItemState) => Partial<MovementItemState> | null,
  updatedBy: string | null,
  maxAttempts = 4,
): Promise<CasPatchResult> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const row = await db
      .selectFrom("fabric_movement_items")
      .select(["state", "version"])
      .where("mapping_id", "=", mappingId)
      .executeTakeFirst();
    if (!row) return { ok: false, reason: "not_found" };
    const current = parseItemState(row.state);
    if (!current) return { ok: false, reason: "not_found" }; // claim placeholder or corrupt row
    const patch = compute(current);
    if (patch === null) return { ok: true, written: false, state: current, prev: current };
    const next: MovementItemState = { ...current, ...patch };
    const res = await db
      .updateTable("fabric_movement_items")
      .set({
        state: JSON.stringify(next),
        updated_at: new Date(),
        updated_by: updatedBy,
        version: row.version + 1,
      })
      .where("mapping_id", "=", mappingId)
      .where("version", "=", row.version)
      .executeTakeFirst();
    if (Number(res.numUpdatedRows) === 1) {
      return { ok: true, written: true, state: next, prev: current };
    }
    // Lost the race — loop re-reads fresh state and recomputes.
  }
  return { ok: false, reason: "conflict" };
}

/** Remove a mapping's movement row entirely (used by tests and admin
 * cleanup paths; FK CASCADE from qvd_source_registry covers deletes). */
export async function deleteMovementItem(mappingId: string): Promise<void> {
  await db.deleteFrom("fabric_movement_items").where("mapping_id", "=", mappingId).execute();
}

// ─── PHI-gate acknowledgments ───────────────────────────────────────────

/**
 * One acknowledgment per mapping, bound to the SIGNATURE of the findings
 * the operator reviewed. A signature mismatch (the mapping's fields /
 * producer script / source metadata changed since) makes the stored row
 * stale — the gate treats it as absent, and a fresh acknowledgment
 * overwrites it. `triggers` records the per-surface class COUNTS that
 * were on screen (never matched text — that would itself be PHI).
 */
export interface MovementPhiAckRecord {
  mappingId: string;
  signature: string;
  acknowledgedBy: string | null;
  acknowledgedByUserId: string | null;
  acknowledgedAt: string;
  triggers: MovementPhiTrigger[];
  note: string | null;
}

function parseAckTriggers(raw: string): MovementPhiTrigger[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MovementPhiTrigger[]) : [];
  } catch {
    return [];
  }
}

function ackRowToRecord(row: {
  mapping_id: string;
  signature: string;
  acknowledged_by: string | null;
  acknowledged_by_user_id: string | null;
  acknowledged_at: Date | string;
  triggers: string;
  note: string | null;
}): MovementPhiAckRecord {
  const at = toEpochMs(row.acknowledged_at);
  return {
    mappingId: row.mapping_id,
    signature: row.signature,
    acknowledgedBy: row.acknowledged_by,
    acknowledgedByUserId: row.acknowledged_by_user_id,
    acknowledgedAt: at !== null ? new Date(at).toISOString() : String(row.acknowledged_at),
    triggers: parseAckTriggers(row.triggers),
    note: row.note,
  };
}

export async function getMovementPhiAck(
  mappingId: string,
): Promise<MovementPhiAckRecord | null> {
  const row = await db
    .selectFrom("movement_phi_acks")
    .selectAll()
    .where("mapping_id", "=", mappingId)
    .executeTakeFirst();
  return row ? ackRowToRecord(row) : null;
}

export async function listMovementPhiAcks(): Promise<Map<string, MovementPhiAckRecord>> {
  const rows = await db.selectFrom("movement_phi_acks").selectAll().execute();
  const out = new Map<string, MovementPhiAckRecord>();
  rows.forEach((row) => {
    out.set(row.mapping_id, ackRowToRecord(row));
  });
  return out;
}

/**
 * Record (or replace) the acknowledgment for a mapping. Update-then-insert
 * with a PK-violation retry — provider-neutral (sqlite + MSSQL), same
 * contention discipline as claimMovementItem: a concurrent acknowledger
 * simply lands last-writer-wins on a single-row PK, which is correct here
 * (both acknowledged the SAME signature or the loser's write updates to
 * an equally valid row).
 */
export async function upsertMovementPhiAck(args: {
  mappingId: string;
  signature: string;
  acknowledgedBy: string | null;
  acknowledgedByUserId: string | null;
  triggers: MovementPhiTrigger[];
  note: string | null;
}): Promise<MovementPhiAckRecord> {
  const now = new Date();
  const values = {
    signature: args.signature,
    acknowledged_by: args.acknowledgedBy,
    acknowledged_by_user_id: args.acknowledgedByUserId,
    acknowledged_at: now,
    triggers: JSON.stringify(args.triggers),
    note: args.note,
    updated_at: now,
  };
  const updated = await db
    .updateTable("movement_phi_acks")
    .set(values)
    .where("mapping_id", "=", args.mappingId)
    .executeTakeFirst();
  if (Number(updated.numUpdatedRows) !== 1) {
    try {
      await db
        .insertInto("movement_phi_acks")
        .values({ mapping_id: args.mappingId, ...values })
        .execute();
    } catch (err) {
      // PK violation: a concurrent acknowledger inserted first — apply
      // ours as an update. Anything else (e.g. FK violation because the
      // mapping was deleted mid-flight) must surface.
      const retried = await db
        .updateTable("movement_phi_acks")
        .set(values)
        .where("mapping_id", "=", args.mappingId)
        .executeTakeFirst();
      if (Number(retried.numUpdatedRows) !== 1) throw err;
    }
  }
  return {
    mappingId: args.mappingId,
    signature: args.signature,
    acknowledgedBy: args.acknowledgedBy,
    acknowledgedByUserId: args.acknowledgedByUserId,
    acknowledgedAt: now.toISOString(),
    triggers: args.triggers,
    note: args.note,
  };
}

/** Test/cleanup helper. */
export async function deleteMovementPhiAck(mappingId: string): Promise<void> {
  await db.deleteFrom("movement_phi_acks").where("mapping_id", "=", mappingId).execute();
}
