/**
 * Connection-status vocabulary — the ONE place that turns a probe outcome
 * (status + verification) into user-facing words (Task #413).
 *
 * For a health-system audience every green must mean exactly one thing.
 * The strict five-word vocabulary is:
 *
 *   - "Not tested"      — no probe has ever run (or the recorded outcome is
 *                         unrecognizable — we claim nothing).
 *   - "Reachable only"  — something answered, but sign-in was NOT verified.
 *                         Includes file kinds ("file readable from the app
 *                         server") — the gateway machine's view is a
 *                         different filesystem, so file access is a caveat,
 *                         never a proof.
 *   - "Signed in"       — the stored read-only credential actually
 *                         authenticated. The ONLY green.
 *   - "Failed"          — unreachable, target missing, or the probe errored.
 *   - "Not supported"   — this kind cannot be probed from the app at all.
 *
 * Rules:
 *   - Absent/unknown verification is treated as `none` — a probe path that
 *     forgets to claim a level can only UNDER-claim (fail-toward-unverified,
 *     same doctrine as Task #399).
 *   - `signed_in` is the only way to earn `severity: "positive"`. Rendering
 *     tests pin this: a reachability-only outcome can never share a label or
 *     severity with a signed-in one.
 *   - Servers embed the computed display object in API responses; clients
 *     render those strings. Clients may call this helper only through the
 *     same shared module — never re-derive labels locally.
 */

export type ProbeStatus =
  | "ok"
  | "unreachable"
  | "table_missing"
  | "not_supported"
  | "error";

export type ProbeVerification =
  | "signed_in"
  | "file_accessible"
  | "reachability_only"
  | "none";

export type ConnectionStatusKey =
  | "not_tested"
  | "reachable_only"
  | "signed_in"
  | "failed"
  | "not_supported";

/**
 * Severity drives visual treatment only (badge variant / chart color).
 *   positive → green   (exclusively "Signed in")
 *   caution  → amber   ("Reachable only")
 *   negative → red     ("Failed")
 *   neutral  → gray    ("Not tested" / "Not supported")
 */
export type ConnectionStatusSeverity =
  | "positive"
  | "caution"
  | "negative"
  | "neutral";

export interface ConnectionStatusDisplay {
  key: ConnectionStatusKey;
  /** Exactly one of the five vocabulary words. */
  label: string;
  severity: ConnectionStatusSeverity;
  /** One honest sentence for tooltips — says what was and wasn't proven. */
  detail: string;
}

/** The five words. Every surface (badges, toasts, charts, docs) uses these. */
export const CONNECTION_STATUS_LABELS: Record<ConnectionStatusKey, string> = {
  not_tested: "Not tested",
  reachable_only: "Reachable only",
  signed_in: "Signed in",
  failed: "Failed",
  not_supported: "Not supported",
};

const PROBE_VERIFICATION_VALUES: readonly ProbeVerification[] = [
  "signed_in",
  "file_accessible",
  "reachability_only",
  "none",
];

/** Absent or unrecognized verification collapses to `none` (under-claim). */
export function normalizeProbeVerification(v: unknown): ProbeVerification {
  return PROBE_VERIFICATION_VALUES.includes(v as ProbeVerification)
    ? (v as ProbeVerification)
    : "none";
}

/**
 * Classify one persisted/live probe outcome. `status` is `null` for a row
 * that has never been probed. Unknown status strings (a row stamped by a
 * newer build) classify as "Not tested" — claiming a failure would be as
 * fabricated as claiming health.
 */
export function classifyConnectionStatus(
  status: string | null | undefined,
  verification: string | null | undefined,
): ConnectionStatusDisplay {
  if (status === null || status === undefined || status === "") {
    return {
      key: "not_tested",
      label: CONNECTION_STATUS_LABELS.not_tested,
      severity: "neutral",
      detail: "This connection has never been probed.",
    };
  }
  const v = normalizeProbeVerification(verification);
  switch (status as ProbeStatus) {
    case "ok": {
      if (v === "signed_in") {
        return {
          key: "signed_in",
          label: CONNECTION_STATUS_LABELS.signed_in,
          severity: "positive",
          detail:
            "The stored read-only credential signed in and the configured target was confirmed.",
        };
      }
      if (v === "file_accessible") {
        return {
          key: "reachable_only",
          label: CONNECTION_STATUS_LABELS.reachable_only,
          severity: "caution",
          detail:
            "File readable from the app server — the gateway machine's view is not verified.",
        };
      }
      return {
        key: "reachable_only",
        label: CONNECTION_STATUS_LABELS.reachable_only,
        severity: "caution",
        detail:
          "Only a network connection succeeded — sign-in was not verified. Store a read-only probe credential to verify it.",
      };
    }
    case "table_missing":
      return {
        key: "failed",
        label: CONNECTION_STATUS_LABELS.failed,
        severity: "negative",
        detail:
          v === "signed_in"
            ? "Sign-in succeeded, but the configured target was not found at the upstream."
            : "The configured target was not found at the upstream.",
      };
    case "unreachable":
      return {
        key: "failed",
        label: CONNECTION_STATUS_LABELS.failed,
        severity: "negative",
        detail: "The upstream could not be reached.",
      };
    case "error":
      return {
        key: "failed",
        label: CONNECTION_STATUS_LABELS.failed,
        severity: "negative",
        detail:
          "The probe could not run — the upstream configuration is incomplete or the probe errored.",
      };
    case "not_supported":
      return {
        key: "not_supported",
        label: CONNECTION_STATUS_LABELS.not_supported,
        severity: "neutral",
        detail:
          "This upstream kind cannot be probed from the app; the connection is verified at Power BI refresh time instead.",
      };
    default:
      // A status string this build doesn't know. Claim nothing.
      return {
        key: "not_tested",
        label: CONNECTION_STATUS_LABELS.not_tested,
        severity: "neutral",
        detail: "Unrecognized probe result.",
      };
  }
}

/**
 * Count validate/sweep results by vocabulary bucket. Signed-in and
 * reachable-only are separate on purpose — summing them as "ok" is the
 * exact ambiguity Task #413 removes.
 */
export interface ConnectionVerificationSummary {
  signedIn: number;
  reachableOnly: number;
  failed: number;
  notSupported: number;
}

export function summarizeConnectionDisplays(
  displays: ReadonlyArray<Pick<ConnectionStatusDisplay, "key">>,
): ConnectionVerificationSummary {
  const out: ConnectionVerificationSummary = {
    signedIn: 0,
    reachableOnly: 0,
    failed: 0,
    notSupported: 0,
  };
  displays.forEach((d) => {
    if (d.key === "signed_in") out.signedIn++;
    else if (d.key === "reachable_only") out.reachableOnly++;
    else if (d.key === "failed") out.failed++;
    else if (d.key === "not_supported") out.notSupported++;
    // not_tested cannot occur in a probe-run summary: every result has a status.
  });
  return out;
}
