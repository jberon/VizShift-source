/**
 * Readiness wizard — Task #164.
 *
 * Single source of truth for "what's left before this install is
 * production-ready". Each check is auto-detected when possible
 * (env vars, DB reachability, AI configuration) or marked `manual`
 * when the answer can only come from a human (HSM keys provisioned,
 * pilot charter signed, DR exercise completed).
 *
 * Manual checks are acknowledged via the admin UI; the ack is stored
 * encrypted in `app_settings` under `readiness.ack.<id>` and every
 * ack/unack is tamper-evident audited.
 *
 * The data model intentionally mirrors `docs/operator-handoff.md`
 * §1 (pre-go-live) and §2 (first-90-days). When that doc changes,
 * this file changes with it.
 */
import { storage, type IStorage } from "../storage";
import { gateBypassedByLocalMode } from "../middleware/gate";
import { encryptSecret, decryptSecret } from "./secretCrypto";
import {
  AUTH_FAILURE_FINGERPRINT,
  SAFE_NETWORK_CODE,
  TIMEOUT_FRAGMENT,
  logSafeError,
} from "./logSafeError";
import { getAiStatus } from "./openaiClient";
import {
  getSecretSync,
  getSecretsProvider,
  type SecretsProvider,
} from "./secrets/provider";
import { getKekProvider, type KekProvider } from "./kek/provider";
import { getOutboundPhiPolicyProvenance } from "./phiPolicyStore";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "../db";
import { sql } from "kysely";
import { resolveMeasureFidelityReadinessLive } from "./measureFidelitySettings";
import { verdictForAggregate } from "./measureFidelitySelfTest";
import type { SamplingDensity } from "./measureFidelitySettings";
import {
  getLastConnectionSweep,
  sweepAgeDays,
  SWEEP_STALE_AFTER_DAYS,
} from "./connectionReadinessStore";

export type CheckStatus = "pass" | "warn" | "fail" | "manual";
export type CheckSeverity = "critical" | "operational" | "optional";

export interface CheckDetectionResult {
  status: CheckStatus;
  detail: string;
  /**
   * When the evidence behind `status` was actually measured (ISO). Set ONLY
   * by detections that produced real evidence (dependency-audit run,
   * connection sweep, KEK/secrets probes, PHI policy save). Never defaulted:
   * a check without measured evidence stays unstamped so the UI and
   * attestation cannot imply a measurement that didn't happen.
   */
  verifiedAt?: string;
}

export interface CheckDefinition {
  id: string;
  title: string;
  category: string;
  severity: CheckSeverity;
  description: string;
  helpMarkdown: string;
  docHref?: string;
  autoDetect: () => Promise<CheckDetectionResult> | CheckDetectionResult;
}

export interface AckRecord {
  ackedBy: string | null;
  ackedAt: string;
  note: string | null;
}

export interface CheckResult {
  id: string;
  title: string;
  category: string;
  severity: CheckSeverity;
  description: string;
  helpMarkdown: string;
  docHref?: string;
  status: CheckStatus;
  detail: string;
  acked: AckRecord | null;
  /** Effective status considering ack: a `manual` or `warn` becomes `pass` once acked. */
  effectiveStatus: CheckStatus;
  /**
   * When the evidence behind `status` was measured (ISO). Present only when
   * the detection produced real evidence (dependency audit, connection
   * sweep, provider probes, PHI policy save). Declared-only, manual, and
   * acknowledged checks never carry it — an ack is a human decision, not a
   * measurement. The snapshot's `computedAt` records when the sweep ran.
   */
  verifiedAt?: string;
}

/**
 * Non-blocking, optional go-live signal (Task #218): does the measured
 * measure-fidelity comparator resolve its endpoints AND has at least one
 * conversion job produced *measured* (non-heuristic) numbers?
 *
 * This is deliberately advisory — it never counts toward `blocking` and
 * never gates the attestation. It turns the manual "did we actually prove
 * fidelity?" go/no-go question into a visible, checkable state, staying
 * honest: `measured` is false (and the verdict reads "Heuristic estimate")
 * until a real comparison lands.
 */
export interface MeasuredFidelitySignal {
  /** density on AND both endpoints resolve (from resolveMeasureFidelityReadiness.wouldRun). */
  configResolved: boolean;
  /** True only when a real comparison produced comparable samples. */
  measured: boolean;
  /** Honest badge label, identical to the UI/CLI verdict. */
  verdictLabel: string;
  /** Integer data-match %, or null when no measured numbers exist yet. */
  dataPct: number | null;
  samplingDensity: SamplingDensity;
  xmlaEndpointResolved: boolean;
  qlikUrlResolved: boolean;
  qlikUrlSource: "admin-ui" | "env" | null;
  /** Hard blockers preventing any run (empty when configResolved). */
  blockers: string[];
  /** Non-fatal notes (missing default app id, missing token, …). */
  warnings: string[];
  /** The most recently sampled job's outcome, or null if never run. */
  lastRun: {
    jobId: string;
    capturedAt: string;
    matched: number;
    mismatched: number;
    qlikErrors: number;
    pbixErrors: number;
  } | null;
}

export interface ReadinessSnapshot {
  total: number;
  ready: number;
  blocking: number;
  acknowledged: number;
  /**
   * Deployment environment the snapshot was computed in. The client uses this
   * to decide whether the go-live warning is advisory (dev) or an inescapable,
   * non-dismissible, app-wide banner (production).
   */
  environment: "production" | "development";
  checks: CheckResult[];
  /**
   * ISO timestamp when this snapshot was computed. Optional so pure unit
   * tests can construct a snapshot without it; `computeReadiness()` always
   * populates it.
   */
  computedAt?: string;
  /**
   * Optional so pure unit tests can construct a snapshot without a DB.
   * `computeReadiness()` always populates it.
   */
  measuredFidelity?: MeasuredFidelitySignal;
}

/** A single critical check still blocking production, referenced in a refusal. */
export interface BlockingCheckRef {
  id: string;
  title: string;
  status: CheckStatus;
}

/**
 * A production-readiness attestation — a truthful snapshot of the checklist at
 * the moment it was requested. It reflects the REAL check state (nothing is
 * fabricated) and can only be produced when zero critical checks are blocking.
 */
export interface ReadinessAttestation {
  attestedAt: string;
  environment: "production" | "development";
  total: number;
  ready: number;
  acknowledged: number;
  checks: Array<{
    id: string;
    title: string;
    severity: CheckSeverity;
    effectiveStatus: CheckStatus;
    acked: AckRecord | null;
    /** When the evidence behind the check was measured (ISO), if known. */
    verifiedAt?: string;
  }>;
  /**
   * Non-blocking, optional measured-fidelity signal captured verbatim from
   * the snapshot (null when the snapshot was built without it). Included so
   * a downloaded attestation records whether real measured numbers had been
   * proven at attestation time — without ever gating the attestation on it.
   */
  measuredFidelity: MeasuredFidelitySignal | null;
}

