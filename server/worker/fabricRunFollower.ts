/**
 * Task #492 — server-side Fabric run follower.
 *
 * The Data Movement page follows an in-flight Copy job run only while a
 * browser tab is open. This follower lives in the API server and polls
 * Microsoft for every in-flight run on a timer, so terminal outcomes are
 * stamped (and arrival verification fires) even when nobody's watching —
 * kick off the estate, close the laptop, come back to recorded results.
 *
 * Honesty + concurrency contract (all inherited from the shared runtime):
 *  - Statuses come ONLY from Microsoft's job API; the follower never
 *    infers or ages a status locally.
 *  - Stamping goes through the same versioned-CAS path as the routes, so
 *    across replicas at most one poller persists (and audits) a given
 *    transition — no leader election needed, the database arbitrates.
 *  - A staleness gate (skip runs heard from recently) keeps the follower
 *    from duplicating the browser's 20-second auto-follow polls and keeps
 *    two replicas from double-polling every run each tick.
 *  - The follower STOPS HONESTLY: after several consecutive poll failures
 *    for a run it stamps a visible follower-stalled marker on the state
 *    row, audits it, and leaves that run alone until someone else (page
 *    poll, manual refresh, another replica) demonstrably hears from
 *    Microsoft again. Silence is never disguised as coverage.
 *  - Completed runs whose arrival verification never landed (token blip,
 *    crash after the Completed stamp, replica death) are re-found every
 *    tick and retried under a durable CAS-claimed attempt marker — one
 *    replica per retry gap; the verdict write + audit stay exactly-once
 *    inside the shared verification path.
 *
 * Ops: lives in the API process (always running; the external worker is
 * optional). Opt out with FABRIC_RUN_FOLLOWER=off; tune the cadence with
 * FABRIC_RUN_FOLLOWER_INTERVAL_MS / FABRIC_RUN_FOLLOWER_INITIAL_DELAY_MS.
 */

import {
  getMovementConfig,
  getMovementCredential,
  getMovementState,
  casPatchMovementState,
  type MovementItemState,
} from "../services/fabricMovementStore";
import { getCachedFabricApiToken } from "../services/fabricTokenCache";
import { getJobInstance } from "../services/fabricApi";
import {
  TOKEN_TIMEOUT_MS,
  RUN_FOLLOWER_ACTOR,
  SYSTEM_SCOPE,
  appendMovementAudit,
  applyRunStatusPoll,
  verifyArrivalForMapping,
} from "../services/fabricMovementRuntime";
import { log } from "../index";

/** Statuses the follower keeps polling (same set the client auto-follows). */
export const FOLLOWER_ACTIVE_STATUSES = new Set(["NotStarted", "InProgress"]);

/** Consecutive poll failures for one run before the follower stalls it. */
export const FOLLOWER_GIVE_UP_AFTER = 5;

/** Per-tick cap on Microsoft polls — a whole-estate kick stays bounded. */
export const FOLLOWER_MAX_POLLS_PER_TICK = 25;

/** Don't re-poll a run heard from (by anyone) within this window. */
export const FOLLOWER_MIN_POLL_GAP_MS = 20_000;

/**
 * Minimum gap between arrival-verification recovery attempts for one
 * Completed-but-unverified run. The claim is a durable marker on the
 * state row, so the gap holds across restarts and replicas.
 */
export const FOLLOWER_VERIFY_RETRY_GAP_MS = 60_000;

/** Cap on the persisted stall reason (state row + page display). */
const STALL_REASON_MAX = 300;

export interface FollowerDeps {
  getMovementConfig: typeof getMovementConfig;
  getMovementCredential: typeof getMovementCredential;
  getMovementState: typeof getMovementState;
  casPatch: typeof casPatchMovementState;
  getToken: typeof getCachedFabricApiToken;
  getJobInstance: typeof getJobInstance;
  applyPoll: typeof applyRunStatusPoll;
  verifyArrival: typeof verifyArrivalForMapping;
  appendAudit: typeof appendMovementAudit;
  now: () => number;
  minGapMs: number;
  verifyRetryGapMs: number;
  maxPollsPerTick: number;
  giveUpAfter: number;
  logger: (msg: string, level?: "info" | "warn" | "error") => void;
}

