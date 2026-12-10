/**
 * Task #492 — shared movement runtime: the poll-stamp-audit and
 * arrival-verification logic that BOTH the admin routes and the
 * server-side run follower execute.
 *
 * Extracted (not rewritten) from server/routes/fabricMovement.ts so the
 * follower records outcomes with exactly the semantics the routes proved:
 *  - Versioned CAS writes; `compute` re-runs against FRESH state, so
 *    across replicas at most one writer persists (and audits) a given
 *    status transition or verification verdict.
 *  - State first, audit second; audit appends are best-effort and a
 *    failed append degrades to a loud warning, never a lie.
 *  - Nothing is reported moved without Microsoft's job-instance id and a
 *    status read back from Microsoft's API.
 *
 * The route file re-exports the pieces it always exported; route tests
 * keep their module seams because this module imports the SAME specifiers
 * (../storage, ../audit/chain, ./fabricApi, ./fabricSqlCount, ./fabricMovementStore).
 */

import { storage } from "../storage";
import { LANDING_FACTS_VERSION_KEY } from "../storage/landingFactsVersion";
import { appendAuditLog } from "../audit/chain";
import type { ScopeContext } from "../middleware/scope";
import { buildLandingRequirements, type LandingItem } from "../routes/landingRequirements-pure";
import type { QvdRegistryEntry } from "@shared/schema";
import {
  compareLandedColumns,
  countMultipleOf,
  type MovementColumnCheck,
  type MovementLandingFacts,
  type MovementUnverifiableReason,
  type MovementVerificationRecord,
} from "@shared/fabricMovement";
import {
  getMovementConfig,
  getMovementCredential,
  getMovementItem,
  casPatchMovementState,
  type MovementItemState,
} from "./fabricMovementStore";
import { acquireFabricApiToken, getLakehouseSqlEndpoint } from "./fabricApi";
import {
  countFabricTableRows,
  describeFabricTableColumns,
  splitSuggestedTable,
} from "./fabricSqlCount";
import {
  assessLandingFreshness,
  type MovementFreshnessAssessment,
  type MovementFreshnessInput,
} from "@shared/movementFreshness";

export const TOKEN_TIMEOUT_MS = 15_000;

/** Bound on the arrival-verification COUNT_BIG(*) (token + connect + query). */
export const VERIFY_COUNT_TIMEOUT_MS = 30_000;

