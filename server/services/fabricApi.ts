/**
 * Task #469 — Fabric REST API client for VizShift-driven data movement.
 *
 * Drives Microsoft's own tooling (Copy job items) against a customer
 * workspace: create item → run on demand → poll the job instance. All
 * endpoint shapes come from Microsoft Learn (verified 2026-08-22, see
 * `@shared/fabricMovement` for the page list); nothing here invents a
 * schema. Every function returns a discriminated union instead of
 * throwing, and every failure carries the Fabric error verbatim (scrubbed
 * of PEM material) so operators see Microsoft's reason, not a paraphrase.
 *
 * Token modes reuse the registry probe's Entra vocabulary (Task #418):
 * client_secret / certificate / default_azure — but with the Fabric API
 * scope (`https://api.fabric.microsoft.com/.default`), NOT the SQL scope
 * the warehouse probe uses. The two audiences are different resources;
 * a database.windows.net token is useless against api.fabric.microsoft.com.
 *
 * Corporate proxies: calls go through global `fetch`, which boot wires to
 * undici's EnvHttpProxyAgent when HTTP(S)_PROXY is set (server/proxySupport.ts),
 * so movement traffic honors the same outbound proxy as AI calls.
 */

import {
  normalizeFabricAuthMode,
  scrubPemMaterial,
  type FabricAuthMode,
} from "@shared/fabricProbeAuth";
import { MINIMAL_COPY_JOB_CONTENT, untrustedFabricSqlHostReason } from "@shared/fabricMovement";

// ─── Dev/e2e-only base override (Task #488) ─────────────────────────────
// Browser e2e specs point movement traffic at a local stub Fabric server
// via FABRIC_API_TEST_BASE. Fail-closed by POSITIVE allowlist: the
// override activates only when NODE_ENV is exactly "development" or
// "test" AND no shared-deployment marker is present (REPLIT_DEPLOYMENT /
// PORTAL_ONLY — the same markers the shared gate enforces on). Every
// other boot — production, unset, misspelled, unknown — keeps the real
// origin and says the variable was ignored.
const FABRIC_TEST_BASE_OVERRIDE = (() => {
  const raw = process.env.FABRIC_API_TEST_BASE;
  if (!raw) return null;
  const devLikeBoot =
    process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  const deployedSurface =
    !!process.env.REPLIT_DEPLOYMENT || process.env.PORTAL_ONLY === "true";
  if (!devLikeBoot || deployedSurface) {
    console.warn(
      "[fabricApi] FABRIC_API_TEST_BASE is set but this is not an allowlisted dev/test boot — override IGNORED, using the real Fabric API origin",
    );
    return null;
  }
  return raw.replace(/\/+$/, "");
})();
if (FABRIC_TEST_BASE_OVERRIDE) {
  console.warn(
    `[fabricApi] FABRIC_API_TEST_BASE override active — ALL Fabric API calls go to ${FABRIC_TEST_BASE_OVERRIDE} (dev/e2e only; never on production or deployed surfaces)`,
  );
}

export const FABRIC_API_BASE = FABRIC_TEST_BASE_OVERRIDE
  ? `${FABRIC_TEST_BASE_OVERRIDE}/v1`
  : "https://api.fabric.microsoft.com/v1";
export const FABRIC_API_SCOPE = "https://api.fabric.microsoft.com/.default";

/** Job instance states documented for the core job scheduler. */
export const FABRIC_JOB_STATUSES = [
  "NotStarted",
  "InProgress",
  "Completed",
  "Failed",
  "Cancelled",
  "Deduped",
] as const;
export type FabricJobStatus = (typeof FABRIC_JOB_STATUSES)[number];

export interface FabricMovementCredential {
  authMode?: string;
  tenantId?: string;
  clientId?: string;
  clientSecret?: string;
  certificatePem?: string;
}

export type FabricTokenResult =
  | { token: string; expiresOnTimestamp?: number }
  | { error: string };

type CredentialLike = {
  getToken: (
    scope: string,
  ) => Promise<{ token: string; expiresOnTimestamp?: number } | null>;
};

export interface FabricApiDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Test seam: replaces the @azure/identity credential construction. */
  credentialFactory?: (
    mode: FabricAuthMode,
    cred: FabricMovementCredential,
  ) => Promise<CredentialLike>;
  /** Wall-clock budget for LRO/definition polling (default 60s). */
  lroBudgetMs?: number;
}

function withDeadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    (timer as unknown as { unref?: () => void }).unref?.();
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

async function defaultCredentialFactory(
  mode: FabricAuthMode,
  cred: FabricMovementCredential,
): Promise<CredentialLike> {
  if (FABRIC_TEST_BASE_OVERRIDE) {
    // Stub mode never talks to Entra; the stub accepts any bearer token.
    // Field validation still ran above, so missing-field honesty holds.
    return { getToken: async () => ({ token: "e2e-stub-token" }) };
  }
  const identity = await import("@azure/identity");
  if (mode === "client_secret") {
    return new identity.ClientSecretCredential(
      cred.tenantId ?? "",
      cred.clientId ?? "",
      cred.clientSecret ?? "",
    );
  }
  if (mode === "certificate") {
    return new identity.ClientCertificateCredential(cred.tenantId ?? "", cred.clientId ?? "", {
      certificate: cred.certificatePem ?? "",
    });
  }
  // default_azure — managed identity or AZURE_* environment variables. A
  // user-assigned managed identity's client ID rides in clientId (optional).
  const miClientId = cred.clientId?.trim();
  return new identity.DefaultAzureCredential(
    miClientId ? { managedIdentityClientId: miClientId } : {},
  );
}

/**
 * Acquire an Entra access token for the Fabric REST API. Mirrors the
 * registry probe's mode handling: missing fields fail fast with an
 * actionable message; nothing throws; PEM material is scrubbed at the
 * source because these strings land in API responses and audit details.
 */
export async function acquireFabricApiToken(
  cred: FabricMovementCredential,
  timeoutMs: number,
  deps: FabricApiDeps = {},
): Promise<FabricTokenResult> {
  return acquireFabricToken(cred, FABRIC_API_SCOPE, timeoutMs, deps);
}

/**
 * Scope-parameterized variant (Task #491): the arrival-verification row
 * count speaks TDS to the lakehouse SQL analytics endpoint, which is a
 * DIFFERENT Entra resource (`https://database.windows.net/.default`) than
 * the Fabric REST API — a token for one audience is useless against the
 * other. Same modes, same field validation, same PEM scrubbing; only the
 * requested audience changes.
 */
