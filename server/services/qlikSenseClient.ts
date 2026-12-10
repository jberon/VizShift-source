/**
 * Task #86 — Typed Qlik Sense REST client.
 *
 * Lives behind `QLIK_BASELINE_BASE_URL` + `QLIK_BASELINE_TOKEN` (existing
 * env convention from #62 to avoid yet-another secret). Wraps the three
 * Qlik Sense REST endpoints we need today:
 *
 *   1. GET /api/v1/items?resourceType=app   → enumerate apps
 *   2. GET /api/v1/apps/{appId}/sheets      → enumerate sheets
 *   3. GET /api/v1/apps/{appId}/media/sheets/{sheetId}/thumbnail
 *      (with /api/v1/apps/{appId}/sheets/{sheetId}/thumbnail fallback
 *      for older Qlik Sense Enterprise builds)
 *
 * The per-measure data-sample comparator's `evaluateMeasure` (Engine API
 * hypercube extract over WebSocket) is live on top of this client as of
 * Task #128 — it delegates to `qlikEngineClient.ts`. See
 * `docs/measured-fidelity.md` for the full wire shape.
 *
 * NEVER throws on transport / auth failure. Returns structured
 * `{ ok: false, reason }` so the caller can decide whether to fall back
 * (visual-fidelity smoke-test) or hard-fail (admin "Test connection").
 */

const DEFAULT_TIMEOUT_MS = 8000;

export type QlikSenseResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      // Task #106 — `unsupported` distinguishes "Qlik configured but
      // this Qlik Sense version doesn't expose this REST endpoint"
      // from a genuine misconfiguration / network failure.
      // (evaluateMeasure itself is live as of Task #128; it delegates
      // to the WebSocket Engine API client in qlikEngineClient.ts.)
      reason: "not_configured" | "auth" | "transport" | "parse" | "http" | "unsupported";
      status?: number;
      message: string;
    };

export interface QlikSheetSummary {
  id: string;
  name: string;
}

export interface QlikAppSummary {
  id: string;
  name: string;
}

export interface QlikSenseConfig {
  baseUrl: string;
  token: string;
  timeoutMs: number;
}

/**
 * Resolve config from env. Returns `null` if either of the required
 * vars is unset — callers treat that as "feature not enabled" (the
 * visual-fidelity smoke-test path falls back to "no baseline").
 */
export function resolveQlikSenseConfig(): QlikSenseConfig | null {
  const baseUrl = process.env.QLIK_BASELINE_BASE_URL;
  const token = process.env.QLIK_BASELINE_TOKEN;
  if (!baseUrl || !token) return null;
  const rawTimeout = process.env.QLIK_BASELINE_TIMEOUT_MS;
  const parsed = rawTimeout ? Number(rawTimeout) : DEFAULT_TIMEOUT_MS;
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    token,
    timeoutMs: Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) externalSignal.addEventListener("abort", onExternalAbort);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(t);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }
}

function authHeaders(token: string, accept = "application/json"): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Accept: accept };
}

interface QlikSheetsListResponse {
  data?: Array<{
    id?: string;
    qInfo?: { qId?: string };
    qMeta?: { title?: string };
    title?: string;
    name?: string;
  }>;
}

interface QlikItemsResponse {
  data?: Array<{
    resourceId?: string;
    name?: string;
    resourceAttributes?: { id?: string };
  }>;
}

/**
 * Single client wrapping a config-bound base URL. Caller is the
 * gatekeeper for "is the feature enabled" — construct only after
 * `resolveQlikSenseConfig()` returns non-null.
 */
export class QlikSenseClient {
  constructor(private readonly cfg: QlikSenseConfig) {}

  async listApps(externalSignal?: AbortSignal): Promise<QlikSenseResult<QlikAppSummary[]>> {
    const url = `${this.cfg.baseUrl}/api/v1/items?resourceType=app&limit=100`;
    try {
      const r = await fetchWithTimeout(
        url,
        { method: "GET", headers: authHeaders(this.cfg.token) },
        this.cfg.timeoutMs,
        externalSignal,
      );
      if (r.status === 401 || r.status === 403) {
        return { ok: false, reason: "auth", status: r.status, message: `Qlik Sense auth failed (${r.status})` };
      }
      if (!r.ok) {
        return { ok: false, reason: "http", status: r.status, message: `list apps failed (${r.status})` };
      }
      const j = (await r.json()) as QlikItemsResponse;
      const apps: QlikAppSummary[] = (j.data ?? [])
        .map((it) => ({
          id: it.resourceId ?? it.resourceAttributes?.id ?? "",
          name: it.name ?? "",
        }))
        .filter((a) => a.id && a.name);
      return { ok: true, data: apps };
    } catch (e) {
      return { ok: false, reason: "transport", message: (e as Error).message };
    }
  }

