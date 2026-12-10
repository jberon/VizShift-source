import { getSecretSync } from "./secrets/provider";

/**
 * Centralized AI client construction (Task #127 — first-class Azure
 * OpenAI peer alongside the existing OpenAI provider).
 *
 * ## Provider selection
 *
 * `provider` is resolved in this order:
 *   1. `ai.provider` setting in `app_settings` (admin-UI choice).
 *   2. `AI_PROVIDER` env var.
 *   3. Default: `"openai"` (preserves prior behavior).
 *
 * Valid values: `"openai"` | `"azure_openai"`.
 *
 * ## Credential resolution (per provider)
 *
 * **OpenAI** (unchanged — kept for backwards compat with the prior
 * resolution order):
 *   1. Admin-UI `openai.apiKey` / `openai.baseUrl` (encrypted).
 *   2. `OPENAI_API_KEY` (+ optional `OPENAI_BASE_URL`).
 *   3. `AI_INTEGRATIONS_OPENAI_API_KEY` — non-production only.
 *      The on-prem build refuses this fallback so customer data
 *      never traverses Replit-managed infrastructure.
 *
 * **Azure OpenAI** (new — Task #127):
 *   - `azure.endpoint`, `azure.deployment`, `azure.apiVersion` (plain
 *     in `app_settings`) — admin-UI choice. Endpoint is the resource
 *     URL, e.g. `https://example-aoai.openai.azure.com/`.
 *   - Auth: either `azure.apiKey` (encrypted) OR
 *     `azure.useManagedIdentity = "1"` to use `DefaultAzureCredential`
 *     (workload identity in AKS, managed identity in App Service, etc).
 *   - Env-var fallbacks: `AZURE_OPENAI_ENDPOINT`,
 *     `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION`,
 *     `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_USE_MANAGED_IDENTITY`.
 *
 * ## 429 / Retry-After handling
 *
 * Both adapters route through `runChatCompletion*` which configures
 * the openai SDK with `maxRetries: 3` and lets the SDK honor
 * `Retry-After` (the official `openai` v6 SDK does this natively for
 * 429 + 5xx). On exhausted retries we surface a tagged
 * `AiRateLimitError` that the worker / route layers can map to a
 * structured 429 response. Health-probe paths use `maxRetries: 0` so
 * they fail fast.
 *
 * ## PHI chokepoint
 *
 * The PHI gate (`applyPhiGate`) runs BEFORE the provider-specific
 * client is selected, so the chokepoint behavior is identical for
 * every provider — the same `ai_outbound_blocked` / `_redacted` /
 * `_consented` audit rows fire either way.
 */
import OpenAI, { AzureOpenAI } from "openai";
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import type { Stream } from "openai/streaming";
import { decryptSecret } from "./secretCrypto";

// ──────────────────────────────────────────────────────────────────
// Provider config types
// ──────────────────────────────────────────────────────────────────
export type AiProviderName = "openai" | "azure_openai";

export interface OpenAiProviderConfig {
  provider: "openai";
  apiKey: string;
  baseURL?: string;
  source: "admin-ui" | "env" | "replit-fallback";
}

export type AzureAuth =
  | { kind: "api-key"; apiKey: string }
  | { kind: "managed-identity" };

export interface AzureOpenAiProviderConfig {
  provider: "azure_openai";
  endpoint: string;
  deployment: string;
  apiVersion: string;
  auth: AzureAuth;
  /** Where the config came from: admin-UI app_settings or env vars. */
  source: "admin-ui" | "env";
}

export type AiProviderConfig = OpenAiProviderConfig | AzureOpenAiProviderConfig;

/** Backwards-compat alias for callers that only know the OpenAI shape. */
export type OpenAiCredentials = OpenAiProviderConfig;

// ──────────────────────────────────────────────────────────────────
// In-memory cache of admin-UI stored values (`app_settings`).
// Loaded at boot via `loadStoredCredentials`, refreshed on save/clear.
// ──────────────────────────────────────────────────────────────────
interface CachedStored {
  // Provider choice — null falls back to env / default.
  provider: AiProviderName | null;
  // OpenAI fields.
  openaiApiKey: string | null;
  openaiBaseUrl: string | null;
  // Azure fields.
  azureEndpoint: string | null;
  azureDeployment: string | null;
  azureApiVersion: string | null;
  azureApiKey: string | null;
  azureUseManagedIdentity: boolean;
  loaded: boolean;
}