export async function acquireFabricToken(
  cred: FabricMovementCredential,
  scope: string,
  timeoutMs: number,
  deps: FabricApiDeps = {},
): Promise<FabricTokenResult> {
  const mode = normalizeFabricAuthMode(cred.authMode);
  if (mode === "client_secret") {
    if (!cred.tenantId?.trim() || !cred.clientId?.trim() || !cred.clientSecret) {
      return {
        error:
          "entra_token_failed: stored movement credential is missing tenantId / clientId / clientSecret — service-principal sign-in needs all three",
      };
    }
  }
  if (mode === "certificate") {
    if (!cred.tenantId?.trim() || !cred.clientId?.trim() || !cred.certificatePem?.trim()) {
      return {
        error:
          "entra_token_failed: stored movement credential is missing tenantId / clientId / PEM certificate — certificate sign-in needs all three",
      };
    }
  }
  try {
    const factory = deps.credentialFactory ?? defaultCredentialFactory;
    const credential = await factory(mode, cred);
    const token = await withDeadline(
      credential.getToken(scope),
      timeoutMs,
      "Entra token acquisition",
    );
    if (!token?.token) {
      return { error: "entra_token_failed: the credential returned no access token" };
    }
    // Expiry rides along when the provider reported one (Task #492: the
    // poll-weight token cache refuses to serve a token near expiry).
    return {
      token: token.token,
      ...(typeof token.expiresOnTimestamp === "number"
        ? { expiresOnTimestamp: token.expiresOnTimestamp }
        : {}),
    };
  } catch (err) {
    const msg = scrubPemMaterial((err as Error)?.message ?? String(err), cred.certificatePem);
    return { error: `entra_token_failed: ${msg}` };
  }
}

// ─── Low-level request helper ───────────────────────────────────────────

/**
 * Client-side time bounds for every Fabric call. Exported because the
 * movement claim lease depends on them: a claim may only be taken over
 * once the original claimant can no longer be mid-create, so
 * CLAIM_LEASE_MS must exceed the worst-case sum of these bounds along
 * the create path (pinned by a test in the movement route suite).
 */
export const DEFAULT_FABRIC_TIMEOUT_MS = 30_000;
export const DEFAULT_LRO_BUDGET_MS = 60_000;

/**
 * Task #514 — the smallest window worth spending on one more LRO-path
 * request (a status poll or the operation-result fetch). When less than
 * this remains before the window/deadline closes, the honest answer is
 * the existing indeterminate "pending" outcome — never a doomed
 * sub-second authenticated call, and never a request whose own timeout
 * would run past the promised bound.
 */
export const MIN_LRO_REQUEST_MS = 1_000;
/** Overall cap for a whole adopt-by-name item listing (all pages). */
export const DEFAULT_LIST_BUDGET_MS = 45_000;

interface FabricResponse {
  status: number;
  headers: { get(name: string): string | null };
  json: unknown;
}

/**
 * Format a Fabric ErrorResponse body honestly: `errorCode: message`
 * when Microsoft supplied one, otherwise the bare HTTP status. Never
 * substitutes a friendlier guess for what the API actually said.
 */
export function formatFabricError(status: number, body: unknown): string {
  const b = body as { errorCode?: unknown; message?: unknown } | null | undefined;
  const code = typeof b?.errorCode === "string" ? b.errorCode : undefined;
  const message = typeof b?.message === "string" ? b.message : undefined;
  if (code && message) return `Fabric API ${status} — ${code}: ${message}`;
  if (message) return `Fabric API ${status} — ${message}`;
  if (code) return `Fabric API ${status} — ${code}`;
  return `Fabric API ${status} — no error body returned`;
}

// ─── Throttling (Task #507) ─────────────────────────────────────────────
//
// Microsoft signals throttling with HTTP 429 (optionally a Retry-After
// header) and, on some workloads, an explicit throttle errorCode. A
// throttled request was REJECTED BEFORE doing any work, so — unlike a
// 5xx or transport loss — retrying it can never duplicate anything.

/** Fabric/Power BI errorCodes that mean "throttled", per Microsoft docs.
 * Exported (Task #513) so the pilot evidence surfaces — the admin
 * throttle-observations endpoint and scripts/pilot-throttle-burst.ts —
 * compare what a real tenant emits against this exact list. */
export const FABRIC_THROTTLE_ERROR_CODES = new Set(["TooManyRequests", "RequestBlocked", "Throttled"]);

/** Marks a failure as throttling; `retryAfterMs` only when Microsoft sent Retry-After. */
export interface FabricThrottleInfo {
  retryAfterMs?: number;
}

/** Parse a Retry-After header (delta-seconds or HTTP-date) into milliseconds. */
export function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  // Any other numeric-looking value ("-1", "+5", "3.5") is a malformed
  // delta-seconds, NOT an HTTP-date — Date.parse would happily read "-1"
  // as a year and turn a garbage header into an instant (0ms) retry.
  // Invalid values fall back to normal backoff instead.
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return undefined;
}

/**
 * Task #513 — the wire form of a Retry-After header, for the throttle
 * evidence record. Mirrors parseRetryAfterMs branch-for-branch so the two
 * can never disagree (pinned by a test): a header parses to a wait exactly
 * when its form is "delta-seconds" or "http-date".
 */
export type RetryAfterForm = "absent" | "delta-seconds" | "http-date" | "unparseable";
function fabricThrottleOf(res: FabricResponse): FabricThrottleInfo | undefined {
  const code = fabricErrorCodeOf(res.json);
  const throttled =
    res.status === 429 || (code !== undefined && FABRIC_THROTTLE_ERROR_CODES.has(code));
  if (!throttled) return undefined;
  const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
  return retryAfterMs === undefined ? {} : { retryAfterMs };
}

export const THROTTLE_MAX_RETRIES = 3;
export const THROTTLE_BASE_DELAY_MS = 2_000;
export const THROTTLE_MAX_DELAY_MS = 15_000;

/**
 * Retry an attempt whose result reports throttling, honoring Retry-After
 * exactly when Microsoft sent one (bounded exponential backoff when it
 * didn't), within a hard deadline. Returns the LAST result plus whether
 * the throttle outlasted the retry budget — the caller decides what an
 * exhausted throttle means (it is NOT a failure: nothing was attempted
 * that Microsoft accepted).
 *
 * A wait that cannot finish before the deadline is never slept — the
 * attempt is reported exhausted immediately instead of burning the
 * remaining budget on a sleep that can't be followed by a retry.
 */
