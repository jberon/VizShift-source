/**
 * Task #414 — wire types for the connection preflight ladder.
 *
 * Shared between the server runner (server/services/connectionPreflight.ts)
 * and the client dialog + PDF export so the report the operator reads on
 * screen and the report they hand to IT are the SAME payload, typed once.
 *
 * Contract highlights (enforced by the server-side classifier):
 *   - `detail`/`fix` are plain-language, composed server-side — raw driver
 *     exception text NEVER crosses this boundary (bare codes only, e.g.
 *     AADSTS7000215, ELOGIN, 28P01, ENOTFOUND).
 *   - `overall` uses the shared five-word connection vocabulary
 *     (shared/connectionStatus.ts) — clients render it verbatim.
 */
import type { ConnectionStatusDisplay } from "./connectionStatus";
import type { QvdUpstreamKind } from "./schema";

export type PreflightStageId = "dns" | "tcp" | "tls" | "auth" | "query";

export type PreflightStageStatus = "pass" | "fail" | "skipped" | "not_supported";

export interface PreflightFix {
  /** What is wrong, in the counterpart's language. */
  summary: string;
  /** The specific setting / portal / command that fixes it. */
  setting?: string;
  /** Who typically grants or changes it. */
  owner?: string;
}

export interface PreflightStage {
  stage: PreflightStageId;
  title: string;
  status: PreflightStageStatus;
  /** Plain-language outcome. Never raw driver text. */
  detail: string;
  /** Bare structured code when one exists (AADSTS7000215, ELOGIN, 28P01…). */
  code?: string;
  fix?: PreflightFix;
  durationMs: number;
}

/** Canonical ladder order + operator-facing stage titles. */
export const PREFLIGHT_STAGE_TITLES: Record<PreflightStageId, string> = {
  dns: "DNS — endpoint name resolves",
  tcp: "TCP — port reachable",
  tls: "TLS — encrypted channel",
  auth: "Sign-in — credential accepted",
  query: "Zero-row query — object found",
};

export const PREFLIGHT_STAGE_ORDER: PreflightStageId[] = [
  "dns",
  "tcp",
  "tls",
  "auth",
  "query",
];

export interface PreflightReport {
  startedAt: string;
  durationMs: number;
  kind: QvdUpstreamKind;
  kindLabel: string;
  target: {
    /** Resolved host (null for TNS-only Oracle entries / non-SQL kinds). */
    host: string | null;
    port: number | null;
    /** database/schema/table (or TNS alias / probe-query) description. */
    description: string;
  };
  credential: { stored: boolean; fingerprint: string | null };
  stages: PreflightStage[];
  overall: ConnectionStatusDisplay;
  environment: { appHost: string; runBy: string | null };
}