const EMPTY_CACHE: CachedStored = {
  provider: null,
  openaiApiKey: null,
  openaiBaseUrl: null,
  azureEndpoint: null,
  azureDeployment: null,
  azureApiVersion: null,
  azureApiKey: null,
  azureUseManagedIdentity: false,
  loaded: false,
};

let cached: CachedStored = { ...EMPTY_CACHE };

/** Default Azure OpenAI api-version — chosen to match GA chat-completions. */
export const DEFAULT_AZURE_API_VERSION = "2024-10-21";

/**
 * Lazy import of `storage` to avoid an init-order cycle: `storage`
 * pulls in `db`, `db` pulls in env, etc. We resolve the import ONCE
 * per `loadStoredCredentials` call and pass the storage handle into
 * the per-key helpers so concurrent `Promise.all` reads don't each
 * trigger a fresh `import()` (which races vi.mock interception in
 * the unit tests, and is wasted I/O at runtime).
 */
type StorageHandle = { getAppSetting: (key: string) => Promise<{ value: string | null } | undefined | null> };

async function readDbSetting(
  store: StorageHandle,
  key: string,
): Promise<string | null> {
  const row = await store.getAppSetting(key);
  if (!row) return null;
  return row.value ?? null;
}

async function readEncryptedDbSetting(
  store: StorageHandle,
  key: string,
): Promise<string | null> {
  const raw = await readDbSetting(store, key);
  if (!raw) return null;
  try {
    return decryptSecret(raw);
  } catch (err) {
    console.error(`[openaiClient] failed to decrypt app_settings/${key}:`, err);
    return null;
  }
}

/** Pull every AI-related app_setting row into the in-memory cache. */
export async function loadStoredCredentials(): Promise<void> {
  try {
    const { storage } = (await import("../storage")) as {
      storage: StorageHandle;
    };
    const [
      providerRaw,
      openaiApiKey,
      openaiBaseUrl,
      azureEndpoint,
      azureDeployment,
      azureApiVersion,
      azureApiKey,
      azureMi,
    ] = await Promise.all([
      readDbSetting(storage, "ai.provider"),
      readEncryptedDbSetting(storage, "openai.apiKey"),
      readEncryptedDbSetting(storage, "openai.baseUrl"),
      readDbSetting(storage, "azure.endpoint"),
      readDbSetting(storage, "azure.deployment"),
      readDbSetting(storage, "azure.apiVersion"),
      readEncryptedDbSetting(storage, "azure.apiKey"),
      readDbSetting(storage, "azure.useManagedIdentity"),
    ]);
    const provider =
      providerRaw === "azure_openai" || providerRaw === "openai"
        ? providerRaw
        : null;
    cached = {
      provider,
      openaiApiKey,
      openaiBaseUrl,
      azureEndpoint,
      azureDeployment,
      azureApiVersion,
      azureApiKey,
      azureUseManagedIdentity: azureMi === "1" || azureMi === "true",
      loaded: true,
    };
  } catch (err) {
    console.error("[openaiClient] loadStoredCredentials failed:", err);
    cached = { ...EMPTY_CACHE };
  }
}

/** Force a re-read after the admin saves or clears credentials. */
export async function refreshStoredCredentials(): Promise<void> {
  await loadStoredCredentials();
}

// ──────────────────────────────────────────────────────────────────
// Provider resolution
// ──────────────────────────────────────────────────────────────────

/** Resolve which provider is active, considering admin-UI > env > default. */
function resolveProviderName(): AiProviderName {
  if (cached.provider) return cached.provider;
  const envName = (process.env.AI_PROVIDER ?? "").trim().toLowerCase();
  if (envName === "azure_openai" || envName === "openai") return envName;
  return "openai";
}

function resolveOpenAiConfig(): OpenAiProviderConfig | null {
  if (cached.openaiApiKey) {
    return {
      provider: "openai",
      apiKey: cached.openaiApiKey,
      baseURL: cached.openaiBaseUrl ?? undefined,
      source: "admin-ui",
    };
  }
  const envKey = (getSecretSync("OPENAI_API_KEY") ?? "").trim();
  if (envKey) {
    return {
      provider: "openai",
      apiKey: envKey,
      baseURL: (getSecretSync("OPENAI_BASE_URL") ?? "").trim() || undefined,
      source: "env",
    };
  }
  if (process.env.NODE_ENV !== "production") {
    const replitKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim();
    if (replitKey) {
      return {
        provider: "openai",
        apiKey: replitKey,
        baseURL:
          process.env.AI_INTEGRATIONS_OPENAI_BASE_URL?.trim() || undefined,
        source: "replit-fallback",
      };
    }
  }
  return null;
}

