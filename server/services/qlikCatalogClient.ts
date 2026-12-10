/**
 * Qlik Sense catalog adapter — pulls QVD-to-source mappings from the
 * QRS REST API and converts them to QVD registry insert rows.
 *
 * The on-prem QRS exposes data connections and (via the data lineage
 * endpoint) the upstream a given QVD was generated from. The shape this
 * adapter expects is the documented `/qrs/dataconnection/full` response
 * — an array of `{ name, connectionstring, type, ... }` entries. For
 * each entry we infer:
 *
 *   - `filename_pattern` from the connection's `name` field (the ops
 *     team typically names connections after the QVD they hydrate, e.g.
 *     `Sales_2024.qvd` or `Sales_*`). The admin can rename in the
 *     dry-run preview before confirming.
 *   - `upstream_kind` from the `type` field (`OLEDB|ODBC|Folder` →
 *     `sql_server|odbc|csv`/`parquet`/...).
 *   - `upstream_config` parsed out of the connection string.
 *
 * Anything we can't confidently classify is returned with whatever
 * fields we did extract — the dry-run will then mark it `skip` for
 * missing required config, and the admin sees exactly which rows need
 * manual cleanup. We never silently drop a row.
 *
 * Auth: Qlik QRS uses an API key passed as `X-Qlik-Xrfkey` + a
 * certificate header *or* (cloud) a bearer token. We support a simple
 * bearer-token mode here — operators on QSE-on-Windows typically front
 * the proxy with a token-issuing reverse proxy, which is the supported
 * production pattern.
 */
import type { InsertQvdRegistryEntry } from "@shared/schema";
import {
  qvdRegistryInsertSchema,
  validateUpstreamConfig,
  type QvdUpstreamConfig,
  type QvdUpstreamKind,
} from "./qvdRegistry";

export type QlikCatalogCredentials = {
  baseUrl: string;
  apiKey: string;
  /** Defaults to `/qrs/dataconnection/full`. */
  path?: string;
  /** Optional Qlik virtual-proxy XRF key. */
  xrfKey?: string;
};

export type QlikCatalogConnection = {
  id?: string;
  name?: string;
  type?: string;
  connectionstring?: string;
  // Pass-through for additional fields some QSE proxies inject.
  [key: string]: unknown;
};

export type CatalogFetchResult = {
  raw: QlikCatalogConnection[];
  candidates: Array<{
    source: QlikCatalogConnection;
    payload: InsertQvdRegistryEntry;
    /** Reason the mapper couldn't produce a valid row (skip-side preview). */
    skipReason?: string;
  }>;
};

export type FetchCatalogOptions = {
  /** Page size for `?take=` paging. QSE caps at 10_000; default 500. */
  pageSize?: number;
  /** Hard cap on total rows fetched (defense against runaway loops). */
  maxRows?: number;
  /** Max retry attempts per page on transient failures (5xx, 429, network). Default 3. */
  maxRetries?: number;
  /** Base backoff in ms; doubled per retry with jitter. Default 500. */
  retryBackoffMs?: number;
  /** Optional injected fetcher — used by tests to avoid real HTTP. */
  fetcher?: (url: string, headers: Record<string, string>) => Promise<{
    statusCode: number;
    bodyText: () => Promise<string>;
    bodyJson: () => Promise<unknown>;
  }>;
};

/**
 * Live HTTP fetch — returns raw catalog rows.
 *
 * Pages via QRS-style `?skip=&take=` until the server returns fewer
 * than `pageSize` rows (or an empty page). Retries on transient errors
 * (HTTP 408/425/429/5xx and undici network throws) with exponential
 * backoff + jitter. Bounded by `maxRows` so a misconfigured catalog
 * can't OOM the importer.
 */
