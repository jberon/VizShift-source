/**
 * Task #75 — Persistence layer for the outbound PHI policy.
 *
 * Policy is stored in `app_settings` under three keys, each
 * AES-256-GCM encrypted via `secretCrypto.ts`:
 *
 *   * `phi.outbound.policy`       — JSON `{mode, classes, mrnPatterns,
 *                                          inlineLoadMaxRows}`
 *   * `phi.outbound.nameBloom`    — JSON `{m, k, bits}` (Bloom filter
 *                                          serialization)
 *
 * The Bloom filter is split into its own row so updating the names
 * file doesn't invalidate the rest of the policy. Both rows are
 * encrypted at rest because the Bloom bit vector — while opaque to
 * source readers — is still derived from a sensitive names file and
 * sites may treat it as confidential.
 *
 * In-process cache invalidates whenever `invalidate()` is called
 * (admin route calls this after every PUT/DELETE), with a 60 s TTL as
 * a backstop. Invalidation is process-local, so DECISION paths — the
 * outbound-AI send gate (`applyPhiGate`, Task #494) and the movement
 * gate (Task #493) — pass `{fresh: true}` to read through to storage:
 * with 2+ replicas, a policy tightened on one instance must be honored
 * everywhere on the very next decision, not after TTL expiry. Display
 * and snapshot paths may serve cached reads.
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";
import {
  type BloomFilter,
  type PhiPolicy,
  type PolicyMode,
  defaultPhiPolicy,
} from "./phiClassifier";
import type { MovementPhiPolicy } from "@shared/fabricMovement";

const POLICY_KEY = "phi.outbound.policy";
const BLOOM_KEY = "phi.outbound.nameBloom";
const MOVEMENT_POLICY_KEY = "phi.movement.policy";
const CACHE_TTL_MS = 60_000;

interface CachedPolicy {
  loadedAt: number;
  policy: PhiPolicy;
}

let cached: CachedPolicy | null = null;

/**
 * Detailed read: distinguishes "no row" from "row present but
 * undecryptable / unparseable". The movement-gate policy needs the
 * distinction — a MISSING row means "never configured" (safe default),
 * while a CORRUPT row means "an operator configured something we can no
 * longer read", which must fail toward the strictest mode.
 */
type SettingRead<T> =
  | { present: false }
  | { present: true; ok: true; value: T }
  | { present: true; ok: false };

async function readJsonSettingDetailed<T>(key: string): Promise<SettingRead<T>> {
  const row = await storage.getAppSetting(key);
  if (!row) return { present: false };
  try {
    const plain = decryptSecret(row.value);
    return { present: true, ok: true, value: JSON.parse(plain) as T };
  } catch (err) {
    // Tampered or undecryptable (e.g. SESSION_SECRET rotated) — log
    // and fall through. Production callers must treat as "policy
    // unavailable", which `loadPolicy()` translates to default+block.
    // eslint-disable-next-line no-console
    console.error(`[phiPolicyStore] failed to decrypt ${key}:`, err);
    return { present: true, ok: false };
  }
}

async function readJsonSetting<T>(key: string): Promise<T | null> {
  const read = await readJsonSettingDetailed<T>(key);
  return read.present && read.ok ? read.value : null;
}

/**
 * Load the active policy from the cache or from the DB on miss /
 * expiry. ALWAYS resolves — a missing or unparseable row falls back
 * to `defaultPhiPolicy()` (block mode, all detectors on, default MRN
 * patterns, no Bloom filter). This is the fail-closed posture the
 * threat model requires.
 */
