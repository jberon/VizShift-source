/**
 * Task #128 — XMLA-based PBIX measure evaluator.
 *
 * Sends a single-row DAX query to a configurable XMLA HTTP gateway and
 * returns the numeric value. Three deployment shapes are supported by
 * the same client surface — they differ only in the URL the operator
 * configures:
 *
 *   1. Power BI Premium / PPU XMLA endpoint
 *      `powerbi://api.powerbi.com/v1.0/myorg/<workspace>` is the
 *      AS-protocol form, but we use the HTTP `/v1.0/myorg/groups/
 *      <wsId>/datasets/<dsId>/executeQueries` REST surface (Power BI
 *      "Execute DAX Queries" API) so we can reach it from a Linux
 *      server pod. Bearer token = AAD access token for
 *      `https://analysis.windows.net/powerbi/api/.default`.
 *
 *   2. Microsoft Fabric XMLA endpoint — same shape as Power BI Premium
 *      because Fabric uses the same Analysis Services bits.
 *
 *   3. On-prem custom DAX HTTP gateway — Tabular Editor 3 Server, the
 *      `pbi-tools dax` CLI exposed behind a thin HTTPS shim, or the
 *      sample listener in `tools/postprocess-sidecar/dax-listener.ps1`
 *      (Task #128 follow-up). Whatever the operator runs, the wire
 *      contract is:
 *
 *        POST {endpoint}                              (admin-set URL)
 *        Authorization: Bearer {token}                 (encrypted setting)
 *        X-Requested-With: XMLHttpRequest
 *        Content-Type: application/json
 *        body: { datasetId?, query: "EVALUATE { ... }" }
 *
 *        200 OK
 *        { results: [{ tables: [{ rows: [ { "[Measure]": <number> } ] }] }] }
 *
 * Wire shape mirrors the Power BI Embedded `executeQueries` response
 * exactly so swapping a custom gateway in front of the real Power BI
 * REST API "just works".
 */

const DEFAULT_TIMEOUT_MS = 12000;
const SAFE_DAX_IDENT = /^[A-Za-z_][A-Za-z0-9_ ]{0,200}$/;

export interface XmlaConfig {
  endpoint: string;
  token: string | null;
  /** Optional Power BI dataset id (forwarded in the body for the REST shape). */
  datasetId: string | null;
  timeoutMs: number;
}

export type XmlaEvaluatorReason =
  | "not_configured"
  | "auth"
  | "transport"
  | "parse"
  | "http"
  | "timeout";

export type XmlaEvaluatorResult =
  | { ok: true; value: number | null }
  | { ok: false; reason: XmlaEvaluatorReason; status?: number; message: string };

interface ExecuteQueriesResponse {
  results?: Array<{ tables?: Array<{ rows?: Array<Record<string, unknown>> }> }>;
}

/**
 * Quote a DAX identifier for use inside `'Table'[Column]` or as a
 * scalar literal. We refuse anything outside the conservative
 * identifier shape because the dim signatures + measure names are
 * either machine-generated (from the conversion engine) or admin-
 * curated, and a permissive escape would invite a DAX-injection class
 * of bug.
 */
export function escapeDaxStringLiteral(s: string): string {
  return `"${String(s).replace(/"/g, '""')}"`;
}

/**
 * Build the EVALUATE row-context query that returns one number for
 * `(measure, dimensionTuple)`. Strategy: wrap the measure call in
 * `CALCULATE` with a `KEEPFILTERS(TREATAS({(...)}, ...))` filter so
 * we don't depend on whether the dim columns live in a single table
 * or multiple. For the per-tuple case TREATAS over a singleton table
 * is the cleanest, vendor-agnostic shape (works against PBI Premium,
 * Fabric, and Tabular Editor 3 alike).
 *
 *   EVALUATE
 *   ROW(
 *     "Value",
 *     CALCULATE(
 *       [MeasureName],
 *       KEEPFILTERS(
 *         TREATAS(
 *           { ("DimVal1", "DimVal2") },
 *           'Table1'[Col1], 'Table2'[Col2]
 *         )
 *       )
 *     )
 *   )
 *
 * `dimensions` carries the resolved (table, column, value) tuple. Empty
 * dimensions → unfiltered measure (returns the grand total).
 */