export type AttestationResult =
  | { ok: true; attestation: ReadinessAttestation }
  | { ok: false; blocking: number; blockingChecks: BlockingCheckRef[] };

const ACK_KEY_PREFIX = "readiness.ack.";

const DEFAULT_GATE_PASSWORD = "vizshift";

function envStr(name: string): string {
  // Route through the SecretsProvider (env/vault/cyberark) rather than reading
  // process.env directly: managed secrets (SESSION_SECRET, SHARED_GATE_PASSWORD,
  // MSSQL_CONNECTION_STRING) must honor the configured provider, and
  // getSecretSync() falls back to process.env on a cache miss so non-secret
  // tunables (WORKER_MODE, KEK_PROVIDER, SECRETS_PROVIDER) resolve unchanged.
  return (getSecretSync(name) ?? "").trim();
}

function envIsSet(name: string, minLen = 1): boolean {
  return envStr(name).length >= minLen;
}

function isProd(): boolean {
  return process.env.NODE_ENV === "production";
}

// ──────────────────────────────────────────────────────────────────────
// Individual check autodetect functions
// ──────────────────────────────────────────────────────────────────────

function checkSessionSecret(): CheckDetectionResult {
  const v = envStr("SESSION_SECRET");
  if (!v) return { status: "fail", detail: "SESSION_SECRET is not set." };
  if (v.length < 32) {
    return {
      status: "fail",
      detail: `SESSION_SECRET is only ${v.length} characters; need at least 32.`,
    };
  }
  return { status: "pass", detail: `SESSION_SECRET is set (${v.length} chars).` };
}

async function checkDatabase(): Promise<CheckDetectionResult> {
  const v = envStr("MSSQL_CONNECTION_STRING");
  if (!v) {
    return { status: "fail", detail: "MSSQL_CONNECTION_STRING is not set." };
  }
  try {
    await sql<{ ok: number }>`SELECT 1 AS ok`.execute(db);
    return { status: "pass", detail: "Database reachable." };
  } catch (e) {
    return {
      status: "fail",
      detail: `Database connection failed: ${(e as Error).message}`,
    };
  }
}

function checkGatePassword(): CheckDetectionResult {
  // sqlite alone is NOT "local install" — shared portal surfaces (published
  // Replit deployment / PORTAL_ONLY) fall through to password-strength checks.
  if (gateBypassedByLocalMode()) {
    return {
      status: "pass",
      detail:
        "Local single-user mode — the shared download gate is disabled by design (one analyst, embedded database; no shared surface to protect).",
    };
  }
  const v = envStr("SHARED_GATE_PASSWORD");
  if (!v) {
    return {
      status: isProd() ? "fail" : "warn",
      detail: "SHARED_GATE_PASSWORD is not set (defaults to 'vizshift' — refused in production).",
    };
  }
  if (v === DEFAULT_GATE_PASSWORD) {
    return {
      status: "fail",
      detail: "SHARED_GATE_PASSWORD is still the default 'vizshift' value.",
    };
  }
  if (v.length < 8) {
    return {
      status: "fail",
      detail: `SHARED_GATE_PASSWORD is only ${v.length} chars; fewer than 8 falls to casual guessing — use at least 8 (12+ recommended).`,
    };
  }
  if (v.length < 12) {
    return {
      status: "warn",
      detail: `SHARED_GATE_PASSWORD is ${v.length} chars (12+ recommended). Acceptable for a deliberately shareable demo-portal password; use 12+ for enterprise go-live.`,
    };
  }
  return { status: "pass", detail: `Gate password configured (${v.length} chars).` };
}

function checkHttps(): CheckDetectionResult {
  if (!isProd()) {
    return {
      status: "pass",
      detail: "Development mode — HTTPS not required locally.",
    };
  }
  // Cannot reliably detect TLS termination from inside the app since the proxy
  // does it. Operator must confirm.
  return {
    status: "manual",
    detail: "Confirm nginx/F5 terminates TLS in front of the app on port 443.",
  };
}

function checkAiProvider(): CheckDetectionResult {
  try {
    const status = getAiStatus();
    if (!status.configured) {
      return {
        status: "warn",
        detail: "AI provider is not configured. AI features will be disabled (the rest of the platform works).",
      };
    }
    return {
      status: "pass",
      detail: `AI provider configured (${status.provider ?? "unknown"}, source: ${status.source ?? "?"}).`,
    };
  } catch (e) {
    return {
      status: "warn",
      detail: `AI provider check failed: ${(e as Error).message}`,
    };
  }
}

function checkWorkerMode(): CheckDetectionResult {
  const mode = envStr("WORKER_MODE").toLowerCase();
  if (mode === "external") {
    return { status: "pass", detail: "WORKER_MODE=external." };
  }
  if (mode === "supervised") {
    return {
      status: "pass",
      detail:
        "WORKER_MODE=supervised — the app runs and supervises its own worker child process.",
    };
  }
  if (isProd()) {
    return {
      status: "fail",
      detail:
        "WORKER_MODE must be 'supervised' or 'external' in production (inline saturates the web tier).",
    };
  }
  return {
    status: "warn",
    detail:
      "WORKER_MODE is not 'supervised' or 'external'. OK for development; one of them is required in production.",
  };
}

function checkServiceTokens(): CheckDetectionResult {
  const tokens = [
    "WATCHER_SERVICE_TOKEN",
    "POSTPROCESS_SERVICE_TOKEN",
    "VISUAL_FIDELITY_SERVICE_TOKEN",
  ];
  const missing = tokens.filter((t) => !envIsSet(t, 32));
  if (missing.length === 0) {
    return { status: "pass", detail: "All three service tokens set (≥32 chars)." };
  }
  return {
    status: isProd() ? "fail" : "warn",
    detail: `Missing or too short: ${missing.join(", ")}.`,
  };
}

// ── Live provider probes (Task #546) ────────────────────────────────
// kek-provider and secrets-provider used to go green on the ENV STRING
// alone (KEK_PROVIDER=azure ⇒ pass) — a typo'd vault URL, missing SDK or
// revoked credential stayed invisible until the first real wrap() at
// upload time. Green now means a live probe succeeded: a wrap+unwrap
// round-trip for the KEK, a real secret read for the secrets provider.
// Probe outcomes (success AND failure) are cached ~10 min per process —
// the cockpit polls every 15s and must not hammer a vault or spin on a
// failing endpoint. Failures degrade to `warn` (ackable), never to a
// fabricated pass, and never take the readiness page down.

