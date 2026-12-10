/**
 * Connection-readiness snapshot store (Task #399).
 *
 * Every registry drift run (nightly scheduled, the admin Validate button,
 * or the Data Connections sweep) already probes each QVD-registry upstream
 * with the credentialed prober. This module folds one run's raw probe
 * results into the honest tri-state operators actually ask about before
 * go-live:
 *
 *   - `verified`   — the app signed in with the stored read-only probe
 *                    credential and confirmed the target. A real sign-in is
 *                    the ONLY way in (Task #413) — file access from the app
 *                    server is a caveat, not a proof, so file kinds stay
 *                    `unverified`.
 *   - `unverified` — reachable, but sign-in was NOT verified (TCP-only or
 *                    file-readable-from-app-server), or the kind can't be
 *                    probed from this app at all. Honest middle state:
 *                    never rendered as verified.
 *   - `failed`     — unreachable, target missing, or the probe errored.
 *
 * State labels are the shared five-word vocabulary ("Signed in" /
 * "Reachable only" / "Failed" / "Not supported" — see
 * shared/connectionStatus.ts); nuance lives in the sanitized detail text.
 *
 * Classification reads ONLY the structured `ProbeResult.verification`
 * field — never message prose. An absent verification value is treated as
 * `none`, so any future probe path that forgets to claim a level can only
 * under-claim (fail-toward-unverified).
 *
 * The last sweep is persisted as one JSON snapshot in `app_settings`
 * (encrypted at rest like its neighbors — probe-credential blobs and
 * readiness acks). Reads are tolerant: a missing or unparseable snapshot
 * yields `null`, never a throw, because the go-live readiness check calls
 * this on every snapshot compute.
 *
 * Export boundary: the snapshot (and therefore the Data Connections page,
 * CSV, and PDF built from it) NEVER carries raw driver/OS error text —
 * driver exceptions can embed the attempted user or other connection
 * detail, and the evidence pack deliberately travels beyond the app. Each
 * row's detail is rebuilt from structured facts plus a fixed allowlist of
 * known-safe fragments (`sanitizeProbeDetail`). Full raw probe messages
 * remain where they always lived: the registry rows and drift history,
 * visible in-app to authenticated operators.
 */
import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";
import type { ProbeResult, ProbeStatus, ProbeVerification } from "./qvdRegistryProbe";
import { classifyConnectionStatus } from "@shared/connectionStatus";
import { encryptSecret, decryptSecret } from "./secretCrypto";
import {
  AUTH_FAILURE_FINGERPRINT,
  SAFE_NETWORK_CODE,
  TIMEOUT_FRAGMENT,
} from "./logSafeError";
import { storage } from "../storage";

export const CONNECTION_SWEEP_SETTING_KEY = "connectionReadiness.lastSweep";

/** After this many days a fully-green sweep is flagged stale on Go-Live. */
export const SWEEP_STALE_AFTER_DAYS = 7;

/** Per-row probe message cap inside the persisted snapshot. */
const MESSAGE_CAP = 300;

export type ConnectionState = "verified" | "unverified" | "failed";

export interface ConnectionSweepRow {
  registryId: string;
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  /** Human endpoint (server / tns:NAME / dsn:NAME / file path) — config only, never credentials. */
  endpoint: string;
  /** database/schema/table (or query note) the mapping points at. */
  target: string;
  state: ConnectionState;
  /** Five-word vocabulary label, e.g. "Signed in" / "Reachable only" (Task #413). */
  stateLabel: string;
  status: ProbeStatus;
  verification: ProbeVerification;
  message: string;
  durationMs: number;
}

export interface ConnectionSweepTotals {
  total: number;
  verified: number;
  unverified: number;
  failed: number;
}

export interface ConnectionSweepSummary {
  sweptAt: string;
  trigger: "manual" | "scheduled";
  runBy: string | null;
  totals: ConnectionSweepTotals;
  rows: ConnectionSweepRow[];
}

/**
 * Map one probe outcome onto the tri-state. Thin wrapper over the shared
 * five-word classifier (Task #413) so this page, the registry surfaces,
 * and the docs can never drift apart:
 *
 *   positive ("Signed in")                 → verified
 *   caution/neutral ("Reachable only",
 *     "Not supported", "Not tested")       → unverified
 *   negative ("Failed")                    → failed
 *
 * Nuance ("sign-in OK, target gone" vs "host down") lives in the
 * sanitized detail text, not the label.
 */
