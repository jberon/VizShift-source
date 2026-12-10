/**
 * Task #78 — Marquez / generic OpenLineage HTTP provider.
 *
 * Posts the RunEvent to `{MARQUEZ_URL}/api/v1/lineage` per the
 * OpenLineage spec. Intended both for live Marquez deployments and as
 * the file-of-record sink for offline / customer-self-host catalogs
 * that consume the OpenLineage JSON natively.
 */
import { classifyHttpStatus, LineageEmitError, type LineageProvider } from "./provider";
import type { RunEvent } from "./facets";

export interface MarquezProviderOpts {
  url: string;
  token?: string;
  timeoutMs?: number;
  /** Test seam — defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export class MarquezProvider implements LineageProvider {
  readonly name = "marquez";
  constructor(private readonly opts: MarquezProviderOpts) {}

  async emit(event: RunEvent, signal?: AbortSignal): Promise<void> {
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    const ctrl = new AbortController();
    const onExternalAbort = () => ctrl.abort();
    if (signal) signal.addEventListener("abort", onExternalAbort);
    const t = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 10_000);
    try {
      const url = `${this.opts.url.replace(/\/+$/, "")}/api/v1/lineage`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.opts.token ? { Authorization: `Bearer ${this.opts.token}` } : {}),
        },
        body: JSON.stringify(event),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new LineageEmitError(
          `marquez emit ${res.status}: ${text.slice(0, 200)}`,
          classifyHttpStatus(res.status),
          res.status,
        );
      }
    } catch (err) {
      if (err instanceof LineageEmitError) throw err;
      throw new LineageEmitError(
        `marquez transport: ${(err as Error).message}`,
        true,
      );
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }
}