export async function withThrottleRetries<T>(
  attempt: () => Promise<T>,
  throttleOf: (result: T) => FabricThrottleInfo | undefined,
  opts: {
    deadline: number;
    sleep?: (ms: number) => Promise<void>;
    maxRetries?: number;
  },
): Promise<{ result: T; throttleExhausted: boolean }> {
  const sleep = opts.sleep ?? defaultSleep;
  const maxRetries = opts.maxRetries ?? THROTTLE_MAX_RETRIES;
  let result = await attempt();
  for (let retry = 0; ; retry += 1) {
    const throttle = throttleOf(result);
    if (!throttle) return { result, throttleExhausted: false };
    if (retry >= maxRetries) return { result, throttleExhausted: true };
    const waitMs =
      throttle.retryAfterMs !== undefined
        ? Math.max(0, throttle.retryAfterMs)
        : Math.min(THROTTLE_BASE_DELAY_MS * 2 ** retry, THROTTLE_MAX_DELAY_MS);
    if (Date.now() + waitMs >= opts.deadline) return { result, throttleExhausted: true };
    await sleep(waitMs);
    // Recheck after sleeping: a zero-delay Retry-After at the deadline
    // edge (or a sleep that overran) must not start a retry attempt past
    // the deadline. The last throttled result is still the truth.
    if (Date.now() >= opts.deadline) return { result, throttleExhausted: true };
    result = await attempt();
  }
}