const PROVIDER_PROBE_TTL_MS = 10 * 60_000;
const PROVIDER_PROBE_TIMEOUT_MS = 6_000;

interface ProbeCacheEntry {
  at: number;
  result: CheckDetectionResult;
}
let kekProbeCache: ProbeCacheEntry | null = null;
let kekProbeInFlight: Promise<CheckDetectionResult> | null = null;
let secretsProbeCache: ProbeCacheEntry | null = null;
let secretsProbeInFlight: Promise<CheckDetectionResult> | null = null;

export function resetProviderProbeCachesForTests(): void {
  kekProbeCache = null;
  kekProbeInFlight = null;
  secretsProbeCache = null;
  secretsProbeInFlight = null;
}

function probeTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} timed out after ${ms}ms`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Trim provider errors for the check detail — one line, never a secret value. */
/**
 * Classify a provider/SDK failure into a stable, non-secret phrase for the
 * check `detail`. Raw provider error text is BANNED on this surface: details
 * flow into the readiness snapshot, attestation exports, and the admin UI,
 * and Vault/Azure SDK messages can embed token-bearing URLs, request
 * payloads, or PEM fragments (same class as the probe-message export
 * boundary). The raw message is only CONSULTED for classification; server
 * logs get the logSafeError form (full fidelity in development, redacted
 * template everywhere else).
 */
function probeErrorDetail(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const name = e instanceof Error && e.name && e.name !== "Error" ? e.name : null;
  console.warn("[readiness] provider probe failed:", logSafeError(e));
  if (name === "AbortError" || TIMEOUT_FRAGMENT.test(raw) || /\btimed?\s?out\b/i.test(raw)) {
    return "the call timed out";
  }
  if (AUTH_FAILURE_FINGERPRINT.test(raw)) {
    return "authentication or authorization was refused";
  }
  const code = SAFE_NETWORK_CODE.exec(raw)?.[0];
  if (code) return `the endpoint could not be reached (${code})`;
  if (/\bsealed\b/i.test(raw)) return "the provider reports it is sealed";
  return name ? `the provider call failed (${name})` : "the provider call failed";
}

/**
 * One UNCACHED wrap+unwrap round-trip against the configured KEK provider.
 * Exported for tests (inject a fake provider); production callers go
 * through checkKekProvider, which adds the cache + test-runner guard.
 */
export async function runKekProbe(
  opts: {
    provider?: Pick<KekProvider, "name" | "wrap" | "unwrap">;
    timeoutMs?: number;
  } = {},
): Promise<CheckDetectionResult> {
  const timeoutMs = opts.timeoutMs ?? PROVIDER_PROBE_TIMEOUT_MS;
  let provider: Pick<KekProvider, "name" | "wrap" | "unwrap">;
  try {
    provider = opts.provider ?? getKekProvider();
  } catch (e) {
    return {
      status: "warn",
      detail: `KEK provider is declared but cannot be constructed: ${probeErrorDetail(e)}. Fix the provider env vars (vault URL / key name / credentials), then reload.`,
    };
  }
  try {
    const dek = randomBytes(32);
    const wrapped = await probeTimeout(provider.wrap(dek), timeoutMs, "wrap()");
    const unwrapped = await probeTimeout(
      provider.unwrap({ wrappedDek: wrapped.wrappedDek, kekVersion: wrapped.kekVersion }),
      timeoutMs,
      "unwrap()",
    );
    if (unwrapped.length !== dek.length || !timingSafeEqual(unwrapped, dek)) {
      return {
        status: "warn",
        detail: `KEK probe against '${provider.name}' unwrapped to a DIFFERENT key than it wrapped — the round-trip is broken. Do not go live on this provider until fixed.`,
      };
    }
    const at = new Date().toISOString();
    return {
      status: "pass",
      detail: `HSM-backed KEK verified: live wrap/unwrap round-trip against '${provider.name}' (KEK version ${wrapped.kekVersion}) succeeded at ${at}.`,
      verifiedAt: at,
    };
  } catch (e) {
    return {
      status: "warn",
      detail: `KEK_PROVIDER is configured but the live wrap/unwrap probe failed: ${probeErrorDetail(e)}. Blob uploads will fail the same way — fix connectivity/credentials (re-probed every 10 minutes), or acknowledge with a reason.`,
    };
  }
}

export async function checkKekProvider(): Promise<CheckDetectionResult> {
  const provider = envStr("KEK_PROVIDER").toLowerCase() || "local";
  if (provider !== "azure" && provider !== "thales") {
    return {
      status: "warn",
      detail: `KEK_PROVIDER='${provider}' is dev/CI only. Switch to 'azure' or 'thales' within 90 days.`,
    };
  }
  // Never probe a real vault from inside the test runner — several suites
  // execute every autoDetect for real via computeReadiness(). Declared-only,
  // and the detail says so honestly. Keyed to the runner's own VITEST flag
  // ONLY: NODE_ENV=test is a conventional value a misconfigured deployment
  // could carry, and it must never silence the live probe.
  if (process.env.VITEST) {
    return {
      status: "pass",
      detail: `HSM-backed KEK provider declared: ${provider} (live wrap/unwrap probe skipped under the test runner).`,
    };
  }
  if (kekProbeCache && Date.now() - kekProbeCache.at < PROVIDER_PROBE_TTL_MS) {
    return kekProbeCache.result;
  }
  if (kekProbeInFlight) return kekProbeInFlight;
  kekProbeInFlight = (async () => {
    try {
      const result = await runKekProbe();
      kekProbeCache = { at: Date.now(), result };
      return result;
    } finally {
      kekProbeInFlight = null;
    }
  })();
  return kekProbeInFlight;
}

/**
 * One UNCACHED live read through the configured secrets provider.
 * SESSION_SECRET is the probe target — it is guaranteed to exist on any
 * booted install. Only PRESENCE is checked; the value never leaves.
 */
export async function runSecretsProbe(
  opts: {
    provider?: Pick<SecretsProvider, "name" | "get">;
    timeoutMs?: number;
  } = {},
): Promise<CheckDetectionResult> {
  const timeoutMs = opts.timeoutMs ?? PROVIDER_PROBE_TIMEOUT_MS;
  let provider: Pick<SecretsProvider, "name" | "get">;
  try {
    provider = opts.provider ?? getSecretsProvider();
  } catch (e) {
    return {
      status: "warn",
      detail: `Secrets provider is declared but cannot be constructed: ${probeErrorDetail(e)}. Fix the provider env vars, then reload.`,
    };
  }
  try {
    const read = await probeTimeout(
      provider.get("SESSION_SECRET"),
      timeoutMs,
      "secret read",
    );
    if (!read || !read.value) {
      return {
        status: "warn",
        detail: `Secrets provider '${provider.name}' answered, but SESSION_SECRET was not found at the configured path — the app is likely running on env fallback. Store it in the provider, or acknowledge.`,
      };
    }
    const at = new Date().toISOString();
    return {
      status: "pass",
      detail: `Enterprise secrets verified: live SESSION_SECRET read through '${provider.name}' succeeded at ${at}.`,
      verifiedAt: at,
    };
  } catch (e) {
    return {
      status: "warn",
      detail: `SECRETS_PROVIDER is configured but a live read failed: ${probeErrorDetail(e)}. Rotation and lease renewal will fail the same way — fix connectivity/credentials (re-probed every 10 minutes), or acknowledge with a reason.`,
    };
  }
}

async function checkSecretsProvider(): Promise<CheckDetectionResult> {
  const provider = envStr("SECRETS_PROVIDER").toLowerCase() || "env";
  if (provider !== "vault" && provider !== "cyberark") {
    return {
      status: "warn",
      detail: `SECRETS_PROVIDER='${provider}'. Acceptable for dev/CI; switch to 'vault' or 'cyberark' for production.`,
    };
  }
  if (process.env.VITEST) {
    return {
      status: "pass",
      detail: `Enterprise secrets provider declared: ${provider} (live read probe skipped under the test runner).`,
    };
  }
  if (secretsProbeCache && Date.now() - secretsProbeCache.at < PROVIDER_PROBE_TTL_MS) {
    return secretsProbeCache.result;
  }
  if (secretsProbeInFlight) return secretsProbeInFlight;
  secretsProbeInFlight = (async () => {
    try {
      const result = await runSecretsProbe();
      secretsProbeCache = { at: Date.now(), result };
      return result;
    } finally {
      secretsProbeInFlight = null;
    }
  })();
  return secretsProbeInFlight;
}

/**
 * Task #546 — phi-policy self-verifies from the PERSISTED policy row, never
 * from loadPolicy() (which always resolves with block-mode defaults and
 * would fabricate a pass on a box where nobody ever saved a policy).
 */
async function checkPhiPolicy(): Promise<CheckDetectionResult> {
  try {
    const prov = await getOutboundPhiPolicyProvenance();
    if (prov.state === "configured") {
      const who = prov.updatedBy ? ` by ${prov.updatedBy}` : "";
      const when = prov.updatedAt ? ` on ${prov.updatedAt.slice(0, 10)}` : "";
      return {
        status: "pass",
        detail: `Outbound AI PHI policy commissioned — mode '${prov.mode}', saved${who}${when} via /admin/phi-policy. Every change is audited.`,
        verifiedAt: prov.updatedAt,
      };
    }
    if (prov.state === "unreadable") {
      return {
        status: "warn",
        detail:
          "A saved PHI policy exists but can no longer be read (was SESSION_SECRET rotated?). Outbound AI calls fail closed to block mode meanwhile — re-save the policy at /admin/phi-policy to clear this.",
      };
    }
    return {
      status: "manual",
      detail:
        "No policy saved yet — the safe default (block) applies until you commission one. Open /admin/phi-policy, choose the mode deliberately, and save; this check turns green on its own.",
    };
  } catch (e) {
    return {
      status: "manual",
      detail: `Could not read the saved PHI policy (${probeErrorDetail(e)}). Commission it at /admin/phi-policy, then mark complete.`,
    };
  }
}

function manualCheck(detail: string): CheckDetectionResult {
  return { status: "manual", detail };
}

/**
 * Task #399: non-blocking connection-readiness signal. Reads the last
 * persisted connection sweep (Data Connections page / registry Validate /
 * nightly drift job — all one engine) and reports the honest tri-state
 * rollup. Severity is `operational`, so this can never gate go-live or the
 * attestation; warn states are acknowledgeable like every advisory check.
 */
async function checkConnectionReadiness(): Promise<CheckDetectionResult> {
  const sweep = await getLastConnectionSweep();
  if (!sweep) {
    return {
      status: "manual",
      detail:
        "No connection sweep recorded yet — run one from Data Connections (/admin/data-connections) or the QVD registry's Validate button.",
    };
  }
  const { total, verified, unverified, failed } = sweep.totals;
  const age = sweepAgeDays(sweep.sweptAt);
  const ageNote = `swept ${sweep.sweptAt.slice(0, 10)}${age !== null && age >= 1 ? ` (${age}d ago)` : ""}`;
  if (total === 0) {
    return {
      status: "manual",
      detail: `QVD Source Registry is empty (${ageNote}) — map upstreams, then re-run the sweep.`,
      verifiedAt: sweep.sweptAt,
    };
  }
  if (failed > 0) {
    return {
      status: "warn",
      detail: `${failed} of ${total} connections failed (${verified} signed in, ${unverified} reachable only or not supported) — ${ageNote}. Fix the failures or acknowledge with a note.`,
      verifiedAt: sweep.sweptAt,
    };
  }
  if (unverified > 0) {
    return {
      status: "warn",
      detail: `${verified} of ${total} connections signed in; ${unverified} reachable only or not supported (sign-in not verified) — ${ageNote}. Store read-only probe credentials to verify them, or acknowledge.`,
      verifiedAt: sweep.sweptAt,
    };
  }
  if (age !== null && age > SWEEP_STALE_AFTER_DAYS) {
    return {
      status: "warn",
      detail: `All ${total} connections signed in, but the sweep is ${age} days old — re-run it to keep the evidence fresh.`,
      verifiedAt: sweep.sweptAt,
    };
  }
  return {
    status: "pass",
    detail: `All ${total} connections signed in — ${ageNote}.`,
    verifiedAt: sweep.sweptAt,
  };
}

// ──────────────────────────────────────────────────────────────────────
// Check registry — order is the order the UI shows them
// ──────────────────────────────────────────────────────────────────────

// ── Dependency audit (G11) ──────────────────────────────────────────────────

/**
 * The "0 critical / 0 high" production-dependency claim (threat_model.md
 * G11) has drifted out of truth twice on an idle tree — advisories publish
 * between pushes, and the CI audit gate only runs on push. This check
 * measures the claim LIVE (cached per process) so Go-Live Readiness shows a
 * verified-at timestamp instead of a stale document.
 */
export function evaluateDependencyAudit(
  auditJson: unknown,
  checkedAtIso: string,
): CheckDetectionResult {
  const meta = (
    auditJson as { metadata?: { vulnerabilities?: Record<string, number> } } | null
  )?.metadata?.vulnerabilities;
  if (!meta || typeof meta !== "object") {
    return {
      status: "manual",
      detail:
        "npm audit returned no vulnerability metadata — verify manually with `npm audit --omit=dev --audit-level=high` on a network-connected clone of this commit.",
    };
  }
  const critical = meta.critical ?? 0;
  const high = meta.high ?? 0;
  const moderate = meta.moderate ?? 0;
  const low = meta.low ?? 0;
  if (critical + high > 0) {
    return {
      status: "fail",
      detail: `${critical} critical / ${high} high vulnerabilities in production dependencies — G11 requires 0/0 before go-live. Run \`npm audit --omit=dev\` and fix (usually \`npm audit fix\`). Measured ${checkedAtIso}.`,
      verifiedAt: checkedAtIso,
    };
  }
  return {
    status: "pass",
    detail: `0 critical / 0 high in production dependencies (${moderate} moderate, ${low} low). Measured live ${checkedAtIso}.`,
    verifiedAt: checkedAtIso,
  };
}

