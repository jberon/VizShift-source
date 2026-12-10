/**
 * Task #78 — Microsoft Purview lineage provider.
 *
 * Purview exposes an Atlas-compatible REST surface at
 * `{accountUrl}/catalog/api/atlas/v2/entity/bulk`. Auth via AAD bearer.
 *
 * v1 mapping: each RunEvent → one `Process` entity (the conversion job)
 * + one `DataSet` entity per input/output, all upserted in one bulk
 * call. The `Process.qualifiedName` is keyed on the VizShift run id so
 * re-emission is idempotent inside Purview's entity-merge semantics.
 */
import { classifyHttpStatus, LineageEmitError, type LineageProvider } from "./provider";
import type { RunEvent } from "./facets";

export interface PurviewProviderOpts {
  /** e.g. `https://<account>.purview.azure.com`. */
  accountUrl: string;
  /** Token provider — called for every emit so AAD rotation is free. */
  tokenProvider: () => Promise<string>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface AtlasEntity {
  typeName: string;
  attributes: Record<string, unknown>;
}

export class PurviewProvider implements LineageProvider {
  readonly name = "purview";
  constructor(private readonly opts: PurviewProviderOpts) {}

  async emit(event: RunEvent, signal?: AbortSignal): Promise<void> {
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    const token = await this.opts.tokenProvider();
    const ctrl = new AbortController();
    const onExternalAbort = () => ctrl.abort();
    if (signal) signal.addEventListener("abort", onExternalAbort);
    const t = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 10_000);
    try {
      const url = `${this.opts.accountUrl.replace(/\/+$/, "")}/catalog/api/atlas/v2/entity/bulk`;
      const body = toAtlasEntities(event);
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new LineageEmitError(
          `purview emit ${res.status}: ${text.slice(0, 200)}`,
          classifyHttpStatus(res.status),
          res.status,
        );
      }
    } catch (err) {
      if (err instanceof LineageEmitError) throw err;
      throw new LineageEmitError(
        `purview transport: ${(err as Error).message}`,
        true,
      );
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export function toAtlasEntities(event: RunEvent): { entities: AtlasEntity[] } {
  const datasetQN = (d: { namespace: string; name: string }) =>
    `${d.namespace}/${d.name}`;
  const datasets: AtlasEntity[] = [...event.inputs, ...event.outputs].map((d) => ({
    typeName: "DataSet",
    attributes: {
      qualifiedName: datasetQN(d),
      name: d.name,
      namespace: d.namespace,
    },
  }));
  const processEntity: AtlasEntity = {
    typeName: "Process",
    attributes: {
      qualifiedName: `vizshift://${event.job.namespace}/${event.job.name}/${event.run.runId}`,
      name: event.job.name,
      inputs: event.inputs.map((d) => ({
        typeName: "DataSet",
        uniqueAttributes: { qualifiedName: datasetQN(d) },
      })),
      outputs: event.outputs.map((d) => ({
        typeName: "DataSet",
        uniqueAttributes: { qualifiedName: datasetQN(d) },
      })),
    },
  };
  return { entities: [...datasets, processEntity] };
}

/**
 * Default AAD client-credentials token provider. Returns an async fn so
 * `@azure/identity` can be pulled in dynamically by callers that want
 * managed identity instead — non-Azure installs avoid the SDK weight
 * entirely by leaving `LINEAGE_PROVIDER=none`.
 *
 * In-memory token cache: AAD client-credentials tokens are typically
 * good for ~60 minutes; we cache until 60s before the AAD-reported
 * expiry (or 5 min if the response omits `expires_in`) to amortize the
 * `/oauth2/v2.0/token` round-trip across the conversion backlog and
 * avoid AAD throttling under bulk backfill.
 */
export function createAadClientCredentialsTokenProvider(opts: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
  fetchImpl?: typeof fetch;
  /** Test seam — defaults to `Date.now`. */
  now?: () => number;
}): () => Promise<string> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const scope = opts.scope ?? "https://purview.azure.net/.default";
  let cached: { token: string; expiresAtMs: number } | null = null;
  let inflight: Promise<string> | null = null;

  return async () => {
    if (cached && cached.expiresAtMs > now()) return cached.token;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const res = await fetchImpl(
          `https://login.microsoftonline.com/${encodeURIComponent(opts.tenantId)}/oauth2/v2.0/token`,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: opts.clientId,
              client_secret: opts.clientSecret,
              scope,
              grant_type: "client_credentials",
            }).toString(),
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(`AAD token ${res.status}: ${text.slice(0, 200)}`);
        }
        const j = (await res.json()) as {
          access_token: string;
          expires_in?: number;
        };
        if (!j.access_token) throw new Error("AAD response missing access_token");
        const ttlSec = typeof j.expires_in === "number" && j.expires_in > 60
          ? j.expires_in - 60
          : 300;
        cached = { token: j.access_token, expiresAtMs: now() + ttlSec * 1000 };
        return j.access_token;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };
}