export async function fetchCatalog(
  creds: QlikCatalogCredentials,
  opts: FetchCatalogOptions = {},
): Promise<QlikCatalogConnection[]> {
  if (!creds.baseUrl) throw new Error("Qlik catalog base URL is required");
  if (!creds.apiKey) throw new Error("Qlik catalog API key is required");
  const pageSize = Math.max(1, Math.min(opts.pageSize ?? 500, 10_000));
  const maxRows = Math.max(pageSize, opts.maxRows ?? 100_000);
  const maxRetries = Math.max(0, opts.maxRetries ?? 3);
  const baseBackoff = Math.max(50, opts.retryBackoffMs ?? 500);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${creds.apiKey}`,
    Accept: "application/json",
  };
  if (creds.xrfKey) headers["X-Qlik-Xrfkey"] = creds.xrfKey;

  const fetcher = opts.fetcher ?? defaultFetcher;
  const all: QlikCatalogConnection[] = [];
  let skip = 0;

  while (all.length < maxRows) {
    const url = new URL(creds.path ?? "/qrs/dataconnection/full", creds.baseUrl);
    if (creds.xrfKey) url.searchParams.set("xrfkey", creds.xrfKey);
    // QRS uses skip/take; Qlik Cloud uses limit/offset. Send both —
    // unrecognized params are ignored, recognized ones drive paging.
    url.searchParams.set("skip", String(skip));
    url.searchParams.set("take", String(pageSize));
    url.searchParams.set("offset", String(skip));
    url.searchParams.set("limit", String(pageSize));

    let lastErr: Error | undefined;
    let page: unknown | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      let res: { statusCode: number; bodyText: () => Promise<string>; bodyJson: () => Promise<unknown> };
      try {
        res = await fetcher(url.toString(), headers);
      } catch (err) {
        // Network / undici throw — retryable up to maxRetries.
        lastErr = err as Error;
        if (attempt === maxRetries) throw lastErr;
        await sleep(baseBackoff * Math.pow(2, attempt) + Math.floor(Math.random() * 100));
        continue;
      }
      if (res.statusCode >= 200 && res.statusCode < 300) {
        page = await res.bodyJson();
        lastErr = undefined;
        break;
      }
      const body = await res.bodyText().catch(() => "");
      const errMsg = `Qlik catalog responded ${res.statusCode}${body ? `: ${body.slice(0, 200)}` : ""}`;
      // Non-retryable HTTP error — fail immediately so we don't burn
      // the retry budget on a permanent 401 / 403 / 404.
      if (!isRetryableStatus(res.statusCode)) throw new Error(errMsg);
      lastErr = new Error(errMsg);
      if (attempt === maxRetries) throw lastErr;
      await sleep(baseBackoff * Math.pow(2, attempt) + Math.floor(Math.random() * 100));
    }
    if (lastErr) throw lastErr;

    // Qlik Cloud wraps results in `{ data: [...] }`; QRS returns a bare array.
    let rows: unknown[];
    if (Array.isArray(page)) rows = page;
    else if (page && typeof page === "object" && Array.isArray((page as any).data)) {
      rows = (page as any).data;
    } else {
      throw new Error("Qlik catalog response shape unrecognized (expected array or {data: array})");
    }

    if (rows.length === 0) break;
    for (const r of rows) all.push(r as QlikCatalogConnection);
    if (rows.length < pageSize) break;
    skip += rows.length;
  }
  return all;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function isRetryableStatus(s: number): boolean {
  return s === 408 || s === 425 || s === 429 || (s >= 500 && s < 600);
}

async function defaultFetcher(url: string, headers: Record<string, string>) {
  // Lazy import — undici's top-level CacheStorage init throws on some
  // node test runners; we only need the simple `request` helper here
  // and only when the route actually fires.
  const { request } = await import("undici");
  const res = await request(url, {
    method: "GET",
    headers,
    bodyTimeout: 30_000,
    headersTimeout: 30_000,
  });
  return {
    statusCode: res.statusCode,
    bodyText: () => res.body.text(),
    bodyJson: () => res.body.json(),
  };
}

/**
 * Map raw catalog rows to registry insert payloads. Pure function so
 * tests can drive it without mocking `undici`.
 */
export function mapCatalogToCandidates(
  rows: QlikCatalogConnection[],
): CatalogFetchResult["candidates"] {
  const out: CatalogFetchResult["candidates"] = [];
  for (const row of rows) {
    const name = String(row.name ?? "").trim();
    if (!name) {
      out.push({
        source: row,
        payload: emptyPayload(),
        skipReason: "Catalog row has no `name` to derive a pattern from",
      });
      continue;
    }
    const filenamePattern = normalizePattern(name);
    const kindResult = inferKind(row);
    const upstreamConfig = parseConnectionString(
      String(row.connectionstring ?? ""),
      kindResult.kind,
    );
    const payload: InsertQvdRegistryEntry = {
      filenamePattern,
      upstreamKind: kindResult.kind,
      upstreamConfig,
      notes: `Imported from Qlik catalog (${row.type ?? "unknown type"}${row.id ? `, id=${row.id}` : ""})`,
    };
    // Run the same Zod insert schema the manual-create + CSV importer
    // use, so catalog rows can never bypass schema-level invariants
    // (pattern character set / length, kind enum, config shape, etc).
    const parsed = qvdRegistryInsertSchema.safeParse(payload);
    if (!parsed.success) {
      out.push({
        source: row,
        payload,
        skipReason: `${parsed.error.issues[0]?.message ?? "invalid row"} (catalog row could not be auto-mapped — edit manually)`,
      });
      continue;
    }
    const cfgCheck = validateUpstreamConfig(parsed.data.upstreamKind, parsed.data.upstreamConfig);
    out.push({
      source: row,
      payload: parsed.data,
      ...(cfgCheck.ok
        ? {}
        : { skipReason: `${cfgCheck.error} (catalog row could not be auto-mapped — edit manually)` }),
    });
  }
  return out;
}

function emptyPayload(): InsertQvdRegistryEntry {
  return {
    filenamePattern: "",
    upstreamKind: "sql_server",
    upstreamConfig: {},
    notes: "Imported from Qlik catalog",
  };
}

/**
 * Normalize a Qlik connection name into a basename pattern. Strips a
 * leading folder and forces a `.qvd` suffix when the operator named
 * the connection without one.
 */
export function normalizePattern(name: string): string {
  let p = name.split(/[\\/]/).pop() ?? name;
  // Trim wrapping quotes.
  p = p.replace(/^['"]|['"]$/g, "").trim();
  if (!/\.(qvd|qvw|qvf)$/i.test(p) && !p.includes("*")) {
    p += ".qvd";
  }
  // Cap to schema max (255).
  return p.slice(0, 255);
}

function inferKind(row: QlikCatalogConnection): { kind: QvdUpstreamKind } {
  const t = String(row.type ?? "").toLowerCase();
  const cs = String(row.connectionstring ?? "").toLowerCase();
  // Provider-token wins; fall back to type word.
  if (cs.includes("microsoft sql server") || cs.includes("sqlncli") || cs.includes("sqloledb")) {
    return { kind: "sql_server" };
  }
  if (cs.includes("oracle") || t.includes("oracle")) return { kind: "oracle" };
  if (cs.includes("postgres") || t.includes("postgres")) return { kind: "postgres" };
  if (cs.includes("mysql") || t.includes("mysql")) return { kind: "mysql" };
  if (t.includes("odbc") || cs.includes("dsn=")) return { kind: "odbc" };
  if (cs.endsWith(".parquet") || t.includes("parquet")) return { kind: "parquet" };
  if (cs.endsWith(".csv") || t.includes("folder") || t.includes("csv")) {
    return { kind: "csv" };
  }
  // Default — admin will fix it in the preview.
  return { kind: "sql_server" };
}

/**
 * Parse a Qlik OLEDB/ODBC/Folder connection string into upstream_config
 * fields. Conservative: anything ambiguous goes into `notes` via the
 * caller; this function only returns fields it can confidently assign.
 */
export function parseConnectionString(
  cs: string,
  kind: QvdUpstreamKind,
): QvdUpstreamConfig {
  const cfg: QvdUpstreamConfig = {};
  if (!cs) return cfg;

  // Folder/file connection — `connectionstring` is just a path.
  if (kind === "csv" || kind === "parquet") {
    cfg.filePath = cs.trim().replace(/^['"]|['"]$/g, "");
    return cfg;
  }

  // Tokenized k=v;k=v pairs. Split on `;` outside of braces (common
  // for `Initial Catalog={my db}` style).
  const tokens: string[] = [];
  let buf = "";
  let depth = 0;
  for (const c of cs) {
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    if (c === ";" && depth === 0) {
      if (buf.trim()) tokens.push(buf.trim());
      buf = "";
    } else {
      buf += c;
    }
  }
  if (buf.trim()) tokens.push(buf.trim());

  for (const tok of tokens) {
    const eq = tok.indexOf("=");
    if (eq <= 0) continue;
    const k = tok.slice(0, eq).trim().toLowerCase();
    const v = tok.slice(eq + 1).trim().replace(/^[{'"]|[}'"]$/g, "");
    if (!v) continue;
    if (k === "data source" || k === "server" || k === "host") cfg.server = v;
    else if (k === "initial catalog" || k === "database") cfg.database = v;
    else if (k === "schema") cfg.schema = v;
    else if (k === "dsn") cfg.dsn = v;
    else if (k === "tns" || k === "tnsname" || k === "service_name") cfg.tnsName = v;
  }
  return cfg;
}