let depAuditCache: { at: number; result: CheckDetectionResult } | null = null;
let depAuditInFlight: Promise<CheckDetectionResult> | null = null;
const DEP_AUDIT_TTL_MS = 6 * 60 * 60 * 1000; // re-measure at most every 6h per process

async function checkDependencyAudit(): Promise<CheckDetectionResult> {
  // Never spawn npm inside the test runner — several suites execute every
  // autoDetect for real via computeReadiness(), and a 45s network-bound
  // child process would make them slow and flaky. Honest "manual" instead.
  if (process.env.VITEST) {
    return {
      status: "manual",
      detail:
        "Dependency audit is not executed under the test runner — run `npm audit --omit=dev --audit-level=high` locally or rely on the CI gate.",
    };
  }
  if (depAuditCache && Date.now() - depAuditCache.at < DEP_AUDIT_TTL_MS) {
    return depAuditCache.result;
  }
  // Coalesce concurrent misses — the readiness page and the attestation
  // wizard can fire several computeReadiness() calls at once, and each
  // uncoalesced miss would spawn its own npm child process.
  if (depAuditInFlight) return depAuditInFlight;
  depAuditInFlight = (async (): Promise<CheckDetectionResult> => {
    try {
      const { execFile } = await import("node:child_process");
      const stdout = await new Promise<string>((resolve, reject) => {
        execFile(
          "npm",
          ["audit", "--omit=dev", "--json"],
          { timeout: 45_000, maxBuffer: 16 * 1024 * 1024, cwd: process.cwd() },
          (err, out) => {
            // npm audit exits non-zero when vulnerabilities exist — the JSON
            // report is still on stdout, so only missing/empty stdout is a
            // real execution failure (offline registry, npm absent, timeout).
            if (typeof out === "string" && out.trim().startsWith("{")) resolve(out);
            else reject(err ?? new Error("npm audit produced no JSON output"));
          },
        );
      });
      const result = evaluateDependencyAudit(JSON.parse(stdout), new Date().toISOString());
      depAuditCache = { at: Date.now(), result };
      return result;
    } catch (err) {
      // Air-gapped on-prem boxes may not reach the npm registry. Say so
      // honestly (the operator acks after verifying on a connected clone) —
      // never invent a pass. Cache the failure for the same TTL: without
      // this an offline box would re-spawn a 45s npm attempt on every
      // readiness load until the process restarts.
      const result: CheckDetectionResult = {
        status: "manual",
        detail: `Could not run npm audit here (${(err as Error).message}). Run \`npm audit --omit=dev --audit-level=high\` on a network-connected clone of this exact commit, then acknowledge this check with the result.`,
      };
      depAuditCache = { at: Date.now(), result };
      return result;
    } finally {
      depAuditInFlight = null;
    }
  })();
  return depAuditInFlight;
}