  async listSheets(
    qlikAppId: string,
    externalSignal?: AbortSignal,
  ): Promise<QlikSenseResult<QlikSheetSummary[]>> {
    const url = `${this.cfg.baseUrl}/api/v1/apps/${encodeURIComponent(qlikAppId)}/sheets`;
    try {
      const r = await fetchWithTimeout(
        url,
        { method: "GET", headers: authHeaders(this.cfg.token) },
        this.cfg.timeoutMs,
        externalSignal,
      );
      if (r.status === 401 || r.status === 403) {
        return { ok: false, reason: "auth", status: r.status, message: `Qlik Sense auth failed (${r.status})` };
      }
      if (!r.ok) {
        return { ok: false, reason: "http", status: r.status, message: `list sheets failed (${r.status})` };
      }
      const j = (await r.json()) as QlikSheetsListResponse;
      const sheets: QlikSheetSummary[] = (j.data ?? [])
        .map((s) => ({
          id: s.id ?? s.qInfo?.qId ?? "",
          name: s.qMeta?.title ?? s.title ?? s.name ?? "",
        }))
        .filter((s) => s.id && s.name);
      return { ok: true, data: sheets };
    } catch (e) {
      return { ok: false, reason: "transport", message: (e as Error).message };
    }
  }

  /**
   * Fetch a sheet thumbnail PNG. Tries the modern `media/sheets`
   * endpoint first, falls back to the legacy `sheets/{id}/thumbnail`
   * endpoint for older Sense Enterprise builds. Returns `null` PNG
   * (still ok=true) when both endpoints 404 — sheet exists but has no
   * captured thumbnail, distinct from auth/transport failure.
   */
  async fetchSheetThumbnail(
    qlikAppId: string,
    sheetId: string,
    externalSignal?: AbortSignal,
  ): Promise<QlikSenseResult<Buffer | null>> {
    const candidates = [
      `${this.cfg.baseUrl}/api/v1/apps/${encodeURIComponent(qlikAppId)}/media/sheets/${encodeURIComponent(sheetId)}/thumbnail`,
      `${this.cfg.baseUrl}/api/v1/apps/${encodeURIComponent(qlikAppId)}/sheets/${encodeURIComponent(sheetId)}/thumbnail`,
    ];
    let last: { reason: "auth" | "http" | "transport"; status?: number; message: string } | null = null;
    for (const url of candidates) {
      try {
        const r = await fetchWithTimeout(
          url,
          { method: "GET", headers: authHeaders(this.cfg.token, "image/png") },
          this.cfg.timeoutMs,
          externalSignal,
        );
        if (r.status === 401 || r.status === 403) {
          return { ok: false, reason: "auth", status: r.status, message: `Qlik Sense auth failed (${r.status})` };
        }
        if (r.status === 404) {
          last = { reason: "http", status: 404, message: "thumbnail not found" };
          continue;
        }
        if (!r.ok) {
          last = { reason: "http", status: r.status, message: `thumbnail fetch failed (${r.status})` };
          continue;
        }
        const ab = await r.arrayBuffer();
        if (ab.byteLength === 0) {
          last = { reason: "http", status: 204, message: "empty thumbnail" };
          continue;
        }
        return { ok: true, data: Buffer.from(ab) };
      } catch (e) {
        last = { reason: "transport", message: (e as Error).message };
      }
    }
    if (last && last.reason === "http" && last.status === 404) {
      return { ok: true, data: null };
    }
    return last
      ? { ok: false, reason: last.reason, status: last.status, message: last.message }
      : { ok: false, reason: "transport", message: "no thumbnail endpoint reachable" };
  }