export function buildExecuteDaxQuery(
  measureName: string,
  dimensions: ReadonlyArray<{ table: string; column: string; value: string | number | null }>,
): string {
  if (!SAFE_DAX_IDENT.test(measureName)) {
    throw new Error(`unsafe DAX measure identifier: ${measureName}`);
  }
  for (const d of dimensions) {
    if (!SAFE_DAX_IDENT.test(d.table) || !SAFE_DAX_IDENT.test(d.column)) {
      throw new Error(`unsafe DAX identifier in dim tuple: ${d.table}[${d.column}]`);
    }
  }
  const measureRef = `[${measureName}]`;
  if (dimensions.length === 0) {
    return `EVALUATE ROW("Value", ${measureRef})`;
  }
  const valueTuple = dimensions
    .map((d) => {
      if (d.value === null) return `BLANK()`;
      if (typeof d.value === "number" && Number.isFinite(d.value)) return String(d.value);
      return escapeDaxStringLiteral(String(d.value));
    })
    .join(", ");
  const colRefs = dimensions
    .map((d) => `'${d.table.replace(/'/g, "''")}'[${d.column}]`)
    .join(", ");
  return [
    "EVALUATE",
    "ROW(",
    `  "Value",`,
    `  CALCULATE(${measureRef}, KEEPFILTERS(TREATAS({(${valueTuple})}, ${colRefs})))`,
    ")",
  ].join("\n");
}

export function resolveXmlaConfigFromEnv(): XmlaConfig | null {
  const endpoint = process.env.XMLA_ENDPOINT;
  if (!endpoint) return null;
  const rawTimeout = process.env.XMLA_TIMEOUT_MS;
  const parsed = rawTimeout ? Number(rawTimeout) : DEFAULT_TIMEOUT_MS;
  return {
    endpoint: endpoint.trim(),
    token: process.env.XMLA_TOKEN ?? null,
    datasetId: process.env.XMLA_DATASET_ID ?? null,
    timeoutMs: Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

export class XmlaEvaluator {
  constructor(private readonly cfg: XmlaConfig) {}

  async evaluateMeasure(args: {
    measureName: string;
    dimensions: ReadonlyArray<{ table: string; column: string; value: string | number | null }>;
  }): Promise<XmlaEvaluatorResult> {
    let dax: string;
    try {
      dax = buildExecuteDaxQuery(args.measureName, args.dimensions);
    } catch (e) {
      return { ok: false, reason: "parse", message: (e as Error).message };
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
    };
    if (this.cfg.token) headers["Authorization"] = `Bearer ${this.cfg.token}`;
    // Power BI `/v1.0/myorg/.../executeQueries` (and the on-prem
     // sidecar listener at tools/postprocess-sidecar/xmla-listener.ps1)
     // both require an array under `queries`; sending a top-level
     // `query` was a contract regression caught in code review #2.
     const body: Record<string, unknown> = {
       queries: [{ query: dax }],
       ...(this.cfg.datasetId ? { datasetId: this.cfg.datasetId } : {}),
     };
    let r: Response;
    try {
      r = await fetchWithTimeout(
        this.cfg.endpoint,
        { method: "POST", headers, body: JSON.stringify(body) },
        this.cfg.timeoutMs,
      );
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("aborted") || msg.includes("AbortError")) {
        return {
          ok: false,
          reason: "timeout",
          message: `XMLA evaluate timed out after ${this.cfg.timeoutMs}ms`,
        };
      }
      return { ok: false, reason: "transport", message: msg };
    }
    if (r.status === 401 || r.status === 403) {
      return { ok: false, reason: "auth", status: r.status, message: `XMLA auth failed (${r.status})` };
    }
    if (!r.ok) {
      let detail = "";
      try {
        detail = (await r.text()).slice(0, 500);
      } catch {
        /* noop */
      }
      return {
        ok: false,
        reason: "http",
        status: r.status,
        message: `XMLA HTTP ${r.status}${detail ? `: ${detail}` : ""}`,
      };
    }
    let parsed: ExecuteQueriesResponse;
    try {
      parsed = (await r.json()) as ExecuteQueriesResponse;
    } catch (e) {
      return { ok: false, reason: "parse", message: `XMLA non-JSON response: ${(e as Error).message}` };
    }
    const rows = parsed.results?.[0]?.tables?.[0]?.rows;
    if (!rows || rows.length === 0) {
      return { ok: true, value: null };
    }
    const row = rows[0];
    const raw =
      row["[Value]"] ??
      row["Value"] ??
      Object.values(row).find((v) => typeof v === "number" || typeof v === "string");
    if (raw === null || raw === undefined) return { ok: true, value: null };
    const num = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(num)) return { ok: true, value: null };
    return { ok: true, value: num };
  }
}