function resolveAzureConfig(): AzureOpenAiProviderConfig | null {
  // Admin-UI fields take priority; env fields fill any gaps so an op
  // can stage the migration (e.g. push endpoint via env, key via UI).
  const endpoint =
    cached.azureEndpoint ??
    (getSecretSync("AZURE_OPENAI_ENDPOINT") ?? "").trim() ??
    "";
  const deployment =
    cached.azureDeployment ??
    (getSecretSync("AZURE_OPENAI_DEPLOYMENT") ?? "").trim() ??
    "";
  const apiVersion =
    cached.azureApiVersion ??
    (getSecretSync("AZURE_OPENAI_API_VERSION") ?? "").trim() ??
    "";
  const apiKey =
    cached.azureApiKey ?? (getSecretSync("AZURE_OPENAI_API_KEY") ?? "").trim();
  const envMi = (getSecretSync("AZURE_OPENAI_USE_MANAGED_IDENTITY") ?? "")
    .trim()
    .toLowerCase();
  const useManagedIdentity =
    cached.azureUseManagedIdentity || envMi === "1" || envMi === "true";

  if (!endpoint || !deployment) return null;

  let auth: AzureAuth | null = null;
  if (useManagedIdentity) {
    auth = { kind: "managed-identity" };
  } else if (apiKey && apiKey.length > 0) {
    auth = { kind: "api-key", apiKey };
  }
  if (!auth) return null;

  // Source heuristic: did we read the endpoint from the cache or env?
  const source: "admin-ui" | "env" = cached.azureEndpoint ? "admin-ui" : "env";

  return {
    provider: "azure_openai",
    endpoint,
    deployment,
    apiVersion: apiVersion || DEFAULT_AZURE_API_VERSION,
    auth,
    source,
  };
}

/** New unified accessor (Task #127). Returns null when AI is not configured. */
export function getAiProviderConfig(): AiProviderConfig | null {
  const name = resolveProviderName();
  if (name === "azure_openai") return resolveAzureConfig();
  return resolveOpenAiConfig();
}

/**
 * Backwards-compat: existing callers expect an OpenAI-shaped credential
 * record. Returns the OpenAI config when the active provider is
 * `openai`; returns null when the active provider is Azure (so callers
 * that only understand OpenAI surface "not configured" instead of
 * silently failing). New code should call `getAiProviderConfig()`.
 */
export function getOpenAiCredentials(): OpenAiProviderConfig | null {
  const cfg = getAiProviderConfig();
  return cfg && cfg.provider === "openai" ? cfg : null;
}

export function isAiConfigured(): boolean {
  return getAiProviderConfig() !== null;
}

/** Status snapshot for the admin UI. Never returns secrets. */
export function getAiStatus(): {
  configured: boolean;
  provider: AiProviderName;
  source: "admin-ui" | "env" | "replit-fallback" | null;
  hasBaseUrl: boolean;
  hasAdminOverride: boolean;
  azure?: {
    endpoint: string | null;
    deployment: string | null;
    apiVersion: string | null;
    authKind: "api-key" | "managed-identity" | null;
  };
} {
  const cfg = getAiProviderConfig();
  const provider = cfg?.provider ?? resolveProviderName();
  const base = {
    configured: !!cfg,
    provider,
    source: cfg?.source ?? null,
    hasBaseUrl: cfg?.provider === "openai" ? !!cfg.baseURL : false,
    hasAdminOverride: hasAdminOverrideForActiveProvider(provider),
  };
  if (provider === "azure_openai") {
    const a = cfg?.provider === "azure_openai" ? cfg : null;
    return {
      ...base,
      azure: {
        endpoint: a?.endpoint ?? null,
        deployment: a?.deployment ?? null,
        apiVersion: a?.apiVersion ?? null,
        authKind: a?.auth.kind ?? null,
      },
    };
  }
  return base;
}

function hasAdminOverrideForActiveProvider(p: AiProviderName): boolean {
  if (p === "openai") return !!cached.openaiApiKey;
  // Azure: any of the admin-set fields counts as an override.
  return (
    !!cached.azureEndpoint ||
    !!cached.azureDeployment ||
    !!cached.azureApiKey ||
    cached.azureUseManagedIdentity
  );
}

// ──────────────────────────────────────────────────────────────────
// Client construction
// ──────────────────────────────────────────────────────────────────