export interface FollowerTickReport {
  /** False when live movement is off / credential unusable (tick did nothing). */
  enabled: boolean;
  disabledReason?: string;
  /** In-flight runs found in state. */
  considered: number;
  /** Microsoft polls actually issued this tick. */
  polled: number;
  /** Skipped: someone (page/replica) heard from Microsoft recently. */
  skippedFresh: number;
  /** Skipped: stalled earlier and nobody has heard from Microsoft since. */
  skippedStalled: number;
  /** Status transitions THIS tick persisted (and audited). */
  transitions: number;
  /** Arrival verifications (transition-triggered or recovery) that reached a verdict. */
  verified: number;
  /** Verification attempts that were blocked or threw. */
  verifyFailures: number;
  /** Completed-but-unverified runs this tick claimed for verification recovery. */
  verifyRecoveries: number;
  /** Polls that failed this tick. */
  pollFailures: number;
  /** Runs newly stalled this tick. */
  stalledNow: number;
  /** True when the per-tick poll cap cut the pass short. */
  capped: boolean;
  /** Set when the shared token acquisition failed (aborts the pass). */
  tokenError?: string;
}

/**
 * Consecutive-failure counts and stall timestamps, keyed
 * `mappingId:jobInstanceId`. In-process by design: a replica restart
 * resets the budget (harmless — worst case a few extra polls), while the
 * durable "we gave up" fact lives on the state row + audit trail.
 */
const failureCounts = new Map<string, number>();
const stalledAt = new Map<string, number>();

/** Test hook. */
export function resetFollowerMemory(): void {
  failureCounts.clear();
  stalledAt.clear();
}

function defaultDeps(): FollowerDeps {
  return {
    getMovementConfig,
    getMovementCredential,
    getMovementState,
    casPatch: casPatchMovementState,
    getToken: getCachedFabricApiToken,
    getJobInstance,
    applyPoll: applyRunStatusPoll,
    verifyArrival: verifyArrivalForMapping,
    appendAudit: appendMovementAudit,
    now: () => Date.now(),
    minGapMs: FOLLOWER_MIN_POLL_GAP_MS,
    verifyRetryGapMs: FOLLOWER_VERIFY_RETRY_GAP_MS,
    maxPollsPerTick: FOLLOWER_MAX_POLLS_PER_TICK,
    giveUpAfter: FOLLOWER_GIVE_UP_AFTER,
    logger: (m, l) => log(m, l ?? "info"),
  };
}

function epochMs(iso: string | undefined): number {
  if (!iso) return 0;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
}

/** When anyone last heard from Microsoft about this run. */
function lastHeardMs(run: NonNullable<MovementItemState["lastRun"]>): number {
  return Math.max(epochMs(run.refreshedAt), epochMs(run.startedAt));
}

/**
 * One follower pass. Exported for tests and for anyone who wants to run
 * the follower from an external scheduler instead of the built-in loop.
 */