export function classifyProbe(
  status: ProbeStatus,
  verification: ProbeVerification | undefined,
): { state: ConnectionState; stateLabel: string } {
  const display = classifyConnectionStatus(status, verification);
  const state: ConnectionState =
    display.severity === "positive"
      ? "verified"
      : display.severity === "negative"
        ? "failed"
        : "unverified";
  return { state, stateLabel: display.label };
}

// ── Export-safe detail text ───────────────────────────────────────────
//
// The fingerprints/allowlists (SAFE_NETWORK_CODE, TIMEOUT_FRAGMENT,
// AUTH_FAILURE_FINGERPRINT) are shared with the server-log sanitizer and
// live in `./logSafeError` — single source of truth for what counts as an
// auth-failure fingerprint vs. a safe network code (Task #416).

/**
 * Rebuild a row's detail from structured facts. Raw probe text is only
 * CONSULTED (fingerprints + fixed-shape fragment extraction); it is never
 * copied through. Every returned string is our own template text.
 */
export function sanitizeProbeDetail(
  status: ProbeStatus,
  verification: ProbeVerification | undefined,
  rawMessage: string,
): string {
  const v: ProbeVerification = verification ?? "none";
  switch (status) {
    case "ok": {
      if (v === "signed_in") return "Sign-in succeeded and the configured target was confirmed.";
      if (v === "file_accessible") return "File readable from the app server.";
      let detail = "Network connection succeeded; sign-in was not attempted.";
      if (/tenant id/i.test(rawMessage)) {
        detail +=
          " Stored sign-in is missing the Entra tenant ID — add it to enable a real service-principal check.";
      } else if (/driver unavailable/i.test(rawMessage)) {
        detail += " DB probe driver is unavailable in this build.";
      } else {
        detail += " Store a read-only probe credential in the registry to verify the sign-in.";
      }
      return detail;
    }
    case "not_supported":
      return "This upstream kind cannot be probed from the app; the connection is verified at Power BI refresh time instead.";
    case "table_missing":
      return v === "signed_in"
        ? "Sign-in succeeded, but the configured target was not found at the upstream."
        : "The configured target was not found at the upstream.";
    case "unreachable": {
      if (AUTH_FAILURE_FINGERPRINT.test(rawMessage)) {
        return "The upstream rejected the stored sign-in (authentication failure). Update the probe credential in the registry.";
      }
      const code = SAFE_NETWORK_CODE.exec(rawMessage)?.[1];
      if (code) return `Connection failed (${code}).`;
      const timeout = TIMEOUT_FRAGMENT.exec(rawMessage)?.[0];
      if (timeout) return `Connection failed (${timeout.toLowerCase()}).`;
      return "Connection failed.";
    }
    case "error":
      return "Probe could not run — the upstream configuration is incomplete (see the registry row for specifics).";
  }
}

/** Endpoint string for display/export — derived from config, never credentials. */
export function describeEndpoint(kind: QvdUpstreamKind, cfg: QvdUpstreamConfig): string {
  switch (kind) {
    case "sql_server":
    case "postgres":
    case "mysql":
    case "fabric_warehouse":
      return cfg.server?.trim() || "(no server configured)";
    case "oracle":
      if (cfg.server?.trim()) return cfg.server.trim();
      if (cfg.tnsName?.trim()) return `tns:${cfg.tnsName.trim()}`;
      return "(no server or TNS name)";
    case "odbc":
      return cfg.dsn?.trim() ? `dsn:${cfg.dsn.trim()}` : "(no DSN configured)";
    case "parquet":
    case "csv":
      return cfg.filePath?.trim() || "(no file path configured)";
    case "rest":
      // Task #468 — the endpoint URL is the identity; it is config, not a
      // credential (header values never reach registry rows at all).
      return cfg.url?.trim() || "(no URL configured)";
  }
}

/** database/schema/table summary (or a custom-query note) for display/export. */
export function describeTarget(kind: QvdUpstreamKind, cfg: QvdUpstreamConfig): string {
  // rest has no database/schema/table target — the URL (endpoint column)
  // already says everything; stale DB fields on a row must not leak in.
  if (kind === "parquet" || kind === "csv" || kind === "rest") return "";
  if (cfg.query?.trim()) return "(custom query)";
  const parts: string[] = [];
  if (cfg.database?.trim()) parts.push(cfg.database.trim());
  if (cfg.schema?.trim()) parts.push(cfg.schema.trim());
  if (cfg.table?.trim()) parts.push(cfg.table.trim());
  return parts.join(".");
}

