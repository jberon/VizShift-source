/**
 * QVD-to-Parquet sidecar HTTP client — Task #135.
 *
 * The sidecar is a separately-deployed .NET 8 console / HTTP service
 * that owns the QVD binary reader (we lean on the open-source community
 * Parquet/QVD libraries that already exist in the .NET ecosystem rather
 * than reverse-engineering the format in TypeScript). The contract is
 * documented in `tools/qvd-parquet-sidecar/README.md`.
 *
 * Wire shape:
 *   POST {SIDECAR}/materialize
 *     body = { qvdUrl, parquetTargetUrl, jobId, qvdBasename }
 *   ⇒    { ok: true, parquetUrl, rowCount, sizeBytes, sha256 }
 *   or  { ok: false, error: "reason" }    (HTTP 200 with structured error)
 *   non-200 ⇒ thrown
 *
 * Encrypted QVDs are out of scope (per Task #135 spec). The sidecar
 * MUST refuse them with `error: "encrypted_qvd_unsupported"`; the
 * client surfaces that verbatim.
 */

export interface QvdParquetSidecarConfig {
  /** Base URL — e.g. `http://qvd-parquet:8080`. Required. */
  baseUrl: string;
  /** Bearer token for sidecar auth. Optional in dev; required in prod. */
  apiKey?: string;
  /** Per-call timeout (ms). Default 5 minutes. */
  timeoutMs?: number;
  /** Injected fetcher for tests. */
  fetcher?: SidecarFetcher;
}

export interface MaterializeRequest {
  /** Storage adapter URL of the source QVD. */
  qvdUrl: string;
  /** Storage adapter URL where the sidecar should write the Parquet output. */
  parquetTargetUrl: string;
  /** Originating conversion job (used by the sidecar for log correlation). */
  jobId: string | null;
  /** Lowercase basename for log correlation. */
  qvdBasename: string;
}

export interface MaterializeSuccess {
  ok: true;
  parquetUrl: string;
  rowCount: number;
  sizeBytes: number;
  sha256: string;
}

export interface MaterializeFailure {
  ok: false;
  error: string;
  /** Optional structured detail the sidecar may emit. */
  detail?: string;
}

export type MaterializeResult = MaterializeSuccess | MaterializeFailure;

export type SidecarFetcher = (
  url: string,
  init: {
    method: "POST" | "GET";
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  },
) => Promise<{
  statusCode: number;
  bodyText: () => Promise<string>;
  bodyJson: () => Promise<unknown>;
}>;

export class QvdParquetSidecar {
  constructor(private readonly cfg: QvdParquetSidecarConfig) {
    if (!cfg.baseUrl) throw new Error("QvdParquetSidecar: baseUrl is required");
  }

  async materialize(req: MaterializeRequest): Promise<MaterializeResult> {
    if (!req.qvdUrl) throw new Error("materialize: qvdUrl is required");
    if (!req.parquetTargetUrl) throw new Error("materialize: parquetTargetUrl is required");
    const fetcher = this.cfg.fetcher ?? defaultFetcher;
    const url = new URL("/materialize", this.cfg.baseUrl).toString();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (this.cfg.apiKey) headers.Authorization = `Bearer ${this.cfg.apiKey}`;
    const res = await fetcher(url, {
      method: "POST",
      headers,
      body: JSON.stringify(req),
      timeoutMs: this.cfg.timeoutMs ?? 5 * 60 * 1000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      const body = await res.bodyText().catch(() => "");
      throw new Error(
        `QVD sidecar non-2xx (${res.statusCode})${body ? `: ${body.slice(0, 200)}` : ""}`,
      );
    }
    const payload = (await res.bodyJson().catch(() => null)) as MaterializeResult | null;
    if (!payload || typeof payload !== "object" || typeof (payload as any).ok !== "boolean") {
      throw new Error("QVD sidecar returned an unrecognized payload shape");
    }
    return payload;
  }

  /**
   * Probe — returns true if the sidecar is reachable + healthy.
   *
   * Per the contract in `tools/qvd-parquet-sidecar/README.md` this is a
   * `GET /health` (no body, no auth).
   */
  async healthcheck(): Promise<boolean> {
    const fetcher = this.cfg.fetcher ?? defaultFetcher;
    const url = new URL("/health", this.cfg.baseUrl).toString();
    try {
      const res = await fetcher(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        timeoutMs: 5_000,
      });
      return res.statusCode >= 200 && res.statusCode < 300;
    } catch {
      return false;
    }
  }
}

const defaultFetcher: SidecarFetcher = async (url, init) => {
  const { request } = await import("undici");
  const res = await request(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    bodyTimeout: init.timeoutMs,
    headersTimeout: Math.min(init.timeoutMs, 30_000),
  });
  return {
    statusCode: res.statusCode,
    bodyText: () => res.body.text(),
    bodyJson: () => res.body.json(),
  };
};