export async function followFabricRunsOnce(
  overrides: Partial<FollowerDeps> = {},
): Promise<FollowerTickReport> {
  const deps: FollowerDeps = { ...defaultDeps(), ...overrides };
  const report: FollowerTickReport = {
    enabled: true,
    considered: 0,
    polled: 0,
    skippedFresh: 0,
    skippedStalled: 0,
    transitions: 0,
    verified: 0,
    verifyFailures: 0,
    verifyRecoveries: 0,
    pollFailures: 0,
    stalledNow: 0,
    capped: false,
  };

  const config = await deps.getMovementConfig();
  if (!config?.enabled) {
    return { ...report, enabled: false, disabledReason: "live movement is not enabled" };
  }
  const credential = await deps.getMovementCredential();
  if (!credential.present || !credential.credential) {
    return { ...report, enabled: false, disabledReason: "no usable movement credential" };
  }

  const state = await deps.getMovementState();
  const active = Object.entries(state)
    .filter(
      ([, s]) =>
        Boolean(s.itemId) && Boolean(s.lastRun) && FOLLOWER_ACTIVE_STATUSES.has(s.lastRun!.status),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  report.considered = active.length;

  const nowMs = deps.now();
  let token: string | null = null;

  for (const [mappingId, itemState] of active) {
    const run = itemState.lastRun!;
    const key = `${mappingId}:${run.jobInstanceId}`;

    // Stalled runs stay untouched until someone ELSE demonstrably heard
    // from Microsoft after the stall — then the failure budget resets.
    // The durable marker on the state row is the source of truth: it
    // survives restarts and is visible on every replica. The in-process
    // map only bridges the moment between giving up and that CAS write
    // landing. (A successful poll strips the marker — applyRunStatusPoll
    // — so resumption after recovery is automatic.)
    const stallStamp = Math.max(stalledAt.get(key) ?? 0, epochMs(run.followerStalledAt));
    if (stallStamp > 0) {
      if (lastHeardMs(run) > stallStamp) {
        stalledAt.delete(key);
        failureCounts.delete(key);
      } else {
        report.skippedStalled += 1;
        continue;
      }
    }

    // Staleness gate: the run was heard from recently (browser follow,
    // manual refresh, another replica) — polling again adds nothing.
    if (nowMs - lastHeardMs(run) < deps.minGapMs) {
      report.skippedFresh += 1;
      continue;
    }

    if (report.polled >= deps.maxPollsPerTick) {
      report.capped = true;
      break;
    }

    if (token === null) {
      const t = await deps.getToken(credential.credential, TOKEN_TIMEOUT_MS);
      if ("error" in t) {
        // Credential-level failure — no per-run counters (nothing is
        // wrong with the runs); the next tick retries.
        report.tokenError = t.error;
        deps.logger(`Fabric run follower: token acquisition failed — ${t.error}`, "error");
        return report;
      }
      token = t.token;
    }

    report.polled += 1;
    const poll = await deps.getJobInstance({
      token,
      workspaceId: itemState.workspaceId,
      itemId: itemState.itemId,
      jobInstanceId: run.jobInstanceId,
    });

    if (!poll.ok) {
      report.pollFailures += 1;
      const failures = (failureCounts.get(key) ?? 0) + 1;
      failureCounts.set(key, failures);
      if (failures < deps.giveUpAfter) {
        deps.logger(
          `Fabric run follower: poll failed for ${mappingId} (${failures}/${deps.giveUpAfter}) — ${poll.error}`,
          "warn",
        );
        continue;
      }
      // Give up honestly: stamp a visible stall marker (CAS — only while
      // this exact run is still the active lastRun and not already
      // stalled), audit it, and stop polling this run until someone else
      // hears from Microsoft.
      const nowIso = new Date(deps.now()).toISOString();
      const reason = poll.error.slice(0, STALL_REASON_MAX);
      const cas = await deps.casPatch(
        mappingId,
        (cur) => {
          if (!cur.lastRun || cur.lastRun.jobInstanceId !== run.jobInstanceId) return null;
          if (!FOLLOWER_ACTIVE_STATUSES.has(cur.lastRun.status)) return null;
          if (cur.lastRun.followerStalledAt) return null;
          return {
            lastRun: {
              ...cur.lastRun,
              followerStalledAt: nowIso,
              followerStalledReason: reason,
            },
          };
        },
        RUN_FOLLOWER_ACTOR.username,
      );
      if (cas.ok && cas.written) {
        await deps.appendAudit({
          jobId: null,
          userId: RUN_FOLLOWER_ACTOR.userId,
          username: RUN_FOLLOWER_ACTOR.username,
          action: "qvd_registry_changed",
          details: {
            op: "movement_follower_stalled",
            mappingId,
            itemId: itemState.itemId,
            jobInstanceId: run.jobInstanceId,
            consecutiveFailures: failures,
            reason,
          },
          ipAddress: RUN_FOLLOWER_ACTOR.ipAddress,
          userAgent: RUN_FOLLOWER_ACTOR.userAgent,
        });
        // Count a stall only when THIS replica's CAS write landed — a
        // lost race means another replica (or a newer run) already owns
        // the outcome and reporting it again here would double-count.
        report.stalledNow += 1;
      }
      stalledAt.set(key, deps.now());
      failureCounts.delete(key);
      deps.logger(
        `Fabric run follower: gave up on ${mappingId} run ${run.jobInstanceId} after ${failures} consecutive poll failures — ${reason}`,
        "error",
      );
      continue;
    }

    failureCounts.delete(key);
    const outcome = await deps.applyPoll({
      mappingId,
      itemId: itemState.itemId,
      polledInstanceId: run.jobInstanceId,
      instance: poll.instance,
      nowIso: new Date(deps.now()).toISOString(),
      actor: RUN_FOLLOWER_ACTOR,
    });
    if (!outcome.cas.ok || !outcome.cas.written || !outcome.transition) continue;

    report.transitions += 1;
    deps.logger(
      `Fabric run follower: ${mappingId} run ${outcome.transition.instanceId} ${outcome.transition.from} → ${outcome.transition.to}`,
      "info",
    );

    // Only the poller whose CAS write persisted the Completed transition
    // triggers verification — exactly-once across replicas by the same
    // argument as the transition audit.
    if (outcome.transition.to === "Completed") {
      try {
        const v = await deps.verifyArrival({
          mappingId,
          actor: RUN_FOLLOWER_ACTOR,
          scope: SYSTEM_SCOPE,
        });
        if (v.kind === "computed") {
          report.verified += 1;
          deps.logger(
            `Fabric run follower: arrival verification for ${mappingId} → ${v.record.verdict}`,
            v.record.verdict === "mismatch" ? "warn" : "info",
          );
        } else {
          report.verifyFailures += 1;
          deps.logger(
            `Fabric run follower: arrival verification for ${mappingId} blocked — ${v.error}`,
            "warn",
          );
        }
      } catch (err) {
        report.verifyFailures += 1;
        deps.logger(
          `Fabric run follower: arrival verification for ${mappingId} threw — ${(err as Error).message}`,
          "error",
        );
      }
    }
  }

  // ── Verification recovery: Completed runs missing their verdict ──────
  // The transition path above verifies immediately, but that attempt can
  // be lost: a token blip, a crash between the Completed stamp and the
  // verdict, a replica dying mid-verify. Without recovery such a run
  // stays "Completed, never checked" forever — the eligibility filter
  // above only admits ACTIVE runs. Re-find those runs each tick and
  // retry. A durable CAS-claimed attempt marker makes the retry safe:
  // one replica wins each attempt, a claimed-but-unfinished attempt is
  // retried only after the gap, and the verdict write + audit are
  // already exactly-once inside the shared verification path.
  const needsVerdict = Object.entries(state)
    .filter(
      ([, s]) =>
        Boolean(s.itemId) &&
        s.lastRun?.status === "Completed" &&
        (!s.verification || s.verification.jobInstanceId !== s.lastRun.jobInstanceId),
    )
    .sort(([a], [b]) => a.localeCompare(b));

  for (const [mappingId, itemState] of needsVerdict) {
    const run = itemState.lastRun!;
    // Verification hits Microsoft too (API + SQL endpoint) — share the
    // per-tick external-call budget with the status polls.
    if (report.polled + report.verifyRecoveries >= deps.maxPollsPerTick) {
      report.capped = true;
      break;
    }
    const claim = await deps.casPatch(
      mappingId,
      (cur) => {
        if (!cur.lastRun || cur.lastRun.jobInstanceId !== run.jobInstanceId) return null;
        if (cur.lastRun.status !== "Completed") return null;
        if (cur.verification && cur.verification.jobInstanceId === cur.lastRun.jobInstanceId) {
          return null;
        }
        const lastAttempt = epochMs(cur.lastRun.followerVerifyAttemptAt);
        if (lastAttempt > 0 && deps.now() - lastAttempt < deps.verifyRetryGapMs) return null;
        return {
          lastRun: {
            ...cur.lastRun,
            followerVerifyAttemptAt: new Date(deps.now()).toISOString(),
          },
        };
      },
      RUN_FOLLOWER_ACTOR.username,
    );
    // Only the replica whose claim landed verifies — a lost race means
    // another replica owns this attempt, or the verdict just arrived.
    if (!claim.ok || !claim.written) continue;

    report.verifyRecoveries += 1;
    try {
      const v = await deps.verifyArrival({
        mappingId,
        actor: RUN_FOLLOWER_ACTOR,
        scope: SYSTEM_SCOPE,
      });
      if (v.kind === "computed") {
        report.verified += 1;
        deps.logger(
          `Fabric run follower: recovered arrival verification for ${mappingId} run ${run.jobInstanceId} → ${v.record.verdict}`,
          v.record.verdict === "mismatch" ? "warn" : "info",
        );
      } else {
        report.verifyFailures += 1;
        deps.logger(
          `Fabric run follower: recovery verification for ${mappingId} blocked — ${v.error}`,
          "warn",
        );
      }
    } catch (err) {
      report.verifyFailures += 1;
      deps.logger(
        `Fabric run follower: recovery verification for ${mappingId} threw — ${(err as Error).message}`,
        "error",
      );
    }
  }

  return report;
}

// ─── Scheduler loop (same operational shape as registryDriftScheduler) ──

export interface FollowerSchedulerOptions {
  intervalMs?: number;
  initialDelayMs?: number;
  runner?: () => Promise<FollowerTickReport>;
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  logger?: (msg: string, level?: "info" | "warn" | "error") => void;
}

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_INITIAL_DELAY_MS = 15_000;

/**
 * Start the follower loop. Returns a stop function; calling it twice is
 * a no-op. The loop never throws — a failed tick logs and reschedules.
 */
export function startFabricRunFollower(opts: FollowerSchedulerOptions = {}): () => void {
  const intervalMs = Math.max(
    5_000,
    opts.intervalMs ??
      envInt(process.env.FABRIC_RUN_FOLLOWER_INTERVAL_MS, DEFAULT_INTERVAL_MS),
  );
  const initialDelayMs = Math.max(
    0,
    opts.initialDelayMs ??
      envInt(process.env.FABRIC_RUN_FOLLOWER_INITIAL_DELAY_MS, DEFAULT_INITIAL_DELAY_MS),
  );
  const setTimer = opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const logFn = opts.logger ?? ((m, l) => log(m, l ?? "info"));
  const runner = opts.runner ?? (() => followFabricRunsOnce());

  let stopped = false;
  let handle: unknown = null;

  const tick = async () => {
    if (stopped) return;
    try {
      const r = await runner();
      // Log only when the tick did something — this fires every ~30s.
      if (r.polled > 0 || r.pollFailures > 0 || r.stalledNow > 0 || r.verifyRecoveries > 0 || r.capped) {
        logFn(
          `Fabric run follower: ${r.polled} polled, ${r.transitions} transition(s), ${r.verified} verified, ${r.pollFailures} failure(s)${r.capped ? " (tick capped)" : ""}`,
          r.pollFailures > 0 ? "warn" : "info",
        );
      }
    } catch (err) {
      logFn(`Fabric run follower tick failed: ${(err as Error).message}`, "error");
    }
    if (stopped) return;
    handle = setTimer(tick, intervalMs);
  };

  logFn(
    `Fabric run follower started (initialDelay=${initialDelayMs}ms, interval=${intervalMs}ms)`,
    "info",
  );
  handle = setTimer(tick, initialDelayMs);

  return () => {
    if (stopped) return;
    stopped = true;
    if (handle != null) {
      try {
        clearTimer(handle);
      } catch {
        /* ignore */
      }
      handle = null;
    }
  };
}

/** Parse a tuning knob from an env value (static reads only — see secrets guard). */
function envInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