/** One observed throttle signal: the raw wire form + what our parser made of it. */
export interface FabricThrottleObservation {
  /** ISO timestamp of the observation. */
  at: string;
  method: string;
  /** URL path only — the origin is always the Fabric API base. */
  path: string;
  status: number;
  /** Microsoft's errorCode verbatim (null when the body carried none). */
  errorCode: string | null;
  /** null when no errorCode came back; else whether it is in FABRIC_THROTTLE_ERROR_CODES. */
  errorCodeInKnownList: boolean | null;
  /** The Retry-After header verbatim (null when absent). */
  retryAfterRaw: string | null;
  retryAfterForm: RetryAfterForm;
  /** What parseRetryAfterMs made of it — null when absent or unparseable (backoff fallback). */
  retryAfterParsedMs: number | null;
}
async function fabricFetch(
  deps: FabricApiDeps,
  token: string,
  method: string,
  url: string,
  body: unknown,
  timeoutMs: number,
): Promise<FabricResponse | { transportError: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  (timer as unknown as { unref?: () => void }).unref?.();
  try {
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    let json: unknown;
    const text = await res.text();
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    const out: FabricResponse = { status: res.status, headers: res.headers, json };
    // Task #513 — every Fabric call flows through here, so this is the one
    // chokepoint where a real throttle's wire form can be captured no
    // matter which operation it hit (create, run, poll, list, definition).
    recordThrottleObservationIfAny(method, url, out);
    return out;
  } catch (err) {
    const msg = (err as Error)?.name === "AbortError"
      ? `request to Fabric timed out after ${timeoutMs}ms`
      : ((err as Error)?.message ?? String(err));
    return { transportError: `fabric_unreachable: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * LRO Location URLs (and anything derived from them) are fetched WITH the
 * Fabric bearer token attached, so a hostile or mangled Location must
 * never become an authenticated request to an arbitrary host (SSRF +
 * token disclosure). Only the documented Fabric API origin is trusted;
 * anything else is refused with an honest error instead of followed.
 */
export function isTrustedFabricUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (FABRIC_TEST_BASE_OVERRIDE) {
      // Stub mode (never production): only the stub's own origin is
      // trusted, so the SSRF posture is preserved even in tests.
      return u.origin === new URL(FABRIC_TEST_BASE_OVERRIDE).origin;
    }
    return u.protocol === "https:" && u.hostname === "api.fabric.microsoft.com";
  } catch {
    return false;
  }
}

const UNTRUSTED_LOCATION_ERROR =
  "fabric_untrusted_location: Fabric returned an operation URL on an unexpected host — refusing to send credentials to it";

/**
 * Follow a Fabric long-running operation (202 + Location) until it
 * settles. Returns the terminal operation body or an honest error;
 * bounded by `lroBudgetMs` so a stuck operation can't hang a request.
 */
async function awaitLro(
  deps: FabricApiDeps,
  token: string,
  location: string,
  retryAfterHeader: string | null,
  timeoutMs: number,
  deadlineAt?: number,
): Promise<
  | { ok: true; resultUrl: string }
  // `definitive` = Fabric itself reported the operation Failed/Cancelled
  // (nothing was created); absent = the outcome is unknown (poll lost,
  // budget exhausted) and the operation may still have succeeded.
  | { ok: false; error: string; definitive?: boolean }
> {
  if (!isTrustedFabricUrl(location)) {
    return { ok: false, error: UNTRUSTED_LOCATION_ERROR };
  }
  const sleep = deps.sleep ?? defaultSleep;
  const budget = deps.lroBudgetMs ?? DEFAULT_LRO_BUDGET_MS;
  const started = Date.now();
  // The polling window is the LRO budget, further capped by the caller's
  // absolute deadline (a bulk pass must end on time even while Fabric is
  // still settling — "pending" is the honest answer, not a longer wait).
  const endAt =
    deadlineAt === undefined ? started + budget : Math.min(started + budget, deadlineAt);
  // Honor a valid initial Retry-After exactly (delta-seconds or HTTP-date,
  // floored at 1s, never shortened); fall back to 2s only when the header
  // is absent or malformed.
  const initialRetryAfter = parseRetryAfterMs(retryAfterHeader);
  let waitMs = initialRetryAfter === undefined ? 2_000 : Math.max(initialRetryAfter, 1_000);
  for (;;) {
    // The next wait must FIT before the window closes — sleeping first and
    // checking afterwards would schedule one more authenticated poll
    // beyond the promised budget/deadline.
    const pending = () => ({
      ok: false as const,
      error: `fabric_operation_pending: the operation did not settle within ${Math.max(0, Math.round((endAt - started) / 1000))}s — check the workspace in Fabric before retrying`,
    });
    if (Date.now() + waitMs > endAt) return pending();
    await sleep(waitMs);
    // Recheck after waking: a sleep that overran (timer/event-loop lag)
    // must not issue one more authenticated poll past the window.
    if (Date.now() >= endAt) return pending();
    // Task #514 — the poll is a real request too: its timeout must fit
    // what remains of the window, or a poll fired near the edge would
    // wait its full per-request timeout PAST the promised bound. A
    // remainder too small for a real request ends pending instead.
    const pollTimeoutMs = Math.min(timeoutMs, endAt - Date.now());
    if (pollTimeoutMs < MIN_LRO_REQUEST_MS) return pending();
    const res = await fabricFetch(deps, token, "GET", location, undefined, pollTimeoutMs);
    if ("transportError" in res) return { ok: false, error: res.transportError };
    const pollThrottle = fabricThrottleOf(res);
    if (pollThrottle) {
      // Task #507 — a throttled POLL (HTTP 429 or a known throttle
      // errorCode on any status) says nothing about the operation's
      // outcome; failing here would abandon an operation that may be
      // succeeding. Honor a valid Retry-After exactly (never shortened —
      // polling EARLIER than Microsoft instructed is the one wrong move);
      // bounded doubling only when the header is absent or malformed. The
      // top-of-loop fit check keeps any wait inside the window.
      waitMs =
        pollThrottle.retryAfterMs === undefined
          ? Math.min(Math.max(waitMs * 2, 1_000), 10_000)
          : Math.max(pollThrottle.retryAfterMs, 1_000);
      continue;
    }
    if (res.status !== 200) return { ok: false, error: formatFabricError(res.status, res.json) };
    const status = (res.json as { status?: unknown } | undefined)?.status;
    if (status === "Succeeded") return { ok: true, resultUrl: `${location}/result` };
    if (status === "Failed" || status === "Cancelled") {
      const err = (res.json as { error?: { errorCode?: string; message?: string } })?.error;
      return {
        ok: false,
        definitive: true,
        error: err?.message
          ? `Fabric operation ${String(status)} — ${err.errorCode ?? "unknown"}: ${err.message}`
          : `Fabric operation ${String(status)} with no error detail`,
      };
    }
    waitMs = Math.min(waitMs * 2, 10_000);
  }
}

// ─── Copy job operations ────────────────────────────────────────────────

export type CreateCopyJobResult =
  | { ok: true; itemId: string }
  /**
   * `indeterminate` = Fabric may have created the item even though this
   * call failed (lost response, 5xx, accepted-then-untracked LRO). The
   * caller must NOT treat such a failure as "nothing happened" — a blind
   * retry can create a duplicate item. Recovery is adopt-by-name: the
   * display name is deterministic per mapping, so a later create looks
   * the item up first. Absent = Fabric definitively did not create it.
   *
   * `status` = the HTTP status when Fabric itself answered the create
   * POST with a definitive rejection (the direct 4xx path only). Lets
   * callers recognize a 403 role refusal without parsing the message.
   *
   * `throttled` = the rejection was Microsoft throttling (Task #507).
   * Only ever set on the definitive-rejection path — never alongside
   * `indeterminate` — so a throttled create is always safe to retry.
   */
  | { ok: false; error: string; indeterminate?: true; status?: number; throttled?: FabricThrottleInfo };

/**
 * Create a Copy job item with the minimal documented definition. 201 →
 * item body; 202 → LRO poll → operation result. An accepted-but-idless
 * outcome is an error, never a fabricated id.
 */
export async function createCopyJobItem(
  args: {
    token: string;
    workspaceId: string;
    displayName: string;
    description?: string;
    contentJson: unknown;
    timeoutMs?: number;
    /**
     * Absolute cap on how long the accepted-create (202) LRO may keep
     * polling — bulk passes hand in their pass deadline so one slow
     * operation cannot hold the whole pass hostage. When the window
     * closes the result is an honest indeterminate "pending", never a
     * fabricated success or failure.
     */
    deadlineAt?: number;
  },
  deps: FabricApiDeps = {},
): Promise<CreateCopyJobResult> {
  const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
  const body = {
    displayName: args.displayName,
    ...(args.description ? { description: args.description } : {}),
    definition: {
      parts: [
        {
          path: "copyjob-content.json",
          payload: Buffer.from(JSON.stringify(args.contentJson, null, 2), "utf8").toString(
            "base64",
          ),
          payloadType: "InlineBase64",
        },
      ],
    },
  };
  const res = await fabricFetch(
    deps,
    args.token,
    "POST",
    `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/copyJobs`,
    body,
    timeoutMs,
  );
  // The POST may have reached Fabric even when the response never came
  // back — a transport failure on a create is outcome-unknown.
  if ("transportError" in res) return { ok: false, error: res.transportError, indeterminate: true };
  if (res.status === 201 || res.status === 200) {
    const id = (res.json as { id?: unknown } | undefined)?.id;
    if (typeof id === "string" && id) return { ok: true, itemId: id };
    return {
      ok: false,
      error: "Fabric returned success but no item id — refusing to guess",
      indeterminate: true,
    };
  }
  if (res.status === 202) {
    // Fabric ACCEPTED the create: from here on, every failure mode except
    // an explicit operation Failed/Cancelled leaves the item possibly (or
    // even certainly) existing — flag them all outcome-unknown.
    const location = res.headers.get("location") ?? res.headers.get("Location");
    if (!location) {
      return {
        ok: false,
        error: "Fabric accepted the create (202) but sent no operation URL — cannot confirm the item exists",
        indeterminate: true,
      };
    }
    const lro = await awaitLro(
      deps,
      args.token,
      location,
      res.headers.get("retry-after"),
      timeoutMs,
      args.deadlineAt,
    );
    if (!lro.ok) {
      return lro.definitive
        ? { ok: false, error: lro.error }
        : { ok: false, error: lro.error, indeterminate: true };
    }
    // Task #514 — the result fetch is a real Fabric request too: it must
    // fit what remains of the caller's absolute deadline, exactly like
    // every poll. The operation Succeeded, so the item exists — running
    // out of time here is the same honest indeterminate outcome as a
    // pending operation (adopt-by-name recovers the id), never a fetch
    // whose timeout runs past the deadline.
    let resultTimeoutMs = timeoutMs;
    if (args.deadlineAt !== undefined) {
      const remainingMs = args.deadlineAt - Date.now();
      if (remainingMs < MIN_LRO_REQUEST_MS) {
        return {
          ok: false,
          error:
            "fabric_operation_pending: the operation succeeded but its result could not be fetched before the caller's deadline — check the workspace in Fabric before retrying",
          indeterminate: true,
        };
      }
      resultTimeoutMs = Math.min(timeoutMs, remainingMs);
    }
    const result = await fabricFetch(
      deps,
      args.token,
      "GET",
      lro.resultUrl,
      undefined,
      resultTimeoutMs,
    );
    if ("transportError" in result) {
      return { ok: false, error: result.transportError, indeterminate: true };
    }
    const id = (result.json as { id?: unknown } | undefined)?.id;
    if (result.status === 200 && typeof id === "string" && id) return { ok: true, itemId: id };
    return {
      ok: false,
      error:
        result.status === 200
          ? "Fabric operation succeeded but the result carried no item id — check the workspace in Fabric"
          : formatFabricError(result.status, result.json),
      // The LRO reported Succeeded — the item exists; only its id is lost.
      indeterminate: true,
    };
  }
  // A 4xx is Fabric definitively rejecting the create; a 5xx leaves the
  // outcome unknown.
  if (res.status >= 500) {
    return { ok: false, error: formatFabricError(res.status, res.json), indeterminate: true };
  }
  const throttled = fabricThrottleOf(res);
  return {
    ok: false,
    error: formatFabricError(res.status, res.json),
    status: res.status,
    ...(throttled ? { throttled } : {}),
  };
}

export type ListCopyJobItemsResult =
  | { ok: true; items: Array<{ id: string; displayName: string }> }
  /**
   * `status` = the HTTP status when Fabric itself rejected a page request
   * (absent for transport loss, budget exhaustion, or malformed pages).
   */
  | { ok: false; error: string; status?: number };

/**
 * List the Copy job items in a workspace (id + display name only). Used
 * to recover a create whose outcome was lost: movement display names are
 * deterministic per mapping, so an orphaned item is found by exact name
 * and adopted instead of duplicated. Pagination follows `continuationUri`
 * only on the trusted Fabric host, bounded by BOTH a page cap and an
 * overall time budget — the whole lookup must provably end well before
 * the movement claim lease can expire, or a takeover could overlap a
 * still-running lookup+create and double-create (the lease invariant
 * test sums this budget, not a per-page timeout).
 */
export async function listCopyJobItems(
  args: { token: string; workspaceId: string; timeoutMs?: number; budgetMs?: number },
  deps: FabricApiDeps = {},
): Promise<ListCopyJobItemsResult> {
  const perPageTimeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
  const budgetMs = args.budgetMs ?? DEFAULT_LIST_BUDGET_MS;
  const deadline = Date.now() + budgetMs;
  let url = `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/items?type=CopyJob`;
  const items: Array<{ id: string; displayName: string }> = [];
  for (let page = 0; page < 20; page++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return {
        ok: false,
        error: `fabric_list_budget_exhausted: the item list did not terminate within ${Math.round(budgetMs / 1000)}s — refusing an unbounded scan`,
      };
    }
    const res = await fabricFetch(
      deps,
      args.token,
      "GET",
      url,
      undefined,
      Math.min(perPageTimeoutMs, remaining),
    );
    if ("transportError" in res) return { ok: false, error: res.transportError };
    if (res.status !== 200) {
      return { ok: false, error: formatFabricError(res.status, res.json), status: res.status };
    }
    const body = res.json as { value?: unknown; continuationUri?: unknown } | undefined;
    if (!Array.isArray(body?.value)) {
      return {
        ok: false,
        error: "Fabric returned an item list without a value array — refusing to guess",
      };
    }
    for (const raw of body.value) {
      const it = raw as { id?: unknown; displayName?: unknown } | null | undefined;
      if (typeof it?.id === "string" && typeof it?.displayName === "string") {
        items.push({ id: it.id, displayName: it.displayName });
      }
    }
    const next = typeof body?.continuationUri === "string" ? body.continuationUri : null;
    if (!next) return { ok: true, items };
    if (!isTrustedFabricUrl(next)) return { ok: false, error: UNTRUSTED_LOCATION_ERROR };
    url = next;
  }
  return { ok: false, error: "Fabric item list did not terminate within 20 pages — refusing an unbounded scan" };
}

// ─── Workspace-access pre-flight (Task #484) ─────────────────────────────

export type ListWorkspaceItemsResult =
  | { ok: true }
  /** `status` = the HTTP status when Fabric itself rejected the request (absent for transport loss). */
  | { ok: false; error: string; status?: number };

/**
 * Lightweight, non-destructive workspace-access probe: GET the FIRST page
 * of the workspace's item list with the movement SP's token. A pass proves
 * the Entra token is accepted, the tenant lets service principals call the
 * Fabric API, and the workspace is visible to this principal (Viewer role
 * or higher — Microsoft's List Items call requires only workspace read).
 * It deliberately does NOT paginate: the question is reachability, not
 * enumeration, so one bounded request is the whole check. What a pass can
 * NOT prove: the Contributor role that item creation requires — no
 * documented read-only call distinguishes Viewer from Contributor, so
 * callers must say so instead of overclaiming.
 */
export async function listWorkspaceItems(
  args: { token: string; workspaceId: string; timeoutMs?: number },
  deps: FabricApiDeps = {},
): Promise<ListWorkspaceItemsResult> {
  const res = await fabricFetch(
    deps,
    args.token,
    "GET",
    `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/items`,
    undefined,
    args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS,
  );
  if ("transportError" in res) return { ok: false, error: res.transportError };
  if (res.status !== 200) {
    return { ok: false, error: formatFabricError(res.status, res.json), status: res.status };
  }
  return { ok: true };
}

export type FabricAccessClassification =
  | "auth"
  | "tenant_setting"
  | "permissions"
  | "unreachable"
  | "unknown";

export interface ClassifiedFabricAccessFailure {
  classification: FabricAccessClassification;
  /** The specific fix, in operator language. The verbatim Fabric/Entra error rides separately. */
  guidance: string;
}

/**
 * Map a failed workspace-access attempt to an actionable diagnosis — the
 * decoder ring for the pilot runbook's deliberate failure cases (M-1 wrong
 * role, M-4 tenant setting off). Single source for the guidance wording:
 * the check route, the create path, and the UI all render these strings.
 *
 * Status codes follow Microsoft's documented behavior for the item APIs:
 *  - 401 = the token was rejected at the door. With a *valid* Entra token
 *    (token acquisition succeeded — `source: "api"`), the canonical cause
 *    is the tenant setting "Service principals can use Fabric APIs" being
 *    disabled or scoped to a group that excludes the app.
 *  - 403 = authenticated but refused. Listing needs only Viewer, so a 403
 *    on the LIST means the principal effectively has no role here.
 *  - 404 = Fabric hides workspaces the caller cannot see, so wrong-GUID
 *    and no-access are honestly indistinguishable from outside.
 * Anything else stays `unknown` — the verbatim error is the answer there.
 */
export function classifyFabricAccessFailure(input: {
  /** `token` = Entra token acquisition failed — Fabric was never reached. */
  source: "token" | "api";
  /** HTTP status when the Fabric API itself answered; absent otherwise. */
  status?: number;
  /** Verbatim error string (already PEM-scrubbed at its source). */
  error: string;
}): ClassifiedFabricAccessFailure {
  if (input.source === "token") {
    return {
      classification: "auth",
      guidance:
        "Entra refused the sign-in, so Fabric was never reached. Check the tenant ID, client ID, and the stored secret or certificate for the movement sign-in — the AADSTS code in the detail names the exact cause (expired secret, wrong tenant, unknown app).",
    };
  }
  if (input.error.startsWith("fabric_unreachable")) {
    return {
      classification: "unreachable",
      guidance:
        "The Fabric API did not answer — a network, proxy, or firewall problem, not a permissions one. Verify this host can reach https://api.fabric.microsoft.com (including any egress proxy), then re-check.",
    };
  }
  if (input.status === 401) {
    return {
      classification: "tenant_setting",
      guidance:
        'Entra issued a token but Fabric rejected the call as unauthorized (HTTP 401). The usual cause is the tenant setting "Service principals can use Fabric APIs" being disabled, or scoped to a security group that excludes this app. Ask a Fabric admin to enable it for this principal (Admin portal → Tenant settings → Developer settings), then re-check.',
    };
  }
  if (input.status === 403) {
    return {
      classification: "permissions",
      guidance:
        "Fabric recognized the sign-in but refused access to this workspace (HTTP 403). Listing items needs only the Viewer role, so this principal likely has no role on the workspace at all. Add it under Workspace → Manage access — and grant Contributor (what Copy-job creation needs), not just Viewer.",
    };
  }
  if (input.status === 404) {
    return {
      classification: "permissions",
      guidance:
        "Fabric answered 404 for this workspace: either the workspace ID is wrong, or this principal has no access to it (Fabric hides workspaces a caller cannot see, so the two look identical from outside). Verify the GUID in the movement config, then add the principal to the workspace as Contributor.",
    };
  }
  return {
    classification: "unknown",
    guidance:
      "Fabric returned an error this check does not classify — read the verbatim detail below. The check changed nothing, so it is safe to re-run after addressing it.",
  };
}

export type RunCopyJobResult =
  | { ok: true; jobInstanceId: string; location: string }
  /** `throttled` = Microsoft rejected the request with a throttle signal
   * (429 / throttle errorCode) — nothing was started, retrying is safe. */
  | { ok: false; error: string; throttled?: FabricThrottleInfo };

/**
 * Run a Copy job on demand (`jobType=Execute`, per the Copy-job REST
 * capabilities doc). Success REQUIRES the job-instance URL from the
 * Location header — a 202 without it cannot be tracked, so it is an
 * error, not a silent success.
 */
export async function runCopyJobOnDemand(
  args: { token: string; workspaceId: string; itemId: string; timeoutMs?: number },
  deps: FabricApiDeps = {},
): Promise<RunCopyJobResult> {
  const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
  const res = await fabricFetch(
    deps,
    args.token,
    "POST",
    `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/items/${encodeURIComponent(args.itemId)}/jobs/instances?jobType=Execute`,
    undefined,
    timeoutMs,
  );
  if ("transportError" in res) return { ok: false, error: res.transportError };
  if (res.status !== 202) {
    const throttled = fabricThrottleOf(res);
    return {
      ok: false,
      error: formatFabricError(res.status, res.json),
      ...(throttled ? { throttled } : {}),
    };
  }
  const location = res.headers.get("location") ?? res.headers.get("Location");
  const instanceId = location?.split("?")[0]?.split("/").filter(Boolean).pop();
  if (!location || !instanceId) {
    return {
      ok: false,
      error:
        "Fabric accepted the run (202) but returned no job-instance URL — the run may exist, but VizShift cannot track it and will not report progress it cannot see",
    };
  }
  // An instance URL on a foreign host is a mangled or hostile response —
  // refuse to trust anything parsed out of it.
  if (!isTrustedFabricUrl(location)) {
    return { ok: false, error: UNTRUSTED_LOCATION_ERROR };
  }
  return { ok: true, jobInstanceId: instanceId, location };
}

export interface FabricJobInstance {
  status: FabricJobStatus | "Unknown";
  rawStatus: string;
  failureReason?: string;
  startTimeUtc?: string;
  endTimeUtc?: string;
  /** Microsoft's correlation id for this run — what a support ticket cites. */
  rootActivityId?: string;
}

export type GetJobInstanceResult =
  | { ok: true; instance: FabricJobInstance }
  | { ok: false; error: string };

export async function getJobInstance(
  args: { token: string; workspaceId: string; itemId: string; jobInstanceId: string; timeoutMs?: number },
  deps: FabricApiDeps = {},
): Promise<GetJobInstanceResult> {
  const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
  const res = await fabricFetch(
    deps,
    args.token,
    "GET",
    `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/items/${encodeURIComponent(args.itemId)}/jobs/instances/${encodeURIComponent(args.jobInstanceId)}`,
    undefined,
    timeoutMs,
  );
  if ("transportError" in res) return { ok: false, error: res.transportError };
  if (res.status !== 200) return { ok: false, error: formatFabricError(res.status, res.json) };
  const body = res.json as
    | {
        status?: unknown;
        failureReason?: { message?: unknown; errorCode?: unknown } | null;
        startTimeUtc?: unknown;
        endTimeUtc?: unknown;
        rootActivityId?: unknown;
      }
    | undefined;
  const raw = typeof body?.status === "string" ? body.status : "";
  const known = (FABRIC_JOB_STATUSES as readonly string[]).includes(raw)
    ? (raw as FabricJobStatus)
    : ("Unknown" as const);
  const fr = body?.failureReason;
  const failureReason =
    fr && (typeof fr.message === "string" || typeof fr.errorCode === "string")
      ? [typeof fr.errorCode === "string" ? fr.errorCode : null, typeof fr.message === "string" ? fr.message : null]
          .filter(Boolean)
          .join(": ")
      : undefined;
  return {
    ok: true,
    instance: {
      status: known,
      rawStatus: raw || "(missing)",
      ...(failureReason ? { failureReason } : {}),
      ...(typeof body?.startTimeUtc === "string" ? { startTimeUtc: body.startTimeUtc } : {}),
      ...(typeof body?.endTimeUtc === "string" ? { endTimeUtc: body.endTimeUtc } : {}),
      ...(typeof body?.rootActivityId === "string" ? { rootActivityId: body.rootActivityId } : {}),
    },
  };
}

export type SourceBinding = "bound" | "unbound" | "unknown";

/**
 * What a successful definition read-back PROVES — and nothing more:
 *
 *  - "definition_minimal"    — the content is (order-insensitively) exactly
 *    the minimal definition VizShift uploaded at create time. An empty
 *    definition provably has nothing bound → sourceBinding "unbound".
 *  - "definition_modified"   — the content differs from the minimal one.
 *    Someone configured the item in Fabric, but Microsoft does NOT
 *    publicly document per-connector payload schemas, so the change
 *    cannot be attributed to a SOURCE binding specifically (it could be
 *    the destination, a schedule, anything) → sourceBinding "unknown".
 *  - "definition_unreadable" — part missing / undecodable / unexpected
 *    envelope → sourceBinding "unknown".
 *
 * "bound" is deliberately NEVER emitted by this reader: claiming it would
 * require parsing a documented source-specific shape, or shapes validated
 * against real definitions read back from a live tenant. Until one of
 * those exists, a changed definition stays "unknown" and the honest proof
 * that data moved remains the run result (job-instance id + Completed).
 */
export type BindingBasis =
  | "definition_minimal"
  | "definition_modified"
  | "definition_unreadable";

export type GetSourceBindingResult =
  | { ok: true; binding: SourceBinding; basis: BindingBasis }
  | { ok: false; error: string };

/** Order-insensitive canonical JSON, for provable minimal-definition equality. */
function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const rec = v as Record<string, unknown>;
    return `{${Object.keys(rec)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

const MINIMAL_CONTENT_CANONICAL = canonicalJson(MINIMAL_COPY_JOB_CONTENT);

/**
 * Honest post-creation check: reads the item's definition back via the
 * documented getDefinition endpoint and classifies copyjob-content.json
 * as still-minimal vs changed (see BindingBasis). It never guesses at
 * undocumented shapes in either direction.
 */
export async function getCopyJobSourceBinding(
  args: { token: string; workspaceId: string; itemId: string; timeoutMs?: number },
  deps: FabricApiDeps = {},
): Promise<GetSourceBindingResult> {
  const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
  const res = await fabricFetch(
    deps,
    args.token,
    "POST",
    `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/copyJobs/${encodeURIComponent(args.itemId)}/getDefinition`,
    undefined,
    timeoutMs,
  );
  if ("transportError" in res) return { ok: false, error: res.transportError };

  let body = res.json;
  if (res.status === 202) {
    const location = res.headers.get("location") ?? res.headers.get("Location");
    if (!location) return { ok: true, binding: "unknown", basis: "definition_unreadable" };
    const lro = await awaitLro(deps, args.token, location, res.headers.get("retry-after"), timeoutMs);
    if (!lro.ok) return { ok: false, error: lro.error };
    const result = await fabricFetch(deps, args.token, "GET", lro.resultUrl, undefined, timeoutMs);
    if ("transportError" in result) return { ok: false, error: result.transportError };
    if (result.status !== 200) return { ok: false, error: formatFabricError(result.status, result.json) };
    body = result.json;
  } else if (res.status !== 200) {
    return { ok: false, error: formatFabricError(res.status, res.json) };
  }

  try {
    const parts = (body as { definition?: { parts?: { path?: string; payload?: string }[] } })
      ?.definition?.parts;
    const content = parts?.find((p) => p?.path === "copyjob-content.json")?.payload;
    if (!content) return { ok: true, binding: "unknown", basis: "definition_unreadable" };
    const parsed = JSON.parse(Buffer.from(content, "base64").toString("utf8")) as unknown;
    if (canonicalJson(parsed) === MINIMAL_CONTENT_CANONICAL) {
      return { ok: true, binding: "unbound", basis: "definition_minimal" };
    }
    return { ok: true, binding: "unknown", basis: "definition_modified" };
  } catch {
    return { ok: true, binding: "unknown", basis: "definition_unreadable" };
  }
}

// ─── Lakehouse SQL analytics endpoint (Task #491) ───────────────────────

export interface LakehouseSqlEndpoint {
  /** TDS host from properties.sqlEndpointProperties.connectionString. */
  host: string;
  /** SQL database name — the lakehouse displayName, per Microsoft's docs. */
  database: string;
  /** Raw provisioningStatus Microsoft reported (may be empty if omitted). */
  provisioningStatus: string;
}

export type GetLakehouseSqlEndpointResult =
  | { ok: true; endpoint: LakehouseSqlEndpoint }
  | { ok: false; error: string };

/**
 * Resolve a lakehouse's SQL analytics endpoint via the documented Get
 * Lakehouse API (rest/api/fabric/lakehouse/items/get-lakehouse, verified
 * 2026-08-23). The response's `properties.sqlEndpointProperties` carries
 * the TDS host in `connectionString`; the SQL database name is the
 * lakehouse `displayName`. Nothing here is derived or guessed — a missing
 * or still-provisioning endpoint is an honest failure, not a fallback.
 */
export async function getLakehouseSqlEndpoint(
  args: { token: string; workspaceId: string; lakehouseId: string; timeoutMs?: number },
  deps: FabricApiDeps = {},
): Promise<GetLakehouseSqlEndpointResult> {
  const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
  const res = await fabricFetch(
    deps,
    args.token,
    "GET",
    `${FABRIC_API_BASE}/workspaces/${encodeURIComponent(args.workspaceId)}/lakehouses/${encodeURIComponent(args.lakehouseId)}`,
    undefined,
    timeoutMs,
  );
  if ("transportError" in res) return { ok: false, error: res.transportError };
  if (res.status !== 200) return { ok: false, error: formatFabricError(res.status, res.json) };
  const body = res.json as
    | {
        displayName?: unknown;
        properties?: {
          sqlEndpointProperties?: { connectionString?: unknown; provisioningStatus?: unknown };
        };
      }
    | undefined;
  const database = typeof body?.displayName === "string" ? body.displayName.trim() : "";
  const sep = body?.properties?.sqlEndpointProperties;
  const host = typeof sep?.connectionString === "string" ? sep.connectionString.trim() : "";
  const provisioningStatus =
    typeof sep?.provisioningStatus === "string" ? sep.provisioningStatus : "";
  if (!host || !database) {
    return {
      ok: false,
      error:
        "lakehouse_sql_endpoint_unavailable: Microsoft's Get Lakehouse response carried no SQL analytics endpoint connection string — the endpoint may still be provisioning, or this lakehouse has none",
    };
  }
  if (provisioningStatus && provisioningStatus !== "Success") {
    return {
      ok: false,
      error: `lakehouse_sql_endpoint_unavailable: SQL analytics endpoint provisioning status is "${provisioningStatus}" (needs Success)`,
    };
  }
  // Trust boundary: the connection string is response-body data. Refuse
  // anything that is not a bare hostname on Microsoft's SQL endpoint
  // domains — otherwise the verify path would aim an authenticated TDS
  // session (carrying a SQL-audience token) at an arbitrary host.
  const untrusted = untrustedFabricSqlHostReason(host);
  if (untrusted) {
    return {
      ok: false,
      error: `lakehouse_sql_endpoint_unavailable: Microsoft's Get Lakehouse response carried a SQL endpoint host the verify path refuses to connect to — ${untrusted}`,
    };
  }
  return { ok: true, endpoint: { host, database, provisioningStatus } };
}

function recordThrottleObservationIfAny(method: string, url: string, res: FabricResponse): void {
  const code = fabricErrorCodeOf(res.json);
  const throttleSignal =
    res.status === 429 || (code !== undefined && FABRIC_THROTTLE_ERROR_CODES.has(code));
  if (!throttleSignal) return;
  const rawHeader = res.headers.get("retry-after");
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url;
  }
  const parsed = parseRetryAfterMs(rawHeader);
  // Full fidelity: errorCode and Retry-After are stored VERBATIM — no
  // truncation anywhere on the evidence path (a previously unseen long
  // form is exactly what this recorder exists to capture). Memory stays
  // bounded by entry COUNTS (newest-N ring + first-K mismatch store), and
  // header sizes are already capped by Node's HTTP parser upstream.
  const observation: FabricThrottleObservation = {
    at: new Date().toISOString(),
    method,
    path,
    status: res.status,
    errorCode: code === undefined ? null : code,
    errorCodeInKnownList: code === undefined ? null : FABRIC_THROTTLE_ERROR_CODES.has(code),
    retryAfterRaw: rawHeader,
    retryAfterForm: classifyRetryAfterForm(rawHeader),
    retryAfterParsedMs: parsed === undefined ? null : parsed,
  };
  // Aggregates first: plain counters cover EVERY observation since server
  // start and cannot be evicted, so the comparison verdict downstream
  // stays truthful no matter how many entries the bounded lists drop.
  throttleObservationTotal += 1;
  throttleFormCounts[observation.retryAfterForm] += 1;
  if (observation.errorCodeInKnownList === false) {
    throttleUnknownCodeCount += 1;
    if (throttleDistinctUnknownCodes.size < THROTTLE_DISTINCT_UNKNOWN_CODE_CAP) {
      throttleDistinctUnknownCodes.add(observation.errorCode as string);
    }
  }
  const mismatchRelevant =
    observation.errorCodeInKnownList === false || observation.retryAfterForm === "unparseable";
  if (mismatchRelevant) {
    if (throttleMismatchObservations.length < THROTTLE_MISMATCH_KEEP_CAP) {
      // The FIRST mismatch-relevant observations are pinned verbatim for
      // the life of the process — ring eviction never touches them.
      throttleMismatchObservations.push(observation);
    } else {
      // Still counted exactly (aggregates above); the newest ones also
      // remain visible in the ring.
      throttleMismatchDropped += 1;
    }
  }
  throttleObservations.push(observation);
  if (throttleObservations.length > THROTTLE_OBSERVATION_CAP) {
    throttleObservations = throttleObservations.slice(-THROTTLE_OBSERVATION_CAP);
  }
  // eslint-disable-next-line no-console
  console.warn(
    `[fabricApi] throttle observed (Task #513 evidence): ${JSON.stringify(observation)}`,
  );
}

export const THROTTLE_OBSERVATION_CAP = 50;
/** The FIRST mismatch-relevant observations are pinned un-evictably (per process). */
export const THROTTLE_MISMATCH_KEEP_CAP = 25;
const THROTTLE_DISTINCT_UNKNOWN_CODE_CAP = 50;

function fabricErrorCodeOf(json: unknown): string | undefined {
  const code = (json as { errorCode?: unknown } | null | undefined)?.errorCode;
  return typeof code === "string" ? code : undefined;
}

/** Test / burst-script seam — clears the ring, the pinned mismatch store, and all aggregates. */
export function resetFabricThrottleObservations(): void {
  throttleObservationTotal = 0;
  throttleObservations = [];
  throttleMismatchObservations = [];
  throttleMismatchDropped = 0;
  throttleFormCounts = { "delta-seconds": 0, "http-date": 0, unparseable: 0, absent: 0 };
  throttleUnknownCodeCount = 0;
  throttleDistinctUnknownCodes.clear();
}

let throttleObservationTotal = 0;

/**
 * The in-memory throttle evidence. `total`, `byRetryAfterForm`,
 * `unknownErrorCodeCount` and `distinctUnknownErrorCodes` are AGGREGATES
 * over every observation since server start — plain counters that cannot
 * be evicted. `observations` is the newest-N ring (illustrative);
 * `mismatchObservations` pins the FIRST mismatch-relevant observations
 * verbatim (cap THROTTLE_MISMATCH_KEEP_CAP, overflow counted in
 * `mismatchObservationsDropped`) so a novel real-world wire form survives
 * even after the ring rolls over.
 */
export interface FabricThrottleEvidence {
  total: number;
  observations: FabricThrottleObservation[];
  byRetryAfterForm: Record<RetryAfterForm, number>;
  unknownErrorCodeCount: number;
  distinctUnknownErrorCodes: string[];
  mismatchObservations: FabricThrottleObservation[];
  mismatchObservationsDropped: number;
}
export function getFabricThrottleObservations(): FabricThrottleEvidence {
  return {
    total: throttleObservationTotal,
    observations: [...throttleObservations],
    byRetryAfterForm: { ...throttleFormCounts },
    unknownErrorCodeCount: throttleUnknownCodeCount,
    distinctUnknownErrorCodes: Array.from(throttleDistinctUnknownCodes).sort(),
    mismatchObservations: [...throttleMismatchObservations],
    mismatchObservationsDropped: throttleMismatchDropped,
  };
}

let throttleObservations: FabricThrottleObservation[] = [];
let throttleMismatchObservations: FabricThrottleObservation[] = [];
let throttleMismatchDropped = 0;
let throttleFormCounts: Record<RetryAfterForm, number> = {
  "delta-seconds": 0,
  "http-date": 0,
  unparseable: 0,
  absent: 0,
};
let throttleUnknownCodeCount = 0;
const throttleDistinctUnknownCodes = new Set<string>();

export function classifyRetryAfterForm(header: string | null): RetryAfterForm {
  if (header === null) return "absent";
  if (!header) return "unparseable"; // present but empty — parseRetryAfterMs's !header guard rejects it
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return "delta-seconds";
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return "unparseable"; // malformed delta-seconds, never an HTTP-date
  if (!Number.isNaN(Date.parse(trimmed))) return "http-date";
  return "unparseable";
}
