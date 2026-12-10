/**
 * Task #78 — Collibra DGC lineage provider.
 *
 * Posts the OpenLineage RunEvent to Collibra's lineage harvester
 * inbox endpoint at `{baseUrl}/rest/2.0/lineage/openLineage`.
 * Operators wire that endpoint to the appropriate domain mapping
 * inside Collibra (see `docs/lineage.md` §Collibra).
 */
import { classifyHttpStatus, LineageEmitError, type LineageProvider } from "./provider";
import type { RunEvent } from "./facets";

export interface CollibraProviderOpts {
  /** e.g. `https://<tenant>.collibra.com`. */
  baseUrl: string;
  /** DGC API token (Bearer). */
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class CollibraProvider implements LineageProvider {
  readonly name = "collibra";
  constructor(private readonly opts: CollibraProviderOpts) {}

  async emit(event: RunEvent, signal?: AbortSignal): Promise<void> {
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    const ctrl = new AbortController();
    const onExternalAbort = () => ctrl.abort();
    if (signal) signal.addEventListener("abort", onExternalAbort);
    const t = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 10_000);
    try {
      const url = `${this.opts.baseUrl.replace(/\/+$/, "")}/rest/2.0/lineage/openLineage`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.opts.token}`,
        },
        body: JSON.stringify(event),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new LineageEmitError(
          `collibra emit ${res.status}: ${text.slice(0, 200)}`,
          classifyHttpStatus(res.status),
          res.status,
        );
      }
    } catch (err) {
      if (err instanceof LineageEmitError) throw err;
      throw new LineageEmitError(
        `collibra transport: ${(err as Error).message}`,
        true,
      );
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }
}