/**
 * Build the underlying SDK client. Both branches return an `OpenAI`
 * (the `AzureOpenAI` class extends `OpenAI`), so callers see one
 * surface. The Azure branch dynamic-imports `@azure/identity` so
 * non-Azure deployments don't pay the startup cost.
 */
export async function buildAiClient(cfg: AiProviderConfig): Promise<OpenAI> {
  if (cfg.provider === "openai") {
    return new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseURL });
  }
  // Azure OpenAI
  const opts: ConstructorParameters<typeof AzureOpenAI>[0] = {
    endpoint: cfg.endpoint,
    apiVersion: cfg.apiVersion,
    deployment: cfg.deployment,
  };
  if (cfg.auth.kind === "api-key") {
    opts.apiKey = cfg.auth.apiKey;
  } else {
    // Managed identity / Workload identity. Dynamic import keeps the
    // hot path cheap for OpenAI-only installs.
    const { DefaultAzureCredential, getBearerTokenProvider } = await import(
      "@azure/identity"
    );
    const credential = new DefaultAzureCredential();
    opts.azureADTokenProvider = getBearerTokenProvider(
      credential,
      "https://cognitiveservices.azure.com/.default",
    );
  }
  return new AzureOpenAI(opts);
}

/**
 * Synchronous variant for the few legacy callers that need an
 * OpenAI-shaped client without `await`. Throws for Azure managed
 * identity (which is async-only). Prefer `getAiClient()`.
 */
export function getOpenAi(): OpenAI {
  const cfg = getAiProviderConfig();
  if (!cfg) {
    throw new Error(
      "AI is not configured. Set OPENAI_API_KEY (or Azure OpenAI fields) or configure it in Settings → AI Credentials.",
    );
  }
  if (cfg.provider === "openai") {
    return new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseURL });
  }
  if (cfg.auth.kind === "api-key") {
    return new AzureOpenAI({
      endpoint: cfg.endpoint,
      apiVersion: cfg.apiVersion,
      deployment: cfg.deployment,
      apiKey: cfg.auth.apiKey,
    });
  }
  throw new Error(
    "Azure OpenAI with managed identity requires the async getAiClient() entrypoint.",
  );
}

/** Async — works for every provider + auth combination. */
export async function getAiClient(): Promise<OpenAI> {
  const cfg = getAiProviderConfig();
  if (!cfg) {
    throw new Error(
      "AI is not configured. Set OPENAI_API_KEY (or Azure OpenAI fields) or configure it in Settings → AI Credentials.",
    );
  }
  return buildAiClient(cfg);
}

/**
 * For Azure OpenAI the SDK routes to `/deployments/{deployment}/...`,
 * and the `model` field on the request is the deployment name itself
 * (the Azure resource owns the model→deployment mapping). We rewrite
 * the `model` parameter from whatever the caller asked for to the
 * configured deployment name so callers don't have to know which
 * provider is active.
 */
function modelForProvider(model: string, cfg: AiProviderConfig): string {
  return cfg.provider === "azure_openai" ? cfg.deployment : model;
}

// ──────────────────────────────────────────────────────────────────
// PHI chokepoint (Task #75) + 429 retry (Task #127)
// ──────────────────────────────────────────────────────────────────
import {
  type ChatMessage,
  type GateVerdict,
  PhiBlockedError,
  classifyAndGate,
} from "./phiClassifier";
import { loadPolicy } from "./phiPolicyStore";

interface ChokepointAuditCtx {
  jobId?: string | null;
  userId?: string | null;
  username?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  caller: string;
  consentAttested?: boolean;
  /**
   * Task #136 — caller's department / org for per-org metering &
   * quotas. Optional; when omitted the metering layer normalizes to
   * `"unassigned"`. Quotas, when configured, are enforced before the
   * upstream call; tokens consumed are recorded after.
   */
  orgId?: string | null;
}

/** Tagged error for callers that want to surface a structured 429. */
export class AiRateLimitError extends Error {
  readonly code = "AI_RATE_LIMITED";
  constructor(public retryAfterSeconds: number | null, message?: string) {
    super(
      message ??
        `Upstream AI provider rate-limited the request${
          retryAfterSeconds != null ? ` (retry after ${retryAfterSeconds}s)` : ""
        }.`,
    );
    this.name = "AiRateLimitError";
  }
}

