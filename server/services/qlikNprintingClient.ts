/**
 * Qlik NPrinting metadata adapter — Task #135 (companion to
 * `qlikCatalogClient.ts`).
 *
 * NPrinting publishes a list of "connections" (QlikView/Sense apps each
 * NPrinting report runs against) and "filters" — neither directly
 * exposes QVDs. What we DO get from the documented `/api/v1/connections`
 * endpoint is the connection name + the source app id, and from
 * `/api/v1/apps/{id}/objects` we get back the load script of the source
 * app — exactly the input the lineage walker needs.
 *
 * This client therefore exposes a single helper, `fetchNprintingScripts`,
 * which returns `[{ jobId: appId, loadScript }]` shaped to feed straight
 * into `buildProducerMap` from the lineage walker. Routes that want
 * lineage-discovery + suggestion emission compose the two.
 *
 * Deliberately small: no parsing, no mapping — the lineage walker owns
 * those. Tests drive a fake fetcher so we never hit a real NPrinting
 * server.
 */

export type QlikNprintingCredentials = {
  baseUrl: string;
  /** API token. NPrinting uses a session bearer or NTLM; we accept either as opaque. */
  apiKey: string;
  /** Override path for the `/connections` endpoint. */
  connectionsPath?: string;
  /** Override path template for app-script fetch — `{appId}` is replaced. */
  scriptPathTemplate?: string;
};

export type NprintingConnection = {
  id?: string;
  name?: string;
  sourceAppId?: string;
  /** Pass-through. */
  [key: string]: unknown;
};

export type NprintingScript = {
  jobId: string;
  loadScript: string;
};

export type FetchNprintingOptions = {
  pageSize?: number;
  maxApps?: number;
  fetcher?: (url: string, headers: Record<string, string>) => Promise<{
    statusCode: number;
    bodyText: () => Promise<string>;
    bodyJson: () => Promise<unknown>;
  }>;
};

/**
 * Fetch every NPrinting connection's source-app load script. Returns
 * one entry per app id (deduped) with the raw script text. Caller pipes
 * the result into `buildProducerMap` from `qvdLineageWalker`.
 */
export async function fetchNprintingScripts(
  creds: QlikNprintingCredentials,
  opts: FetchNprintingOptions = {},
): Promise<NprintingScript[]> {
  if (!creds.baseUrl) throw new Error("NPrinting base URL is required");
  if (!creds.apiKey) throw new Error("NPrinting API key is required");
  const fetcher = opts.fetcher ?? defaultFetcher;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${creds.apiKey}`,
    Accept: "application/json",
  };
  const connectionsPath = creds.connectionsPath ?? "/api/v1/connections";
  const scriptPathTemplate =
    creds.scriptPathTemplate ?? "/api/v1/apps/{appId}/script";
  const maxApps = Math.max(1, opts.maxApps ?? 1_000);

  const url = new URL(connectionsPath, creds.baseUrl);
  url.searchParams.set("limit", String(opts.pageSize ?? 500));
  const res = await fetcher(url.toString(), headers);
  if (res.statusCode < 200 || res.statusCode >= 300) {
    const body = await res.bodyText().catch(() => "");
    throw new Error(
      `NPrinting connections fetch failed (${res.statusCode})${body ? `: ${body.slice(0, 200)}` : ""}`,
    );
  }
  const page = await res.bodyJson();
  const conns = extractConnections(page);

  const seenAppIds = new Set<string>();
  const out: NprintingScript[] = [];
  for (const c of conns) {
    const appId = String(c.sourceAppId ?? "").trim();
    if (!appId || seenAppIds.has(appId)) continue;
    if (out.length >= maxApps) break;
    seenAppIds.add(appId);
    const scriptUrl = new URL(
      scriptPathTemplate.replace("{appId}", encodeURIComponent(appId)),
      creds.baseUrl,
    );
    const sres = await fetcher(scriptUrl.toString(), headers);
    if (sres.statusCode < 200 || sres.statusCode >= 300) {
      // Skip per-app failures rather than aborting the whole import; the
      // route attaches a per-app warning into its response so admins
      // see which apps were dropped.
      continue;
    }
    const body = await sres.bodyJson().catch(() => null);
    const loadScript = extractScriptText(body);
    if (!loadScript) continue;
    out.push({ jobId: appId, loadScript });
  }
  return out;
}

function extractConnections(payload: unknown): NprintingConnection[] {
  if (Array.isArray(payload)) return payload as NprintingConnection[];
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) return obj.data as NprintingConnection[];
    if (Array.isArray(obj.items)) return obj.items as NprintingConnection[];
  }
  throw new Error("NPrinting connections payload shape unrecognized");
}

function extractScriptText(payload: unknown): string {
  if (typeof payload === "string") return payload;
  if (!payload || typeof payload !== "object") return "";
  const obj = payload as Record<string, unknown>;
  // Common shapes across NPrinting versions.
  if (typeof obj.script === "string") return obj.script;
  if (typeof obj.loadScript === "string") return obj.loadScript;
  if (obj.data && typeof obj.data === "object") {
    const d = obj.data as Record<string, unknown>;
    if (typeof d.script === "string") return d.script;
    if (typeof d.loadScript === "string") return d.loadScript;
  }
  return "";
}

async function defaultFetcher(url: string, headers: Record<string, string>) {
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