/**
 * Task #546 — refresh the dependency-audit measurement on a schedule (see
 * server/worker/depAuditScheduler.ts) so the evidence stays at most a day
 * old even when nobody opens the Go-Live Cockpit. `force` drops the 6h
 * process cache first so the tick measures fresh instead of no-oping.
 */
export async function refreshDependencyAudit(
  opts: { force?: boolean } = {},
): Promise<CheckDetectionResult> {
  if (opts.force) depAuditCache = null;
  return checkDependencyAudit();
}

export const CHECKS: CheckDefinition[] = [
  {
    id: "session-secret",
    title: "Session secret configured",
    category: "Secrets",
    severity: "critical",
    description: "Strong session secret required to sign auth cookies.",
    helpMarkdown:
      "Set a 32+ character random value:\n\n```bash\nopenssl rand -base64 48\n```\n\nAdd to `.env`:\n\n```\nSESSION_SECRET=<paste-here>\n```\n\nThen restart the app.",
    docHref: "/docs/secrets.md",
    autoDetect: checkSessionSecret,
  },
  {
    id: "database",
    title: "Database reachable",
    category: "Infrastructure",
    severity: "critical",
    description: "SQL Server 2016+ connection string set and the database responds.",
    helpMarkdown:
      "Set the ADO-style connection string in `.env`:\n\n```\nMSSQL_CONNECTION_STRING=Server=...;Database=vizshift;User Id=...;Password=...;Encrypt=true;TrustServerCertificate=false\n```\n\nApply schema:\n\n```bash\nnpm run db:push\n```",
    docHref: "/docs/configuration.md",
    autoDetect: checkDatabase,
  },
  {
    id: "gate-password",
    title: "Shared download password set",
    category: "Secrets",
    severity: "critical",
    description: "Shared portal APIs (incl. the source-zip download) sit behind a shared password (not the default; 12+ chars recommended).",
    helpMarkdown:
      "Generate a strong password and set it in `.env`:\n\n```bash\nopenssl rand -base64 18\n```\n\n```\nSHARED_GATE_PASSWORD=<paste-here>\n```\n\nDistribute the password to authorized downloaders out-of-band.",
    autoDetect: checkGatePassword,
  },
  {
    id: "https-tls",
    title: "HTTPS termination in front of app",
    category: "Network",
    severity: "critical",
    description: "Production session cookie is Secure-only; users cannot log in over plain HTTP.",
    helpMarkdown:
      "Front the app with nginx, F5, or Azure Front Door terminating TLS on 443 and proxying to the app on port 5000. Example nginx snippet:\n\n```nginx\nserver {\n  listen 443 ssl http2;\n  server_name vizshift.your-org.example;\n  ssl_certificate     /etc/ssl/certs/vizshift.crt;\n  ssl_certificate_key /etc/ssl/private/vizshift.key;\n  location / {\n    proxy_pass http://127.0.0.1:5000;\n    proxy_set_header Host $host;\n    proxy_set_header X-Forwarded-Proto $scheme;\n    proxy_set_header X-Forwarded-For $remote_addr;\n  }\n}\n```",
    docHref: "/docs/security.md",
    autoDetect: checkHttps,
  },
  {
    id: "worker-mode-external",
    title: "Worker running as separate process",
    category: "Infrastructure",
    severity: "critical",
    description:
      "WORKER_MODE=supervised or external keeps conversion work off the web tier.",
    helpMarkdown:
      "Two production shapes:\n\n```\nWORKER_MODE=supervised   # single host — the app runs and supervises its own worker child (npm run go-live sets this)\nWORKER_MODE=external     # scale-out — run workers as their own deployment\n```\n\nThe Helm chart pins `external` on both web and worker pods automatically.",
    docHref: "/docs/operations.md",
    autoDetect: checkWorkerMode,
  },
  {
    id: "dependency-audit",
    title: "Production dependencies free of critical/high vulnerabilities",
    category: "Security",
    severity: "critical",
    description:
      "npm audit (production deps only) must show 0 critical / 0 high — guarantee G11, measured live rather than quoted from docs.",
    helpMarkdown:
      "Run locally:\n\n```bash\nnpm audit --omit=dev --audit-level=high\n```\n\nFix findings with `npm audit fix` (or targeted overrides — see `docs/security.md`). The same gate runs in CI on every push **and on a weekly schedule** so advisories published against an idle tree still surface.\n\nOn air-gapped installs this check cannot reach the npm registry: run the command on a network-connected clone of the same commit, then acknowledge this check with the result.",
    docHref: "/docs/security.md",
    autoDetect: checkDependencyAudit,
  },
  {
    id: "service-tokens",
    title: "Sidecar service tokens set",
    category: "Secrets",
    severity: "critical",
    description: "Watcher, post-process, and visual-fidelity sidecars use bearer tokens (≥32 chars).",
    helpMarkdown:
      "Generate three random tokens and set them in `.env`:\n\n```bash\nfor name in WATCHER_SERVICE_TOKEN POSTPROCESS_SERVICE_TOKEN VISUAL_FIDELITY_SERVICE_TOKEN; do\n  echo \"$name=$(openssl rand -hex 32)\"\ndone\n```\n\nDistribute the same values to the sidecar VMs' environment.",
    docHref: "/docs/postprocess-sidecar.md",
    autoDetect: checkServiceTokens,
  },
  {
    id: "ai-provider",
    title: "AI provider configured (or intentionally off)",
    category: "AI",
    severity: "operational",
    description: "Customer-supplied OpenAI or Azure OpenAI tenant. Production refuses Replit-managed keys.",
    helpMarkdown:
      "**Option A — OpenAI:**\n\n```\nOPENAI_API_KEY=sk-...\n```\n\n**Option B — Azure OpenAI (managed identity, recommended):**\n\n```\nAI_PROVIDER=azure_openai\nAZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com\nAZURE_OPENAI_DEPLOYMENT=<deployment-name>\nAZURE_OPENAI_USE_MANAGED_IDENTITY=true\n```\n\nMark this complete if AI features are intentionally disabled.",
    docHref: "/docs/ai-governance.md",
    autoDetect: checkAiProvider,
  },
  {
    id: "kek-provider",
    title: "HSM-backed encryption keys (KEK)",
    category: "Encryption",
    severity: "operational",
    description:
      "Wire Azure Key Vault or Thales CipherTrust within 90 days of go-live. Green means a live wrap/unwrap probe succeeded — not just an env var.",
    helpMarkdown:
      "**Azure Key Vault:**\n\n```\nKEK_PROVIDER=azure\nAZURE_KEYVAULT_URL=https://<vault>.vault.azure.net\nAZURE_KEYVAULT_KEY_NAME=vizshift-kek\n```\n\n```bash\nnpm install @azure/keyvault-keys\n```\n\n**Thales CipherTrust:** see `docs/encryption.md` § Thales for env vars.\n\nThen run `scripts/encrypt-existing-blobs.ts` to backfill old uploads.",
    docHref: "/docs/encryption.md",
    autoDetect: checkKekProvider,
  },
  {
    id: "secrets-provider",
    title: "Enterprise secrets provider (Vault / CyberArk)",
    category: "Secrets",
    severity: "operational",
    description:
      "Read secrets from HashiCorp Vault or CyberArk instead of .env. Green means a live secret read succeeded — not just an env var.",
    helpMarkdown:
      "**HashiCorp Vault (via External-Secrets-Operator in Kubernetes):**\n\nSee `deploy/helm/vizshift/README.md` § ESO+Vault.\n\n**CyberArk CCP (mTLS):**\n\n```\nSECRETS_PROVIDER=cyberark\nCYBERARK_MODE=ccp\nCYBERARK_CCP_URL=https://ccp.your-org.example\nCYBERARK_CCP_APP_ID=vizshift\nCYBERARK_CCP_SAFE=vizshift-prod\nCYBERARK_CCP_CLIENT_CERT_PATH=/etc/vizshift/ccp-client.crt\nCYBERARK_CCP_CLIENT_KEY_PATH=/etc/vizshift/ccp-client.key\n```",
    docHref: "/docs/secrets.md",
    autoDetect: checkSecretsProvider,
  },
  {
    id: "systemd-timers",
    title: "Nightly timers enabled (backup, restore-drill, audit-anchor)",
    category: "Operations",
    severity: "operational",
    description: "Systemd timers for nightly backup, weekly restore drill, and audit-chain anchoring.",
    helpMarkdown:
      "On the database host, copy the unit files from `deploy/systemd/` and enable:\n\n```bash\nsudo cp deploy/systemd/vizshift-*.{service,timer} /etc/systemd/system/\nsudo systemctl daemon-reload\nsudo systemctl enable --now vizshift-backup.timer\nsudo systemctl enable --now vizshift-restore-drill.timer\nsudo systemctl enable --now vizshift-audit-anchor.timer\n```\n\nMark complete after `systemctl is-active` returns `active` for all three.",
    docHref: "/docs/backup-restore.md",
    autoDetect: () =>
      manualCheck("Cannot detect from inside the app — confirm `systemctl is-active` on the DB host."),
  },
  {
    id: "worm-bucket",
    title: "WORM bucket configured for audit anchors",
    category: "Operations",
    severity: "operational",
    description: "S3 Object Lock / Azure Blob immutability / NetApp SnapLock for audit-chain anchors.",
    helpMarkdown:
      "Pick one of:\n- AWS S3 with Object Lock (Compliance mode, 7-year retention)\n- Azure Blob with immutability policy\n- NetApp SnapLock\n- MinIO with retention\n\nEdit `[Service]` block of `vizshift-audit-anchor.service` to upload to your chosen target.",
    docHref: "/docs/audit-integrity.md",
    autoDetect: () => manualCheck("Operator must confirm the anchor target is immutable."),
  },
  {
    id: "windows-sidecars",
    title: "Windows sidecar tier provisioned",
    category: "Infrastructure",
    severity: "operational",
    description: "Power BI Desktop + pbi-tools + Tabular Editor 2 on Windows VMs for PBIX validation.",
    helpMarkdown:
      "Provision from the Packer gold image at `deploy/sidecar-vm/`. For air-gapped Windows tiers see `docs/sidecar-airgapped.md`.\n\nWithout sidecars, conversion still works — only PBIX-Desktop validation and per-page visual fidelity scoring are skipped.",
    docHref: "/docs/postprocess-sidecar.md",
    autoDetect: () =>
      manualCheck("If you need PBIX visual fidelity scoring, provision Windows sidecars; otherwise mark intentionally skipped."),
  },
  {
    id: "waf",
    title: "WAF in front of ingress",
    category: "Network",
    severity: "operational",
    description: "Enterprise WAF (F5 ASM, Azure Front Door, AWS WAF, Cloudflare).",
    helpMarkdown:
      "The in-app rate limiters are belt-and-suspenders, not a substitute for an enterprise WAF. Wire your standard WAF in front of nginx/F5 with the OWASP CRS ruleset enabled.",
    autoDetect: () => manualCheck("Confirm WAF is in the request path."),
  },
  {
    id: "dr-exercise",
    title: "Signed disaster-recovery exercise completed",
    category: "Operations",
    severity: "operational",
    description: "First end-to-end DR exercise with three signatures (Operator / DR Lead / Auditor).",
    helpMarkdown:
      "Run on the rehearsal cluster:\n\n```bash\nbash scripts/dr-exercise.sh\n```\n\nArchive the resulting `evidence/dr-YYYY-MM-DDTHHMMSSZ.md` to the WORM bucket. Collect three signatures.",
    docHref: "/docs/dr-runbook.md",
    autoDetect: () => manualCheck("Mark complete when the signed evidence file is archived."),
  },
  {
    id: "pilot-charter",
    title: "Pilot charter signed",
    category: "Governance",
    severity: "operational",
    description: "60-day pilot charter signed by CoE sponsor / platform owner / auditor / Privacy Office.",
    helpMarkdown:
      "Copy `docs/pilot-charter.md` to `docs/pilot-charter-signed.md`, fill in scope + cohort + roster + week-8 go/no-go date, and collect four signatures.",
    docHref: "/docs/pilot-charter.md",
    autoDetect: () => manualCheck("Mark complete when the four signatures are on file."),
  },
  {
    id: "phi-policy",
    title: "AI PHI policy commissioned",
    category: "AI",
    severity: "operational",
    description:
      "Pick block / redact / allow mode and tune patterns for outbound AI calls. Verifies itself the moment a policy is saved.",
    helpMarkdown:
      "Open the in-app admin page:\n\n→ [Admin → PHI Policy](/admin/phi-policy)\n\nDefault is `block`. Tune MRN patterns and the names allowlist for your tenant, then save. Every policy change is audited — and this check turns green on its own once a saved policy exists.",
    docHref: "/docs/ai-governance.md",
    autoDetect: checkPhiPolicy,
  },
  {
    id: "data-platform-stability",
    title: "Data platform stability reviewed",
    category: "Data",
    severity: "operational",
    description:
      "Customer data platform (warehouse / lakehouse / source databases) endpoints and transition sequencing confirmed stable enough to bind converted reports against.",
    helpMarkdown:
      "Converted reports bind to whatever the QVD Source Registry points at. If the customer's data platform is mid-transition (e.g. moving to a Fabric Warehouse), confirm with the data-platform owner before cutover:\n\n" +
      "1. **Endpoint stability** — will the servers/databases (or Fabric Warehouse SQL endpoints) referenced by registry mappings survive the transition? If not, plan a registry re-point + re-download; converted visuals and DAX are untouched by a backend move.\n" +
      "2. **Historical data** — for sources the upstream API can't backfill, agree the one-time bulk export (Parquet/CSV snapshot or a staging database) and register it as the mapping target.\n" +
      "3. **Placeholder burn-down** — tables still carrying placeholder M have no upstream yet; sequence their registry mappings before go-live rather than shipping structure-only reports.\n\n" +
      "Acknowledge this check once the data-platform owner has confirmed the above — record who confirmed and when in the note.",
    docHref: "/docs/pilot-brief-data-layer.md",
    autoDetect: () =>
      manualCheck("Confirm endpoints + sequencing with the data-platform owner, then mark reviewed."),
  },
  {
    id: "connection-readiness",
    title: "Data connections verified",
    category: "Data",
    severity: "operational",
    description:
      "Every QVD Source Registry upstream swept with the credentialed probe; sign-ins verified wherever a read-only probe credential is stored.",
    helpMarkdown:
      "The connection sweep probes every registry upstream and reports each connection in the shared five-word vocabulary:\n\n" +
      "- **Signed in** — the app authenticated with the stored read-only probe credential and confirmed the target. The only green.\n" +
      "- **Reachable only** — something answered, but sign-in was NOT verified (TCP-only, or a file readable from the app server — the gateway machine's view is a different filesystem). Store a read-only probe credential (registry → Retarget dialog) to upgrade this to a real verification.\n" +
      "- **Failed** — unreachable, target missing, or probe error.\n" +
      "- **Not supported** — this kind can't be probed from the app at all; it is verified at Power BI refresh time.\n\n" +
      "Run a sweep from **Data Connections** (/admin/data-connections) or the registry's Validate button; the nightly drift job refreshes it automatically. Export the evidence pack (CSV/PDF, including the gateway prerequisites checklist) from the same page for the cutover meeting.\n\n" +
      "This signal is advisory and never blocks go-live: Power BI refresh uses credentials configured in the Power BI service or on the gateway, so an unverified-but-reachable source can still be a deliberate choice. Acknowledge with a note if you accept the current state.",
    autoDetect: checkConnectionReadiness,
  },
];