  /**
   * Task #128 — live Qlik Engine API hypercube extract (Task #106
   * deferred half completed). Delegates to the WebSocket JSON-RPC
   * client in `qlikEngineClient.ts`. Engine connection reuses
   * `QLIK_BASELINE_BASE_URL` + `QLIK_BASELINE_TOKEN` (rewritten to
   * `wss://`); see `docs/measured-fidelity.md` for the full wire
   * shape and the per-org operator settings.
   *
   * Returns `not_configured` when Engine endpoint resolution fails
   * (e.g. running on a non-Qlik install). Maps the engine client's
   * `transport`/`auth`/`http`/`timeout`/`parse` reasons onto the
   * existing `QlikSenseResult` discriminated union so comparator
   * callers branch identically regardless of which transport raised.
   */
  async evaluateMeasure(args: {
    qlikAppId: string;
    measureName: string;
    measureExpression: string;
    dimensions: Array<{ field: string; value: string | number | null }>;
    sampleSize?: number;
  }): Promise<QlikSenseResult<{ value: number | null }>> {
    const { resolveQlikEngineConfig, QlikEngineClient } = await import("./qlikEngineClient");
    // Honor the per-instance config first so per-org overrides (admin
    // UI settings → measureFidelityRunner) reach the engine. Fall
    // back to env-derived resolution only when this client was
    // constructed without a usable baseUrl (defensive — the runner
    // always passes one). Re-derives the wsUrl + ping path with the
    // same http→ws rewrite that resolveQlikEngineConfig() uses so
    // the two paths can't drift.
    let cfg = (() => {
      if (!this.cfg.baseUrl) return null;
      const wsUrl = this.cfg.baseUrl
        .replace(/^http:\/\//i, "ws://")
        .replace(/^https:\/\//i, "wss://")
        .replace(/\/+$/, "");
      if (!/^wss?:\/\//i.test(wsUrl)) return null;
      return {
        wsUrl,
        token: this.cfg.token || null,
        timeoutMs: this.cfg.timeoutMs,
      };
    })();
    if (!cfg) cfg = resolveQlikEngineConfig();
    if (!cfg) {
      return {
        ok: false,
        reason: "not_configured",
        message: "Qlik Engine WebSocket URL not configured (set QLIK_BASELINE_BASE_URL or QLIK_ENGINE_WS_URL)",
      };
    }
    const client = new QlikEngineClient(cfg);
    const r = await client.evaluateMeasure({
      qlikAppId: args.qlikAppId,
      measureExpression: args.measureExpression,
      dimensions: args.dimensions,
    });
    if (r.ok) return { ok: true, data: { value: r.value } };
    // `timeout` from the engine client maps to `transport` on the
    // Qlik REST result type since the latter doesn't have a dedicated
    // timeout slot — the message text preserves the distinction.
    const reason = r.reason === "timeout" ? "transport" : r.reason;
    return { ok: false, reason, status: r.status, message: r.message };
  }

  /**
   * Task #217 — enumerate real distinct values for a Qlik dimension
   * `field` (top-`limit` by frequency) via the Engine API. Sources REAL
   * dimension values for per-tuple measure-fidelity sampling; returns
   * `not_configured` when the Engine endpoint can't be resolved so the
   * runner degrades honestly to grand-total-only. Reuses the same config
   * resolution + http→ws rewrite as `evaluateMeasure`.
   */
  async listFieldValues(args: {
    qlikAppId: string;
    field: string;
    limit: number;
  }): Promise<QlikSenseResult<{ values: Array<string | number | null> }>> {
    const { resolveQlikEngineConfig, QlikEngineClient } = await import("./qlikEngineClient");
    let cfg = (() => {
      if (!this.cfg.baseUrl) return null;
      const wsUrl = this.cfg.baseUrl
        .replace(/^http:\/\//i, "ws://")
        .replace(/^https:\/\//i, "wss://")
        .replace(/\/+$/, "");
      if (!/^wss?:\/\//i.test(wsUrl)) return null;
      return {
        wsUrl,
        token: this.cfg.token || null,
        timeoutMs: this.cfg.timeoutMs,
      };
    })();
    if (!cfg) cfg = resolveQlikEngineConfig();
    if (!cfg) {
      return {
        ok: false,
        reason: "not_configured",
        message: "Qlik Engine WebSocket URL not configured (set QLIK_BASELINE_BASE_URL or QLIK_ENGINE_WS_URL)",
      };
    }
    const client = new QlikEngineClient(cfg);
    const r = await client.listFieldValues({
      qlikAppId: args.qlikAppId,
      field: args.field,
      limit: args.limit,
    });
    if (r.ok) return { ok: true, data: { values: r.values } };
    const reason = r.reason === "timeout" ? "transport" : r.reason;
    return { ok: false, reason, status: r.status, message: r.message };
  }
}

/**
 * Per-app capture allowlist. Reads the `qlik_baseline_app_allowlist`
 * key from `app_settings` (comma-separated app IDs). Empty / unset
 * means "capture for every app" (existing #62 behavior). Pass-through
 * helper so routes/jobs.ts + worker/processor.ts don't both hand-roll
 * the same parsing.
 */
export function isAppCaptureEnabled(appId: string, allowlistRaw: string | null | undefined): boolean {
  if (!allowlistRaw) return true;
  const trimmed = allowlistRaw.trim();
  if (!trimmed) return true;
  const set = new Set(
    trimmed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  return set.size === 0 || set.has(appId);
}