export async function loadPolicy(opts: { fresh?: boolean } = {}): Promise<PhiPolicy> {
  const now = Date.now();
  // `fresh` skips the cache READ (the result still refreshes the cache).
  // Cache invalidation is process-local; with 2+ replicas a policy edit on
  // another replica can't clear this one's cache. Decision paths (the
  // movement gate's write-path evaluations) must therefore read through.
  if (!opts.fresh && cached && now - cached.loadedAt < CACHE_TTL_MS) {
    return cached.policy;
  }
  const persisted = await readJsonSetting<Partial<PhiPolicy>>(POLICY_KEY);
  const bloom = await readJsonSetting<BloomFilter>(BLOOM_KEY);
  const def = defaultPhiPolicy();
  const policy: PhiPolicy = {
    mode: persisted?.mode ?? def.mode,
    classes: { ...def.classes, ...(persisted?.classes ?? {}) },
    mrnPatterns:
      Array.isArray(persisted?.mrnPatterns) && persisted!.mrnPatterns!.length > 0
        ? persisted!.mrnPatterns!
        : def.mrnPatterns,
    inlineLoadMaxRows:
      typeof persisted?.inlineLoadMaxRows === "number"
        ? persisted!.inlineLoadMaxRows!
        : def.inlineLoadMaxRows,
    nameBloom: bloom ?? null,
  };
  cached = { loadedAt: now, policy };
  return policy;
}

/** Persist a new policy. Caller is the admin route. */
export async function savePolicy(
  next: Omit<PhiPolicy, "nameBloom">,
  updatedBy: string | null,
): Promise<void> {
  const payload = JSON.stringify({
    mode: next.mode,
    classes: next.classes,
    mrnPatterns: next.mrnPatterns,
    inlineLoadMaxRows: next.inlineLoadMaxRows,
  });
  await storage.setAppSetting(POLICY_KEY, encryptSecret(payload), updatedBy);
  invalidate();
}

/** Persist (or clear) the Bloom filter. */
/**
 * Task #546 — provenance of the SAVED outbound policy row, for the
 * Go-Live Cockpit's phi-policy readiness check. Distinguishes the three
 * states the check must report honestly:
 *   - "configured":  an operator explicitly saved a policy (row present
 *                    and readable) — the check auto-passes with who/when.
 *   - "unreadable":  a row exists but cannot be decrypted/parsed (e.g.
 *                    SESSION_SECRET rotated) — outbound AI already fails
 *                    closed to block; the check warns instead of passing.
 *   - "absent":      never commissioned — stays a manual confirmation.
 * NEVER derived from `loadPolicy()`, which always resolves with defaults
 * and would fabricate a pass. Reads storage on every call (no cache):
 * the readiness page polls at a human cadence and must see a fresh save
 * immediately.
 */
export interface OutboundPhiPolicyProvenance {
  state: "configured" | "unreadable" | "absent";
  /** Validated policy mode from the saved row (only when state === "configured"). */
  mode?: PolicyMode;
  /** ISO timestamp of the save, when the settings row carries one. */
  updatedAt?: string;
  updatedBy?: string | null;
}

// Compile-time exhaustive over PolicyMode: adding a mode to the classifier
// without listing it here fails tsc, so this guard can never silently
// reject a newly-legal saved policy.
const SUPPORTED_POLICY_MODES: Record<PolicyMode, true> = {
  block: true,
  redact_then_send: true,
  allow_with_consent: true,
};

function isSupportedPolicyMode(m: string): m is PolicyMode {
  return Object.prototype.hasOwnProperty.call(SUPPORTED_POLICY_MODES, m);
}

export async function getOutboundPhiPolicyProvenance(): Promise<OutboundPhiPolicyProvenance> {
  const row = await storage.getAppSetting(POLICY_KEY);
  if (!row) return { state: "absent" };
  try {
    const parsed = JSON.parse(decryptSecret(row.value)) as Partial<PhiPolicy> | null;
    const rawMode = parsed && typeof parsed.mode === "string" ? parsed.mode : null;
    // A parsed row whose mode is not a supported policy mode is corrupt,
    // not configured — treating it as configured would fabricate a green
    // go-live check.
    const mode = rawMode && isSupportedPolicyMode(rawMode) ? rawMode : null;
    if (!mode) return { state: "unreadable" };
    return {
      state: "configured",
      mode,
      updatedAt:
        row.updatedAt instanceof Date && !Number.isNaN(row.updatedAt.getTime())
          ? row.updatedAt.toISOString()
          : undefined,
      updatedBy: row.updatedBy ?? null,
    };
  } catch {
    // decryptSecret already logged the cause in readJsonSettingDetailed's
    // sibling path; here we only classify.
    return { state: "unreadable" };
  }
}