// ──────────────────────────────────────────────────────────────────────
// Snapshot computation
// ──────────────────────────────────────────────────────────────────────

async function loadAck(checkId: string): Promise<AckRecord | null> {
  try {
    const row = await storage.getAppSetting(`${ACK_KEY_PREFIX}${checkId}`);
    if (!row) return null;
    const decrypted = decryptSecret(row.value);
    const parsed = JSON.parse(decrypted) as AckRecord;
    if (typeof parsed?.ackedAt !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function computeEffective(status: CheckStatus, acked: AckRecord | null): CheckStatus {
  if (status === "pass") return "pass";
  if (acked && (status === "manual" || status === "warn")) return "pass";
  return status;
}

export async function evaluateCheck(def: CheckDefinition): Promise<CheckDetectionResult> {
  try {
    return await Promise.resolve(def.autoDetect());
  } catch (e) {
    return { status: "warn", detail: `Auto-detect threw: ${(e as Error).message}` };
  }
}

/**
 * Fold the live comparator config + the most-recent sampled job into the
 * honest, non-blocking measured-fidelity signal. Never throws — any
 * failure degrades to the "not yet proven / heuristic" state so a broken
 * comparator config can never break the readiness page itself.
 */
export async function computeMeasuredFidelitySignal(): Promise<MeasuredFidelitySignal> {
  try {
    const readiness = await resolveMeasureFidelityReadinessLive();
    const latest = await storage
      .getLatestMeasureFidelityAggregate()
      .catch(() => null);
    const verdict = verdictForAggregate(latest?.aggregate ?? null);
    return {
      configResolved: readiness.wouldRun,
      measured: verdict.measured,
      verdictLabel: verdict.label,
      dataPct: verdict.dataPct,
      samplingDensity: readiness.samplingDensity,
      xmlaEndpointResolved: readiness.xmlaEndpointResolved,
      qlikUrlResolved: readiness.qlikUrlResolved,
      qlikUrlSource: readiness.qlikUrlSource,
      blockers: readiness.blockers,
      warnings: readiness.warnings,
      lastRun: latest
        ? {
            jobId: latest.jobId,
            capturedAt:
              latest.capturedAt instanceof Date
                ? latest.capturedAt.toISOString()
                : String(latest.capturedAt),
            matched: latest.aggregate.matched,
            mismatched: latest.aggregate.mismatched,
            qlikErrors: latest.aggregate.qlikErrors,
            pbixErrors: latest.aggregate.pbixErrors,
          }
        : null,
    };
  } catch {
    return {
      configResolved: false,
      measured: false,
      verdictLabel: "Heuristic estimate",
      dataPct: null,
      samplingDensity: "off",
      xmlaEndpointResolved: false,
      qlikUrlResolved: false,
      qlikUrlSource: null,
      blockers: [],
      warnings: [],
      lastRun: null,
    };
  }
}

export async function computeReadiness(): Promise<ReadinessSnapshot> {
  const computedAt = new Date().toISOString();
  const results: CheckResult[] = [];
  for (const def of CHECKS) {
    const detection = await evaluateCheck(def);
    const acked = await loadAck(def.id);
    const effective = computeEffective(detection.status, acked);
    results.push({
      id: def.id,
      title: def.title,
      category: def.category,
      severity: def.severity,
      description: def.description,
      helpMarkdown: def.helpMarkdown,
      docHref: def.docHref,
      status: detection.status,
      detail: detection.detail,
      acked,
      effectiveStatus: effective,
      // Evidence timestamp: the check's own (probe/sweep/audit/save time)
      // when it has one, else the moment this snapshot measured it.
      verifiedAt: detection.verifiedAt,
    });
  }
  const total = results.length;
  const ready = results.filter((r) => r.effectiveStatus === "pass").length;
  const blocking = results.filter(
    (r) => r.severity === "critical" && r.effectiveStatus !== "pass",
  ).length;
  const acknowledged = results.filter((r) => r.acked !== null).length;
  const measuredFidelity = await computeMeasuredFidelitySignal();
  return {
    total,
    ready,
    blocking,
    acknowledged,
    environment: isProd() ? "production" : "development",
    checks: results,
    measuredFidelity,
    computedAt,
  };
}

/**
 * Build a go-live attestation from a readiness snapshot. This is the honest
 * hard-enforcement chokepoint: the platform REFUSES to emit a "production
 * ready" artifact while any critical check is still blocking. Pure + storage-
 * free so the enforcement rule is unit-testable without a DB.
 */
export function buildReadinessAttestation(
  snapshot: ReadinessSnapshot,
): AttestationResult {
  if (snapshot.blocking > 0) {
    const blockingChecks: BlockingCheckRef[] = snapshot.checks
      .filter((c) => c.severity === "critical" && c.effectiveStatus !== "pass")
      .map((c) => ({ id: c.id, title: c.title, status: c.effectiveStatus }));
    return { ok: false, blocking: snapshot.blocking, blockingChecks };
  }
  return {
    ok: true,
    attestation: {
      attestedAt: new Date().toISOString(),
      environment: snapshot.environment,
      total: snapshot.total,
      ready: snapshot.ready,
      acknowledged: snapshot.acknowledged,
      checks: snapshot.checks.map((c) => ({
        id: c.id,
        title: c.title,
        severity: c.severity,
        effectiveStatus: c.effectiveStatus,
        acked: c.acked,
        verifiedAt: c.verifiedAt,
      })),
      measuredFidelity: snapshot.measuredFidelity ?? null,
    },
  };
}

export function getCheck(id: string): CheckDefinition | undefined {
  return CHECKS.find((c) => c.id === id);
}

// `s` lets the readiness routes run the ack write on a transaction-bound
// storage instance so it commits atomically with its audit row (Task #550);
// defaults to the global storage for every other caller.
export async function setAck(
  checkId: string,
  ackedBy: string | null,
  note: string | null,
  s: Pick<IStorage, "setAppSetting"> = storage,
): Promise<AckRecord> {
  const ack: AckRecord = {
    ackedBy,
    ackedAt: new Date().toISOString(),
    note: note?.trim() || null,
  };
  await s.setAppSetting(
    `${ACK_KEY_PREFIX}${checkId}`,
    encryptSecret(JSON.stringify(ack)),
    ackedBy,
  );
  return ack;
}

export async function clearAck(
  checkId: string,
  s: Pick<IStorage, "deleteAppSetting" | "getAppSetting"> = storage,
): Promise<boolean> {
  // Read-then-delete rides the caller's transaction when `s` is the
  // transaction-bound storage of an audited mutation, so the answer is
  // race-free there. Returning false lets the route skip the audit row —
  // clearing an ack that does not exist must not mint a chain entry
  // claiming an unack happened.
  const existing = await s.getAppSetting(`${ACK_KEY_PREFIX}${checkId}`);
  if (!existing) return false;
  await s.deleteAppSetting(`${ACK_KEY_PREFIX}${checkId}`);
  return true;
}