/** Who a movement mutation is attributed to (audit + state `updatedBy`). */
export interface MovementActor {
  userId: string | null;
  username: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * The server-side follower's audit identity: attributable, and impossible
 * to confuse with a signed-in admin.
 */
export const RUN_FOLLOWER_ACTOR: MovementActor = {
  userId: null,
  username: "fabric-run-follower",
  ipAddress: "server",
  userAgent: "vizshift-fabric-run-follower",
};

/** An admin-equivalent scope for system-context landing-facts reads. */
export const SYSTEM_SCOPE: ScopeContext = {
  role: "admin",
  departmentAllowlist: null,
  dataClassAllowlist: null,
};

/**
 * Movement audits are written AFTER the state they describe is
 * persisted, and platform-wide audit writes are best-effort. If the
 * append fails, the action still happened — return the truth plus a loud
 * warning instead of failing in a way that suggests it didn't.
 */
export async function appendMovementAudit(
  entry: Parameters<typeof appendAuditLog>[0],
): Promise<string | undefined> {
  try {
    await appendAuditLog(entry);
    return undefined;
  } catch (err) {
    console.error("[fabric-movement] audit append failed:", err);
    return "The action succeeded and its state is recorded, but writing the audit-log row failed — this event is missing from the audit trail.";
  }
}

// ─── Landing-facts join ─────────────────────────────────────────────────

const lc = (v: string | undefined | null) => (v ?? "").trim().toLowerCase();

/**
 * Match a registry mapping to at most ONE must-land row from the landing
 * spec by comparing identity fields. Zero or multiple matches yield null —
 * ambiguity persists as ambiguity (the artifact then says honestly that no
 * landing evidence was matched) instead of first-match guessing.
 */
export function matchLandingItem(
  entry: QvdRegistryEntry,
  landingOrder: LandingItem[],
): LandingItem | null {
  // LOCK-STEP (Task #504): this matcher reads ONLY `upstreamKind` plus
  // the upstreamConfig fields listed in `entryMatchSignature` below. If
  // a new entry field ever influences matching, add it to the signature
  // too, or the per-entry match memo will serve results computed from
  // the old field set.
  const cfg = entry.upstreamConfig ?? {};
  const kind = entry.upstreamKind;
  const matches = landingOrder.filter((item) => {
    if (item.kind !== kind) return false;
    switch (kind) {
      case "odbc":
        if (!cfg.dsn || lc(item.dsn) !== lc(cfg.dsn)) return false;
        // Table sharpens the match only when both sides recorded one.
        if (cfg.table && item.table) return lc(item.table) === lc(cfg.table);
        return true;
      case "oracle": {
        const cfgAnchor = cfg.tnsName ?? cfg.server;
        const itemAnchor = item.tnsName ?? item.server;
        if (!cfgAnchor || lc(itemAnchor) !== lc(cfgAnchor)) return false;
        return Boolean(cfg.table) && lc(item.table) === lc(cfg.table);
      }
      case "rest":
        // URLs are case-sensitive past the host (same rule the landing
        // spec applies); the landing row carries the URL in filePath.
        return Boolean(cfg.url) && (item.filePath ?? "").trim() === cfg.url!.trim();
      case "parquet":
      case "csv":
        return Boolean(cfg.filePath) && lc(item.filePath) === lc(cfg.filePath);
      default:
        // DB kinds: server + database anchor, schema/table sharpen.
        if (!cfg.server || !cfg.database) return false;
        if (lc(item.server) !== lc(cfg.server) || lc(item.database) !== lc(cfg.database)) {
          return false;
        }
        if (cfg.table && item.table) {
          if (lc(item.table) !== lc(cfg.table)) return false;
          if (cfg.schema && item.schema) return lc(item.schema) === lc(cfg.schema);
          return true;
        }
        return !cfg.table && !item.table;
    }
  });
  return matches.length === 1 ? matches[0] : null;
}

export function landingFactsFrom(item: LandingItem): MovementLandingFacts {
  const facts: MovementLandingFacts = {
    note:
      item.landingTarget?.note ??
      "Landing row matched, but the movement spec recorded no target-naming basis for it.",
  };
  if (item.landingTarget?.suggested) {
    facts.lakehouseTable = item.landingTarget.suggested;
    facts.basis = item.landingTarget.basis;
  }
  if (item.columnEvidence?.status === "from_qvd_header" && item.columnEvidence.columns) {
    facts.columns = item.columnEvidence.columns.map((c) => ({
      name: c.name,
      powerBiType: c.powerBiType,
    }));
    if (typeof item.columnEvidence.recordCount === "number") {
      facts.recordCount = item.columnEvidence.recordCount;
    }
  }
  if (
    item.refreshEvidence?.status === "qvd_copy_timestamp" &&
    item.refreshEvidence.qvdCopyTimestamp
  ) {
    facts.sourceCopyTimestamp = item.refreshEvidence.qvdCopyTimestamp;
  }
  if (item.refreshEvidence?.note) {
    facts.refreshNote = item.refreshEvidence.note;
  }
  return facts;
}

// ─── Landing-facts cache (Task #504) ────────────────────────────────────
//
// Building landing facts re-reads EVERY conversion job — on a large
// estate that made each snapshot GET (and the export / evidence-pack
// routes, and the follower's ~20 s poll refresh) progressively slower.
// The build is now memoized per scope and validated on EVERY read
// against the landing-facts version token in app_settings, which every
// input write bumps IN ITS OWN TRANSACTION (see
// server/storage/landingFactsVersion.ts for the full honesty contract
// and the bump-site list). Consequences:
//   - a cached serve is provably equivalent to a rescan: the token only
//     matches while no input row has changed since the memo was built;
//   - multi-replica safe: the token lives in the shared DB, so a write
//     on any replica invalidates every replica's next read;
//   - a memo entry can only ever be NEWER than its token label (a write
//     committing mid-build bumps the token and forces the next read to
//     rebuild) — never older, so freshness verdicts never summarize rows
//     newer than the facts;
//   - failures stay loud: a token-read or build failure rejects exactly
//     like the uncached read did, and callers keep their existing honest
//     degrade paths (snapshot → freshness null, never an assessment
//     against missing facts). The memo is never served on error.
// Action paths (arrival verification, the stale-scoped bulk run, fresh
// PHI decisions) pass `fresh: true` and never touch the memo — same
// posture as the PHI gate's own snapshot-only cache.

/** Options for landing-facts reads. */
export interface LandingFactsReadOptions {
  /**
   * True on ACTION paths: bypass the version-checked memo entirely and
   * rebuild from a direct rescan of the source rows. Read-only surfaces
   * leave it unset and may be served from the memo (validated against
   * the version token on every call).
   */
  fresh?: boolean;
}

/** Bound on distinct scope signatures memoized at once. Admin routes and
 * the follower share the single "unscoped" entry; scoped non-admin reads
 * (the export route) are rare and evict LRU beyond this cap. */
const LANDING_FACTS_CACHE_MAX_SCOPES = 8;

/** Distinguished token when no version row exists yet (pre-feature DB or
 * no tracked write since install). Any first bump replaces it. */
const LANDING_FACTS_TOKEN_ABSENT = "__absent__";

interface LandingOrderMemoEntry {
  versionToken: string;
  landingOrder: LandingItem[];
  /**
   * Per-entry match memo. `matchLandingItem` is pure over (the entry
   * fields named in `entryMatchSignature`, landingOrder), and this map
   * lives exactly as long as its landingOrder — discarded wholesale on
   * any token change — so a hit is the same result the matcher would
   * recompute. Keyed by entry id; the stored signature catches an entry
   * whose match-relevant fields changed under the same id (registry
   * edits don't bump the landing-facts token — they don't need to, the
   * changed field changes the signature instead). Bounded by registry
   * size. Without this, every read re-ran entries × landingOrder string
   * comparisons — the residual cost on large estates once the DB rescan
   * was gone.
   */
  matchByEntryId: Map<string, { sig: string; item: LandingItem | null }>;
}

const landingOrderMemo = new Map<string, LandingOrderMemoEntry>();
const landingOrderBuilds = new Map<string, Promise<LandingOrderMemoEntry>>();

/** See the LOCK-STEP note in `matchLandingItem`: every entry field the
 * matcher consults, and nothing else. */
function entryMatchSignature(entry: QvdRegistryEntry): string {
  const cfg = entry.upstreamConfig ?? {};
  return JSON.stringify([
    entry.upstreamKind,
    cfg.dsn ?? null,
    cfg.tnsName ?? null,
    cfg.server ?? null,
    cfg.database ?? null,
    cfg.schema ?? null,
    cfg.table ?? null,
    cfg.url ?? null,
    cfg.filePath ?? null,
  ]);
}

function matchLandingItemCached(
  memoEntry: LandingOrderMemoEntry,
  entry: QvdRegistryEntry,
): LandingItem | null {
  const sig = entryMatchSignature(entry);
  const hit = memoEntry.matchByEntryId.get(entry.id);
  if (hit && hit.sig === sig) return hit.item;
  const item = matchLandingItem(entry, memoEntry.landingOrder);
  memoEntry.matchByEntryId.set(entry.id, { sig, item });
  return item;
}

/** Test seam: forget every memoized landing-facts build. */
export function invalidateLandingFactsCache(): void {
  landingOrderMemo.clear();
  landingOrderBuilds.clear();
}

/**
 * Cache key for a scope. Admins (and the follower's SYSTEM_SCOPE) bypass
 * ABAC filtering entirely, so they share one "unscoped" entry. Non-admin
 * scopes key on exactly what the SQL predicate consumes — role + both
 * allowlists (see getConversionJobs; order-insensitive via sort).
 */
function scopeSignature(scope: ScopeContext): string {
  if (scope.role === "admin") return "unscoped";
  const dept = scope.departmentAllowlist;
  const dc = scope.dataClassAllowlist;
  return JSON.stringify([
    scope.role,
    dept === null ? null : [...dept].sort(),
    dc === null ? null : [...dc].sort(),
  ]);
}

async function currentLandingFactsToken(): Promise<string> {
  const row = await storage.getAppSetting(LANDING_FACTS_VERSION_KEY);
  return row?.value ?? LANDING_FACTS_TOKEN_ABSENT;
}

/** The uncached build — one full scan, identical for cached and fresh
 * paths so the two can never diverge in computation. */
async function buildLandingOrderForScope(scope: ScopeContext): Promise<LandingItem[]> {
  const jobs = await storage.getConversionJobs({ scope });
  const reviews = await storage.listQvdInventoryReviewFacts(jobs.map((j) => j.id));
  const lr = buildLandingRequirements(jobs, {
    inventoryReviews: new Map(reviews.map((r) => [r.jobId, { scriptSha256: r.scriptSha256 }])),
  });
  return lr.landingOrder;
}

/**
 * The landing spec's must-land rows for a scope: memo when the version
 * token still matches, rebuild otherwise. Concurrent misses for the same
 * (scope, token) share one build instead of stampeding. Fresh reads get
 * a transient entry that is never stored.
 */
async function landingMemoEntryForScope(
  scope: ScopeContext,
  opts?: LandingFactsReadOptions,
): Promise<LandingOrderMemoEntry> {
  if (opts?.fresh) {
    const landingOrder = await buildLandingOrderForScope(scope);
    return { versionToken: "", landingOrder, matchByEntryId: new Map() };
  }
  // Token FIRST, then the scan: if a write commits in between, the memo
  // holds facts NEWER than its token label and the next read (seeing the
  // bumped token) rebuilds — the honest direction. Reading in the other
  // order could label stale facts with a fresh token.
  const token = await currentLandingFactsToken();
  const sig = scopeSignature(scope);
  const hit = landingOrderMemo.get(sig);
  if (hit && hit.versionToken === token) {
    // Refresh LRU position (Map preserves insertion order).
    landingOrderMemo.delete(sig);
    landingOrderMemo.set(sig, hit);
    return hit;
  }
  const buildKey = `${sig}\u0001${token}`;
  const inflight = landingOrderBuilds.get(buildKey);
  if (inflight) return inflight;
  const build = (async () => {
    const landingOrder = await buildLandingOrderForScope(scope);
    const entry: LandingOrderMemoEntry = {
      versionToken: token,
      landingOrder,
      matchByEntryId: new Map(),
    };
    landingOrderMemo.delete(sig);
    landingOrderMemo.set(sig, entry);
    while (landingOrderMemo.size > LANDING_FACTS_CACHE_MAX_SCOPES) {
      const oldest = landingOrderMemo.keys().next().value;
      if (oldest === undefined) break;
      landingOrderMemo.delete(oldest);
    }
    return entry;
  })().finally(() => {
    landingOrderBuilds.delete(buildKey);
  });
  landingOrderBuilds.set(buildKey, build);
  return build;
}

/**
 * Landing facts for a set of registry entries, under an explicit scope
 * (routes pass the requester's scope; the follower passes SYSTEM_SCOPE).
 * Served from the version-validated memo unless `opts.fresh` — see the
 * cache contract above.
 */
export async function landingFactsForEntries(
  scope: ScopeContext,
  entries: QvdRegistryEntry[],
  opts?: LandingFactsReadOptions,
): Promise<Map<string, MovementLandingFacts>> {
  const memoEntry = await landingMemoEntryForScope(scope, opts);
  const map = new Map<string, MovementLandingFacts>();
  for (const entry of entries) {
    const item = matchLandingItemCached(memoEntry, entry);
    if (item) map.set(entry.id, landingFactsFrom(item));
  }
  return map;
}

/**
 * Task #500 — landing freshness for one mapping, from persisted facts
 * only. Cadence is passed null unconditionally today: no structured
 * refresh cadence exists anywhere in VizShift (the QMC scheduler import
 * is a separate, undone task), so verdicts stay stale-or-unknown until
 * real cadence evidence arrives. When that import lands, thread its
 * per-mapping cadence through here.
 */
export function assessFreshnessForMapping(
  state:
    | {
        lastRun?: { jobInstanceId: string; status: string };
        verification?: MovementFreshnessInput["verification"];
      }
    | null
    | undefined,
  facts: MovementLandingFacts | null | undefined,
  nowMs: number,
): MovementFreshnessAssessment | null {
  return assessLandingFreshness({
    lastRun: state?.lastRun
      ? { jobInstanceId: state.lastRun.jobInstanceId, status: state.lastRun.status }
      : null,
    verification: state?.verification ?? null,
    sourceCopyTimestamp: facts?.sourceCopyTimestamp ?? null,
    sourceRecordCount: typeof facts?.recordCount === "number" ? facts.recordCount : null,
    cadence: null,
    nowMs,
  });
}

// ─── Run-status poll stamping ───────────────────────────────────────────

/** The Microsoft-reported facts a successful getJobInstance poll carries. */
export interface PolledInstanceFacts {
  status: NonNullable<MovementItemState["lastRun"]>["status"];
  failureReason?: string;
  startTimeUtc?: string;
  endTimeUtc?: string;
  rootActivityId?: string;
}

export interface RunStatusTransition {
  instanceId: string;
  from: string;
  to: string;
  failureReason?: string;
}

export interface RunStatusPollOutcome {
  cas: Awaited<ReturnType<typeof casPatchMovementState>>;
  /** Non-null when THIS write persisted a status transition. */
  transition: RunStatusTransition | null;
  auditWarning?: string;
}

function stripFollowerStall(
  run: NonNullable<MovementItemState["lastRun"]>,
): NonNullable<MovementItemState["lastRun"]> {
  const copy = { ...run };
  delete (copy as Record<string, unknown>).followerStalledAt;
  delete (copy as Record<string, unknown>).followerStalledReason;
  return copy;
}

/**
 * Persist one run-status poll via versioned CAS and audit the status
 * TRANSITION at most once (a no-change poll never audits). The compute
 * re-checks the polled instance id against FRESH state on every attempt,
 * so a new run that races in is never stamped with this poll's result —
 * and across replicas at most one poller claims a given transition.
 *
 * A successful poll also clears any follower-stall marker: the truth
 * channel to Microsoft demonstrably works again.
 */
export async function applyRunStatusPoll(args: {
  mappingId: string;
  itemId: string;
  /** The lastRun.jobInstanceId this poll was issued for (null = none polled). */
  polledInstanceId: string | null;
  /** Microsoft's answer, when a run was polled successfully. */
  instance: PolledInstanceFacts | null;
  nowIso: string;
  actor: MovementActor;
  /** Extra fields folded into the SAME CAS write (e.g. binding verdict). */
  extraPatch?: Partial<MovementItemState>;
}): Promise<RunStatusPollOutcome> {
  const { mappingId, itemId, polledInstanceId, instance, nowIso, actor, extraPatch } = args;
  let transition: RunStatusTransition | null = null;
  const cas = await casPatchMovementState(
    mappingId,
    (cur) => {
      transition = null;
      const patch: Partial<MovementItemState> = { ...(extraPatch ?? {}) };
      if (instance && cur.lastRun && cur.lastRun.jobInstanceId === polledInstanceId) {
        if (instance.status !== cur.lastRun.status) {
          transition = {
            instanceId: cur.lastRun.jobInstanceId,
            from: cur.lastRun.status,
            to: instance.status,
            ...(instance.failureReason ? { failureReason: instance.failureReason } : {}),
          };
        }
        patch.lastRun = {
          ...stripFollowerStall(cur.lastRun),
          status: instance.status,
          refreshedAt: nowIso,
          ...(instance.failureReason ? { failureReason: instance.failureReason } : {}),
          // Microsoft-reported run facts (Task #491): the two timestamps
          // duration derives from, plus the correlation id a support
          // ticket would cite. Persisted verbatim.
          ...(instance.startTimeUtc ? { startTimeUtc: instance.startTimeUtc } : {}),
          ...(instance.endTimeUtc ? { endTimeUtc: instance.endTimeUtc } : {}),
          ...(instance.rootActivityId ? { rootActivityId: instance.rootActivityId } : {}),
        };
      }
      return Object.keys(patch).length > 0 ? patch : null;
    },
    actor.username,
  );
  if (!cas.ok) return { cas, transition: null };

  // State first, audit second — and ONLY when this write is the one that
  // persisted the transition. "Exactly once" is a concurrency guarantee;
  // the append itself is best-effort.
  let auditWarning: string | undefined;
  if (cas.written && transition !== null) {
    const t = transition as RunStatusTransition;
    auditWarning = await appendMovementAudit({
      jobId: null,
      userId: actor.userId,
      username: actor.username,
      action: "qvd_registry_changed",
      details: {
        op: "movement_run_status_changed",
        mappingId,
        itemId,
        jobInstanceId: t.instanceId,
        from: t.from,
        to: t.to,
        ...(t.failureReason ? { failureReason: t.failureReason } : {}),
      },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }
  return { cas, transition, ...(auditWarning ? { auditWarning } : {}) };
}

// ─── Arrival verification ───────────────────────────────────────────────

export type ArrivalVerificationOutcome =
  | {
      kind: "blocked";
      /** HTTP status the route maps this to (404 unknown mapping, 409 precondition, 502 upstream). */
      status: 404 | 409 | 502;
      error: string;
    }
  | {
      kind: "computed";
      record: MovementVerificationRecord;
      itemId: string;
      cas: Awaited<ReturnType<typeof casPatchMovementState>>;
      /** True when the verdict was persisted while its run was still lastRun. */
      stamped: boolean;
      stateWarning?: string;
      auditWarning?: string;
    };

/**
 * Arrival verification (Task #491): after a run reports Completed, count
 * rows in the landing spec's SUGGESTED destination table over the
 * lakehouse SQL analytics endpoint and compare against the converted QVD
 * copy's header count.
 *
 * Task #506 extends the same call with a landed-column comparison: when
 * the count succeeded, the landed table's INFORMATION_SCHEMA columns are
 * compared against the converted copy's header mapping. A column
 * `mismatch` makes the whole verdict `mismatch` even when counts matched;
 * a failed/impossible column read records a NAMED not-checked reason and
 * leaves the count's verdict exactly as earned — never degraded, never
 * silently passed. An exact-multiple count is surfaced as an append
 * HYPOTHESIS (derived, not persisted; VizShift cannot read the bound
 * write mode).
 *
 * Verdict vocabulary (persisted with the item state, keyed to the exact
 * job instance): verified / mismatch / unverifiable + reason code.
 * Mapping-level missing facts persist as honest `unverifiable` verdicts —
 * they are answers, not errors. Transport-level refusals also persist,
 * with the raw driver text kept admin-side only (columnCheck.reasonDetail
 * follows the same boundary).
 *
 * CAS rule: the verdict is stamped ONLY while the verified run is still
 * this item's lastRun — if a newer run raced in, the verdict is returned
 * but NOT recorded (stateWarning says so). Audit lands exactly once, only
 * when this call's CAS write persisted the verdict.
 */
export async function verifyArrivalForMapping(args: {
  mappingId: string;
  actor: MovementActor;
  scope: ScopeContext;
}): Promise<ArrivalVerificationOutcome> {
  const { mappingId, actor, scope } = args;
  const item = await getMovementItem(mappingId);
  if (!item || !item.state?.itemId) {
    return {
      kind: "blocked",
      status: 409,
      error: item?.pendingClaim
        ? "The Copy job item for this mapping is still being created — refresh in a moment"
        : "No Copy job item exists for this mapping — create it first",
    };
  }
  const itemState = item.state;
  const run = itemState.lastRun;
  if (!run || run.status !== "Completed") {
    return {
      kind: "blocked",
      status: 409,
      error: run
        ? `Only a Completed run can be verified — the last recorded run is ${run.status}. Refresh the run status first.`
        : "This mapping has no recorded run — run the Copy job first",
    };
  }
  const config = await getMovementConfig();
  if (!config?.workspaceId) {
    return { kind: "blocked", status: 409, error: "No Fabric workspace is configured for movement" };
  }
  const credential = await getMovementCredential();
  if (!credential.present || !credential.credential) {
    return { kind: "blocked", status: 409, error: "No usable movement credential stored" };
  }

  const entries = await storage.listQvdRegistry();
  const entry = entries.find((e) => e.id === mappingId);
  if (!entry) return { kind: "blocked", status: 404, error: "Unknown mapping" };
  // Action path: the facts chosen here become a PERSISTED verification
  // verdict (destination + expected count), so they are re-read fresh at
  // action time, never from the memo (Task #504).
  const landing = await landingFactsForEntries(scope, [entry], { fresh: true });
  const facts = landing.get(entry.id) ?? null;

  const checkedAt = new Date().toISOString();
  const base = { jobInstanceId: run.jobInstanceId, checkedAt };
  const unverifiable = (
    reason: MovementUnverifiableReason,
    extra: Partial<MovementVerificationRecord> = {},
  ): MovementVerificationRecord => ({
    verdict: "unverifiable",
    ...base,
    reason,
    ...extra,
  });

  const suggested = facts?.lakehouseTable;
  const expected = typeof facts?.recordCount === "number" ? facts.recordCount : null;
  let record: MovementVerificationRecord;
  if (!config.lakehouseId) {
    record = unverifiable("no_lakehouse_configured");
  } else if (!suggested) {
    record = unverifiable("no_destination_suggestion");
  } else if (expected === null) {
    record = unverifiable("no_expected_count");
  } else {
    // Live checks: API-scope token for the lakehouse lookup, then a
    // SQL-scope token inside countFabricTableRows for the TDS query
    // (different Entra audiences — one token cannot serve both).
    const token = await acquireFabricApiToken(credential.credential, TOKEN_TIMEOUT_MS);
    if ("error" in token) return { kind: "blocked", status: 502, error: token.error };
    const ep = await getLakehouseSqlEndpoint({
      token: token.token,
      workspaceId: config.workspaceId,
      lakehouseId: config.lakehouseId,
    });
    if (!ep.ok) {
      record = unverifiable("sql_endpoint_unavailable", { reasonDetail: ep.error });
    } else {
      const { schema, table } = splitSuggestedTable(suggested);
      const destinationTable = `${schema}.${table}`;
      const common = {
        destinationTable,
        destinationBasis: "landing_suggestion" as const,
        expectedRows: expected,
        expectedBasis: "qvd_header" as const,
      };
      const count = await countFabricTableRows({
        host: ep.endpoint.host,
        database: ep.endpoint.database,
        schema,
        table,
        credential: credential.credential,
        timeoutMs: VERIFY_COUNT_TIMEOUT_MS,
      });
      if (!count.ok) {
        const reason: MovementUnverifiableReason =
          count.kind === "signin"
            ? "sql_signin_failed"
            : count.kind === "table_not_found"
              ? "table_not_found"
              : "query_failed";
        record = unverifiable(reason, { ...common, reasonDetail: count.error });
      } else {
        // Task #506 — column comparison rides the SAME endpoint/credential
        // the count just used. Its failure NEVER degrades the count's
        // verdict; only a proven column mismatch flips verified→mismatch.
        const expectedColumns = facts?.columns ?? [];
        let columnCheck: MovementColumnCheck;
        if (expectedColumns.length === 0) {
          // Defensive: on today's evidence path an expected count implies
          // header columns, but the honest reason exists in case a future
          // facts source decouples them.
          columnCheck = { status: "not_checked", reason: "no_column_facts" };
        } else {
          const landed = await describeFabricTableColumns({
            host: ep.endpoint.host,
            database: ep.endpoint.database,
            schema,
            table,
            credential: credential.credential,
            timeoutMs: VERIFY_COUNT_TIMEOUT_MS,
          });
          columnCheck = landed.ok
            ? compareLandedColumns(expectedColumns, landed.columns)
            : { status: "not_checked", reason: "columns_query_failed", reasonDetail: landed.error };
        }
        record = {
          verdict:
            count.rows === expected && columnCheck.status !== "mismatch"
              ? "verified"
              : "mismatch",
          ...base,
          ...common,
          countedRows: count.rows,
          columnCheck,
        };
      }
    }
  }

  // CAS: stamp the verdict ONLY while the run it describes is still this
  // item's lastRun (Completed is terminal, so only a NEWER run can
  // displace it). `stamped` is recomputed on every CAS attempt against
  // fresh state, same discipline as the status poll.
  let stamped: boolean = false;
  const cas = await casPatchMovementState(
    mappingId,
    (cur) => {
      stamped = false;
      if (!cur.lastRun || cur.lastRun.jobInstanceId !== run.jobInstanceId) return null;
      stamped = true;
      return { verification: record };
    },
    actor.username,
  );

  let stateWarning: string | undefined;
  if (!cas.ok) {
    stateWarning =
      cas.reason === "not_found"
        ? "The Copy job item record disappeared while verifying — the verdict below was computed but NOT recorded"
        : "The movement state kept changing while verifying — the verdict below was computed but NOT recorded; try again";
  } else if (!stamped) {
    stateWarning = `A newer run replaced ${run.jobInstanceId} while verifying — the verdict below describes the older run and was NOT recorded`;
  }

  // Audit exactly once: only the caller whose CAS write persisted the
  // verdict appends. Details carry the structured facts — never
  // reasonDetail (raw driver text stays off the audit/export surface).
  let auditWarning: string | undefined;
  if (cas.ok && cas.written && stamped) {
    auditWarning = await appendMovementAudit({
      jobId: null,
      userId: actor.userId,
      username: actor.username,
      action: "qvd_registry_changed",
      details: {
        op: "movement_verification_recorded",
        mappingId,
        itemId: itemState.itemId,
        jobInstanceId: run.jobInstanceId,
        verdict: record.verdict,
        ...(record.reason ? { reason: record.reason } : {}),
        ...(record.destinationTable ? { destinationTable: record.destinationTable } : {}),
        ...(typeof record.countedRows === "number" ? { countedRows: record.countedRows } : {}),
        ...(typeof record.expectedRows === "number" ? { expectedRows: record.expectedRows } : {}),
        // Task #506 — structured column/multiple facts only (counts and
        // codes; raw driver text stays off the audit surface).
        ...(record.columnCheck ? { columnsStatus: record.columnCheck.status } : {}),
        ...(record.columnCheck?.reason ? { columnsReason: record.columnCheck.reason } : {}),
        ...(countMultipleOf(record) !== null ? { countMultiple: countMultipleOf(record) } : {}),
      },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }

  return {
    kind: "computed",
    record,
    itemId: itemState.itemId,
    cas,
    stamped,
    ...(stateWarning ? { stateWarning } : {}),
    ...(auditWarning ? { auditWarning } : {}),
  };
}