async function writeChokepointAudit(
  action: "ai_outbound_blocked" | "ai_outbound_redacted" | "ai_outbound_consented",
  verdict: GateVerdict,
  ctx: ChokepointAuditCtx,
): Promise<void> {
  try {
    const { storage } = await import("../storage");
    await storage.createAuditLog({
      userId: ctx.userId ?? undefined,
      action,
      details: {
        caller: ctx.caller,
        reason: verdict.reason,
        matches: verdict.matches,
        consentAttested: ctx.consentAttested ?? false,
      },
      ipAddress: ctx.ipAddress ?? undefined,
      userAgent: ctx.userAgent ?? undefined,
    });
  } catch (err) {
    console.error(`[openaiClient] chokepoint audit (${action}) failed:`, err);
  }
}

export async function applyPhiGate(
  messages: ChatMessage[],
  ctx: ChokepointAuditCtx,
): Promise<ChatMessage[]> {
  // Task #494 — send decisions read the policy straight from storage.
  // Cache invalidation is process-local; with 2+ replicas an admin
  // tightening the policy (e.g. flipping to block) on another replica
  // cannot clear this one's 60s cache, so a cached read would keep
  // sending under the old policy until TTL expiry. Same rule as the
  // movement gate's decision paths; display/snapshot paths may cache.
  const policy = await loadPolicy({ fresh: true });
  const verdict = classifyAndGate(messages, policy);

  if (verdict.action === "pass") {
    if (verdict.matches.length === 0) return messages;
    if (!ctx.consentAttested) {
      const refusalVerdict: GateVerdict = {
        ...verdict,
        action: "block",
        reason: "consent_required",
      };
      await writeChokepointAudit("ai_outbound_blocked", refusalVerdict, ctx);
      throw new PhiBlockedError(verdict.matches, "consent_required");
    }
    await writeChokepointAudit("ai_outbound_consented", verdict, ctx);
    return messages;
  }

  if (verdict.action === "block") {
    await writeChokepointAudit("ai_outbound_blocked", verdict, ctx);
    throw new PhiBlockedError(verdict.matches);
  }

  await writeChokepointAudit("ai_outbound_redacted", verdict, ctx);
  return verdict.redactedMessages ?? messages;
}

function toOpenAiMessages(
  msgs: ChatMessage[],
): ChatCompletionMessageParam[] {
  return msgs.map((m): ChatCompletionMessageParam => {
    switch (m.role) {
      case "system":
        return { role: "system", content: m.content };
      case "user":
        return { role: "user", content: m.content };
      case "assistant":
        return { role: "assistant", content: m.content };
    }
  });
}

/**
 * Parse a `Retry-After` header value (RFC 7231: either delta-seconds
 * or HTTP-date). Returns null if unparseable. Clamped to [1, 120]s
 * so a misbehaving upstream cannot pin a worker for an hour.
 */
export function parseRetryAfter(header: string | undefined | null): number | null {
  if (!header) return null;
  const trimmed = String(header).trim();
  if (!trimmed) return null;
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum)) {
    return Math.max(1, Math.min(120, Math.ceil(asNum)));
  }
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) {
    const seconds = Math.ceil((asDate - Date.now()) / 1000);
    if (seconds <= 0) return 1;
    return Math.min(120, seconds);
  }
  return null;
}

/**
 * Extract Retry-After from a thrown openai SDK error. The SDK exposes
 * `error.headers` as a record-like object on `APIError`. Falls back
 * to `error.response?.headers?.get('retry-after')` shapes seen in
 * older SDK majors.
 */
function retryAfterFromError(err: unknown): number | null {
  const e = err as { headers?: Record<string, string>; response?: { headers?: { get?: (k: string) => string | null } } };
  const fromHeaders = e?.headers?.["retry-after"] ?? e?.headers?.["Retry-After"];
  if (fromHeaders) return parseRetryAfter(fromHeaders);
  const fromResponse = e?.response?.headers?.get?.("retry-after");
  if (fromResponse) return parseRetryAfter(fromResponse);
  return null;
}

function isRateLimitError(err: unknown): boolean {
  const e = err as { status?: number };
  return e?.status === 429;
}

export interface RunOptions {
  /** Default 3 — rate-limit retries. Health probe sets this to 0. */
  maxRateLimitRetries?: number;
  /** Default 30s — single-attempt SDK timeout. */
  timeout?: number;
  /** Override SDK retry count for non-429 transient errors. */
  maxRetries?: number;
}