export interface BuildSweepInput {
  checkedAt: string;
  trigger: "manual" | "scheduled";
  runBy: string | null;
  entries: Array<{
    id: string;
    filenamePattern: string;
    upstreamKind: QvdUpstreamKind;
    upstreamConfig: QvdUpstreamConfig;
  }>;
  results: Array<ProbeResult & { id: string }>;
}

/** Pure fold of one drift run into a sweep summary (registry order preserved). */
export function buildSweepSummary(input: BuildSweepInput): ConnectionSweepSummary {
  const entryById = new Map(input.entries.map((e) => [e.id, e]));
  const rows: ConnectionSweepRow[] = [];
  const totals: ConnectionSweepTotals = { total: 0, verified: 0, unverified: 0, failed: 0 };
  for (const r of input.results) {
    const entry = entryById.get(r.id);
    if (!entry) continue; // result for a row deleted mid-run — skip, never invent
    const { state, stateLabel } = classifyProbe(r.status, r.verification);
    totals.total++;
    totals[state]++;
    // Export boundary: rebuild the detail from structured facts — raw
    // driver text never enters the snapshot (see module doc).
    const detail = sanitizeProbeDetail(r.status, r.verification, r.message);
    rows.push({
      registryId: entry.id,
      filenamePattern: entry.filenamePattern,
      upstreamKind: entry.upstreamKind,
      endpoint: describeEndpoint(entry.upstreamKind, entry.upstreamConfig),
      target: describeTarget(entry.upstreamKind, entry.upstreamConfig),
      state,
      stateLabel,
      status: r.status,
      verification: r.verification ?? "none",
      message: detail.length > MESSAGE_CAP ? `${detail.slice(0, MESSAGE_CAP - 1)}…` : detail,
      durationMs: r.durationMs,
    });
  }
  return {
    sweptAt: input.checkedAt,
    trigger: input.trigger,
    runBy: input.runBy,
    totals,
    rows,
  };
}

/**
 * Build + persist the snapshot for one drift run. Called best-effort from
 * the drift detector after its own persistence — a failure here must never
 * break the validate/drift path.
 */
export async function recordConnectionSweep(
  input: BuildSweepInput,
): Promise<ConnectionSweepSummary> {
  const summary = buildSweepSummary(input);
  await storage.setAppSetting(
    CONNECTION_SWEEP_SETTING_KEY,
    encryptSecret(JSON.stringify(summary)),
    input.runBy,
  );
  return summary;
}

/**
 * Last persisted sweep, or `null` when none has run (or the stored blob is
 * unreadable). Never throws — the go-live readiness check calls this on
 * every snapshot compute.
 */
export async function getLastConnectionSweep(): Promise<ConnectionSweepSummary | null> {
  try {
    const row = await storage.getAppSetting(CONNECTION_SWEEP_SETTING_KEY);
    if (!row) return null;
    const parsed = JSON.parse(decryptSecret(row.value)) as ConnectionSweepSummary;
    if (
      typeof parsed?.sweptAt !== "string" ||
      !Array.isArray(parsed.rows) ||
      typeof parsed.totals?.total !== "number"
    ) {
      return null;
    }
    return relabelSweepSummary(parsed);
  } catch {
    return null;
  }
}

/**
 * Task #413: re-derive every row's state + label from the persisted
 * structured facts (status + verification) at READ time. Snapshots written
 * before the five-word vocabulary landed carry old labels ("Sign-in
 * verified", "File accessible (from app server)") — and file_accessible
 * rows were counted as verified back then. Recomputing on read means the
 * page, go-live check, and evidence exports all speak the current
 * vocabulary without a data migration, and a stale snapshot can never
 * re-introduce an ambiguous green.
 */
export function relabelSweepSummary(summary: ConnectionSweepSummary): ConnectionSweepSummary {
  const totals: ConnectionSweepTotals = { total: 0, verified: 0, unverified: 0, failed: 0 };
  const rows = summary.rows.map((row) => {
    const { state, stateLabel } = classifyProbe(
      row.status,
      (row.verification ?? "none") as ProbeVerification,
    );
    totals.total++;
    totals[state]++;
    return { ...row, state, stateLabel };
  });
  return { ...summary, rows, totals };
}

/** Whole days since the sweep ran (0 for today); `null` for an unparseable timestamp. */
export function sweepAgeDays(sweptAt: string, now: Date = new Date()): number | null {
  const t = Date.parse(sweptAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}
