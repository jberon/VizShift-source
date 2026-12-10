/**
 * Task #129 — sidecar fail-closed mode.
 *
 * Single source of truth for the `SIDECAR_FAIL_CLOSED` env switch
 * + the "fleet down" predicate the worker consults before flipping a
 * conversion to `completed` vs `completed_unverified`.
 *
 * Defaults:
 *   - production:    fail-closed = ON  (true)
 *   - dev / test:    fail-closed = OFF (false)
 *
 * Override with `SIDECAR_FAIL_CLOSED=true|false|1|0|yes|no` (case-
 * insensitive). The same parser is used for OPT-IN fail-open during
 * the 60-day pilot window — operators flip `SIDECAR_FAIL_CLOSED=false`
 * in their values overlay and the worker reverts to the legacy
 * "always mark `completed`" behavior. (The pilot orchestration task is
 * tracked separately downstream.)
 *
 * Threshold: a fleet is "down" when it is enabled (its service token
 * is set on the server) AND its most recent successful claim is older
 * than `SIDECAR_FLEET_DOWN_MS` (default 5 min, env-tunable). Mirrors
 * the Prometheus alert window in `deploy/prometheus/alerts.yml` so
 * the metric and the worker's gating decision can never disagree.
 */

import type {
  SidecarQueueSnapshot,
  SidecarStatusSnapshot,
} from "../storage/sidecarStatus";

/** 5 minutes — matches the Prometheus alert window. */
export const SIDECAR_FLEET_DOWN_MS_DEFAULT = 5 * 60 * 1000;

const TRUE_TOKENS = new Set(["1", "true", "yes", "on"]);
const FALSE_TOKENS = new Set(["0", "false", "no", "off"]);

/** Parse a tri-state env switch. Returns `null` for unset / garbage. */
export function parseBoolEnv(raw: string | undefined): boolean | null {
  if (raw == null) return null;
  const t = raw.trim().toLowerCase();
  if (t === "") return null;
  if (TRUE_TOKENS.has(t)) return true;
  if (FALSE_TOKENS.has(t)) return false;
  return null;
}

export interface SidecarFailCloseConfig {
  /** Whether the worker should fail-closed on sidecar fleet down. */
  failClosed: boolean;
  /** Threshold (ms) past which a fleet is considered "down". */
  downThresholdMs: number;
}

/**
 * Resolve the active fail-close configuration from env, with the
 * production-on / dev-off default. Pure: reads `process.env` only at
 * call time, so tests can flip without a module reload.
 */
export function resolveSidecarFailCloseConfig(
  env: NodeJS.ProcessEnv = process.env,
): SidecarFailCloseConfig {
  const explicit = parseBoolEnv(env.SIDECAR_FAIL_CLOSED);
  const isProd = (env.NODE_ENV ?? "development") === "production";
  const failClosed = explicit ?? isProd;
  const overrideMs = Number(env.SIDECAR_FLEET_DOWN_MS);
  const downThresholdMs =
    Number.isFinite(overrideMs) && overrideMs > 0
      ? overrideMs
      : SIDECAR_FLEET_DOWN_MS_DEFAULT;
  return { failClosed, downThresholdMs };
}

/** Convenience for callers that only care about the boolean. */
export function isSidecarFailClosed(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveSidecarFailCloseConfig(env).failClosed;
}

/**
 * Predicate: is a single sidecar fleet currently DOWN — *worker view*?
 *
 * Used by the worker at conversion completion time to decide between
 * `completed` and `completed_unverified`. At that moment the worker is
 * about to enqueue a sidecar row for the just-finished conversion, so
 * we MUST treat staleness as DOWN even when the queue is currently
 * empty — otherwise the very first conversion after an outage starts
 * would be silently stamped `completed`.
 *
 * A fleet is DOWN (worker view) when:
 *   - it is enabled (SERVICE_TOKEN env is set), AND
 *   - either:
 *       a) `lastClaimAt` is non-null and older than the threshold, OR
 *       b) `lastClaimAt` is null AND there is pending work older than
 *          the threshold (covers freshly-installed-but-broken).
 *
 * Disabled fleets are never DOWN (returns false) so Linux-only
 * deployments without sidecars are unaffected.
 */
export function computeFleetDown(
  fleet: Pick<
    SidecarQueueSnapshot,
    "enabled" | "lastClaimAt" | "queueDepth" | "oldestPendingAgeMs"
  >,
  thresholdMs: number,
  now: number = Date.now(),
): boolean {
  if (!fleet.enabled) return false;
  if (fleet.lastClaimAt !== null) {
    return now - fleet.lastClaimAt.getTime() > thresholdMs;
  }
  if (
    fleet.queueDepth > 0 &&
    fleet.oldestPendingAgeMs !== null &&
    fleet.oldestPendingAgeMs > thresholdMs
  ) {
    return true;
  }
  return false;
}

/**
 * Deprecated alias retained for callers that explicitly want
 * "alert-view" semantics. Currently identical to `computeFleetDown`
 * — the Prometheus gauge and the worker decision share the same
 * heartbeat-staleness predicate so they can never disagree. If a
 * deployment needs backlog-gated alert noise suppression, do it in
 * the Prometheus alert expression itself, not here.
 */
export const computeFleetDownForAlert = computeFleetDown;

export interface SidecarFleetVerdict {
  /** Per-fleet down flags. */
  pbixPostprocessDown: boolean;
  visualFidelityDown: boolean;
  /** Convenience: any enabled fleet is down. */
  anyDown: boolean;
  /** Names of the down fleets, for audit/reporting. */
  downFleets: Array<"pbix_postprocess" | "visual_fidelity">;
}

/** Roll a snapshot into the per-fleet verdict + `anyDown` summary. */
export function evaluateSidecarFleets(
  snapshot: SidecarStatusSnapshot,
  thresholdMs: number,
  now: number = Date.now(),
): SidecarFleetVerdict {
  const pbixPostprocessDown = computeFleetDown(
    snapshot.pbixPostprocess,
    thresholdMs,
    now,
  );
  const visualFidelityDown = computeFleetDown(
    snapshot.visualFidelity,
    thresholdMs,
    now,
  );
  const downFleets: SidecarFleetVerdict["downFleets"] = [];
  if (pbixPostprocessDown) downFleets.push("pbix_postprocess");
  if (visualFidelityDown) downFleets.push("visual_fidelity");
  return {
    pbixPostprocessDown,
    visualFidelityDown,
    anyDown: pbixPostprocessDown || visualFidelityDown,
    downFleets,
  };
}