const DEFAULT_RUN_OPTIONS: Required<Pick<RunOptions, "maxRateLimitRetries" | "timeout" | "maxRetries">> =
  {
    maxRateLimitRetries: 3,
    timeout: 30_000,
    // Wrapper owns the entire retry budget — disable the SDK's internal
    // retries so a single 429 doesn't trigger SDK-retry × wrapper-retry
    // amplification (would otherwise produce up to 3 × 2 = 6 attempts
    // and unpredictable backoff layered on top of our parsed
    // Retry-After value).
    maxRetries: 0,
  };

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Wrap an SDK call with explicit 429+Retry-After handling. The openai
 * SDK does this internally too, but we do it here for two reasons:
 *
 *   1. Telemetry — we know exactly how many 429s we ate and surface
 *      `AiRateLimitError` with the last `Retry-After` seconds when we
 *      give up. The internal SDK retry just throws an opaque APIError.
 *   2. Tests — the Azure deployment is the throttled resource on
 *      Azure OpenAI; we want a unit-testable retry shape that doesn't
 *      depend on the SDK's internal jitter calculation.
 */
async function withRateLimitRetries<T>(
  fn: () => Promise<T>,
  maxRetries: number,
): Promise<T> {
  let attempt = 0;
  let lastRetryAfter: number | null = null;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= maxRetries) {
        if (isRateLimitError(err)) {
          throw new AiRateLimitError(
            retryAfterFromError(err) ?? lastRetryAfter,
            (err as Error).message,
          );
        }
        throw err;
      }
      lastRetryAfter = retryAfterFromError(err);
      const waitSeconds =
        lastRetryAfter ?? Math.min(8, Math.pow(2, attempt)); // 1s,2s,4s,8s
      await sleep(waitSeconds * 1000);
      attempt++;
    }
  }
}

/** Convenience: gated, non-streaming chat completion. */
export async function runChatCompletion(
  params: {
    model: string;
    messages: ChatMessage[];
    max_completion_tokens?: number;
    temperature?: number;
  },
  ctx: ChokepointAuditCtx,
  requestOptions?: RunOptions,
): Promise<string> {
  const safeMessages = await applyPhiGate(params.messages, ctx);
  // Task #136 — quota gates before the upstream call. We enforce
  // BOTH the per-request count AND the input-token budget (estimated
  // chars/4 — the same heuristic the streaming path uses; lower-bound
  // so a quota cap on `ai_tokens_in` actually refuses overage traffic
  // pre-call instead of just recording it after).
  await enforceMeteringQuotasOrThrow(ctx, "ai_request", 1);
  const inputCharCount = safeMessages.reduce((s, m) => s + (m.content?.length ?? 0), 0);
  const estPromptTokens = Math.ceil(inputCharCount / 4);
  if (estPromptTokens > 0) {
    await enforceMeteringQuotasOrThrow(ctx, "ai_tokens_in", estPromptTokens);
  }
  // Task #136 (review-fix) — pre-egress ai_tokens_out cap. The
  // upper-bound budget is whatever the caller asked for via
  // `max_completion_tokens` (default 4096 when absent); enforcing on
  // that bound matches operator expectations: a quota set to N out-
  // tokens refuses any request that *could* generate more than N.
  // Real consumed tokens are still recorded after the call.
  const estCompletionBudget = Math.max(1, params.max_completion_tokens ?? 4096);
  await enforceMeteringQuotasOrThrow(ctx, "ai_tokens_out", estCompletionBudget);
  const cfg = getAiProviderConfig();
  if (!cfg) {
    throw new Error("AI is not configured.");
  }
  const client = await buildAiClient(cfg);
  const opts = { ...DEFAULT_RUN_OPTIONS, ...(requestOptions ?? {}) };
  const resp: ChatCompletion = await withRateLimitRetries(
    () =>
      client.chat.completions.create(
        {
          model: modelForProvider(params.model, cfg),
          messages: toOpenAiMessages(safeMessages),
          max_completion_tokens: params.max_completion_tokens,
          temperature: params.temperature,
          stream: false,
        },
        { timeout: opts.timeout, maxRetries: opts.maxRetries },
      ),
    opts.maxRateLimitRetries,
  );
  // Fall back to chars/4 estimates when the provider omits `usage`,
  // so a missing usage payload can't silently record 0 (under-billing).
  // Actuals win whenever present.
  const completionText = resp.choices[0]?.message?.content ?? "";
  await recordChokepointUsage(ctx, {
    requests: 1,
    promptTokens: resp.usage?.prompt_tokens ?? estPromptTokens,
    completionTokens: resp.usage?.completion_tokens ?? Math.ceil(completionText.length / 4),
  });
  return completionText;
}