export async function saveBloom(
  bloom: BloomFilter | null,
  updatedBy: string | null,
): Promise<void> {
  if (bloom === null) {
    await storage.deleteAppSetting(BLOOM_KEY);
  } else {
    await storage.setAppSetting(
      BLOOM_KEY,
      encryptSecret(JSON.stringify(bloom)),
      updatedBy,
    );
  }
  invalidate();
}

/** Force the next `loadPolicy()` to re-read from the DB. */
export function invalidate(): void {
  cached = null;
  cachedMovement = null;
}

// ─── Movement-gate policy (PHI-aware movement gate) ─────────────────────
//
// Stored under its own key so the movement consequence (warn+ack vs
// block) is configured independently of the outbound-AI mode, while the
// DETECTORS (classes, MRN patterns, name allowlist) stay shared via
// `loadPolicy()` — one set of definitions of "what looks like PHI".

let cachedMovement: { loadedAt: number; policy: MovementPhiPolicy } | null = null;

export function defaultMovementPhiPolicy(): MovementPhiPolicy {
  // Warn-and-acknowledge, admin-only acks. Even the default hard-requires
  // an audited acknowledgment before a flagged mapping moves — "warn" is
  // never a silent pass-through.
  return { mode: "warn_and_acknowledge", ackMinRole: "admin" };
}

function parseMovementPolicy(raw: unknown): MovementPhiPolicy | null {
  if (!raw || typeof raw !== "object") return null;
  const mode = (raw as { mode?: unknown }).mode;
  const ackMinRole = (raw as { ackMinRole?: unknown }).ackMinRole;
  if (mode !== "warn_and_acknowledge" && mode !== "block") return null;
  if (ackMinRole !== "admin" && ackMinRole !== "analyst") return null;
  return { mode, ackMinRole };
}

/**
 * Load the movement-gate policy. ALWAYS resolves:
 *  - no row            → default (warn_and_acknowledge / admin)
 *  - row present but corrupt, undecryptable, or invalid → BLOCK mode
 *    (fail closed: an operator set a policy we can no longer read, so
 *    the gate must not quietly relax to the default).
 */
export async function loadMovementPolicy(
  opts: { fresh?: boolean } = {},
): Promise<MovementPhiPolicy> {
  const now = Date.now();
  // Same rule as `loadPolicy`: decision paths pass `fresh` because cache
  // invalidation cannot cross replicas — a mode flip to `block` on another
  // pod must be honored here NOW, not after TTL expiry.
  if (!opts.fresh && cachedMovement && now - cachedMovement.loadedAt < CACHE_TTL_MS) {
    return cachedMovement.policy;
  }
  const read = await readJsonSettingDetailed<unknown>(MOVEMENT_POLICY_KEY);
  let policy: MovementPhiPolicy;
  if (!read.present) {
    policy = defaultMovementPhiPolicy();
  } else if (!read.ok) {
    policy = { mode: "block", ackMinRole: "admin" };
  } else {
    const parsed = parseMovementPolicy(read.value);
    policy = parsed ?? { mode: "block", ackMinRole: "admin" };
    if (!parsed) {
      // eslint-disable-next-line no-console
      console.error(
        `[phiPolicyStore] ${MOVEMENT_POLICY_KEY} holds an unrecognized shape — failing closed to block mode`,
      );
    }
  }
  cachedMovement = { loadedAt: now, policy };
  return policy;
}

export async function saveMovementPolicy(
  next: MovementPhiPolicy,
  updatedBy: string | null,
): Promise<void> {
  await storage.setAppSetting(
    MOVEMENT_POLICY_KEY,
    encryptSecret(JSON.stringify(next)),
    updatedBy,
  );
  invalidate();
}

// Test helpers
export function setPolicyForTest(p: PhiPolicy): void {
  cached = { loadedAt: Date.now(), policy: p };
}
export function resetPolicyForTest(): void {
  cached = null;
  cachedMovement = null;
}
export function setMovementPolicyForTest(p: MovementPhiPolicy): void {
  cachedMovement = { loadedAt: Date.now(), policy: p };
}