/**
 * Task #136 — fan-out helper: enforce the request-count and input-
 * tokens-estimate quotas, then defer the response-side recording to
 * the caller. Streaming callers use the same enforcement; their
 * completion-token recording reads the ACTUAL usage from the
 * `include_usage` terminal chunk once the stream drains, falling back
 * to the chars/4 estimate only when the provider omits that chunk.
 */
async function enforceMeteringQuotasOrThrow(
  ctx: ChokepointAuditCtx,
  kind: "ai_request" | "ai_tokens_in" | "ai_tokens_out",
  amount: number,
): Promise<void> {
  try {
    const { enforceQuotaOrAudit } = await import("./metering");
    await enforceQuotaOrAudit({
      orgId: ctx.orgId ?? null,
      kind,
      amount,
      jobId: ctx.jobId ?? null,
      userId: ctx.userId ?? null,
      username: ctx.username ?? null,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      caller: ctx.caller,
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "QUOTA_EXCEEDED") throw err;
    // Defensive: any internal error inside the metering layer must not
    // wedge AI traffic. Log and pass.
    console.error("[openaiClient] quota enforcement failed (passing):", (err as Error).message);
  }
}

async function recordChokepointUsage(
  ctx: ChokepointAuditCtx,
  usage: { requests: number; promptTokens: number; completionTokens: number },
): Promise<void> {
  try {
    const { recordMeteringEvent } = await import("./metering");
    const orgId: string | null = ctx.orgId ?? null;
    await Promise.all([
      usage.requests > 0
        ? recordMeteringEvent({ orgId, kind: "ai_request", amount: usage.requests, jobId: ctx.jobId ?? null })
        : Promise.resolve(),
      usage.promptTokens > 0
        ? recordMeteringEvent({ orgId, kind: "ai_tokens_in", amount: usage.promptTokens, jobId: ctx.jobId ?? null })
        : Promise.resolve(),
      usage.completionTokens > 0
        ? recordMeteringEvent({ orgId, kind: "ai_tokens_out", amount: usage.completionTokens, jobId: ctx.jobId ?? null })
        : Promise.resolve(),
    ]);
  } catch (err) {
    console.error("[openaiClient] metering record failed:", (err as Error).message);
  }
}

/** Convenience: gated, streaming chat completion. */
export async function runChatCompletionStream(
  params: {
    model: string;
    messages: ChatMessage[];
    max_completion_tokens?: number;
  },
  ctx: ChokepointAuditCtx,
  requestOptions?: RunOptions,
): Promise<Stream<ChatCompletionChunk>> {
  const safeMessages = await applyPhiGate(params.messages, ctx);
  // Task #136 — same quota check as the non-streaming path. The
  // chars/4 estimates below are used for PRE-CALL quota enforcement
  // only (we must refuse overage before the upstream call). ACTUAL
  // usage is recorded POST-stream from the `include_usage` terminal
  // chunk (see `stream_options` below + the meteringStream finally
  // block); chars/4 is only the recording fallback when the provider
  // omits that usage chunk.
  await enforceMeteringQuotasOrThrow(ctx, "ai_request", 1);
  const inputCharCount = safeMessages.reduce((s, m) => s + (m.content?.length ?? 0), 0);
  const estPromptTokens = Math.ceil(inputCharCount / 4);
  if (estPromptTokens > 0) {
    await enforceMeteringQuotasOrThrow(ctx, "ai_tokens_in", estPromptTokens);
  }
  // Task #136 (review-fix) — same pre-egress ai_tokens_out cap as
  // the non-streaming path. Streaming consumption is recorded
  // post-hoc via the chars/4 estimate.
  const estCompletionBudgetStream = Math.max(1, params.max_completion_tokens ?? 4096);
  await enforceMeteringQuotasOrThrow(ctx, "ai_tokens_out", estCompletionBudgetStream);
  const cfg = getAiProviderConfig();
  if (!cfg) {
    throw new Error("AI is not configured.");
  }
  const client = await buildAiClient(cfg);
  const opts = { ...DEFAULT_RUN_OPTIONS, ...(requestOptions ?? {}) };
  const upstream = await withRateLimitRetries(
    () =>
      client.chat.completions.create(
        {
          model: modelForProvider(params.model, cfg),
          messages: toOpenAiMessages(safeMessages),
          max_completion_tokens: params.max_completion_tokens,
          stream: true,
          // Task #136 (review-fix #3) — request a final usage chunk
          // so we can record REAL prompt + completion tokens after
          // the stream drains, not the chars/4 estimate. OpenAI
          // surfaces a terminal chunk with `usage` populated and
          // empty `choices[]` when this is set.
          stream_options: { include_usage: true },
        },
        { timeout: opts.timeout, maxRetries: opts.maxRetries },
      ),
    opts.maxRateLimitRetries,
  );
  // Wrap the upstream stream so we can capture the terminal usage
  // chunk and record actual tokens. We yield every chunk verbatim so
  // the SSE consumer in aiChat behaves exactly as before. If the
  // provider never sends a usage chunk (older API surface), fall
  // back to the chars/4 estimate so quotas still advance.
  async function* meteringStream(): AsyncGenerator<ChatCompletionChunk, void, unknown> {
    let actualPrompt: number | null = null;
    let actualCompletion: number | null = null;
    let estCompletionChars = 0;
    try {
      for await (const chunk of upstream as AsyncIterable<ChatCompletionChunk>) {
        const u = (chunk as ChatCompletionChunk & { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage;
        if (u) {
          if (typeof u.prompt_tokens === "number") actualPrompt = u.prompt_tokens;
          if (typeof u.completion_tokens === "number") actualCompletion = u.completion_tokens;
        }
        const delta = chunk.choices[0]?.delta?.content;
        if (typeof delta === "string") estCompletionChars += delta.length;
        yield chunk;
      }
    } finally {
      const promptTokens = actualPrompt ?? estPromptTokens;
      const completionTokens =
        actualCompletion ?? Math.ceil(estCompletionChars / 4);
      await recordChokepointUsage(ctx, {
        requests: 1,
        promptTokens,
        completionTokens,
      });
    }
  }
  return meteringStream() as unknown as Stream<ChatCompletionChunk>;
}

/**
 * Health-probe ping. For OpenAI: `models.list()` (cheapest credentialed
 * call). For Azure: a tiny chat completion against the configured
 * deployment with a 1-token cap (managed-identity tokens won't have
 * `models.list` permission, and Azure deployments are the actual unit
 * of reachability we care about). Bypasses the PHI gate (synthetic
 * payload, no user content) and bypasses 429 retry (probe must fail
 * fast).
 */
export async function pingAiProvider(): Promise<{
  ok: boolean;
  provider: AiProviderName | null;
  detail: string;
  sampleModel?: string | null;
}> {
  const cfg = getAiProviderConfig();
  if (!cfg) {
    return { ok: false, provider: null, detail: "AI not configured" };
  }
  try {
    const client = await buildAiClient(cfg);
    if (cfg.provider === "openai") {
      const list = (await client.models.list({
        timeout: 3_000,
        maxRetries: 0,
      })) as { data?: Array<{ id?: string }> };
      const sampleModel = list?.data?.[0]?.id ?? null;
      return {
        ok: true,
        provider: "openai",
        detail: "models.list ok",
        sampleModel,
      };
    }
    // Azure — minimal completion against the deployment.
    await client.chat.completions.create(
      {
        model: cfg.deployment,
        messages: [{ role: "user", content: "ping" }],
        max_completion_tokens: 1,
        stream: false,
      },
      { timeout: 5_000, maxRetries: 0 },
    );
    return {
      ok: true,
      provider: "azure_openai",
      detail: `deployment ${cfg.deployment} reachable`,
    };
  } catch (err) {
    return {
      ok: false,
      provider: cfg.provider,
      detail: (err as Error).message?.slice(0, 200) ?? "ping failed",
    };
  }
}

// ──────────────────────────────────────────────────────────────────
// Test helpers
// ──────────────────────────────────────────────────────────────────

/** Backwards-compat: existing tests set the OpenAI key + baseURL. */
export function setStoredCredentialsForTest(
  apiKey: string | null,
  baseURL: string | null = null,
): void {
  cached = {
    ...EMPTY_CACHE,
    provider: "openai",
    openaiApiKey: apiKey,
    openaiBaseUrl: baseURL,
    loaded: true,
  };
}

/** Task #127: set the full provider state for a test. */
export function setStoredProviderForTest(state: Partial<CachedStored>): void {
  cached = { ...EMPTY_CACHE, ...state, loaded: true };
}

export function resetStoredCredentialsForTest(): void {
  cached = { ...EMPTY_CACHE };
}
