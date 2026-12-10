/**
 * Task #78 — pluggable lineage-emit provider interface.
 *
 * Implementations live in `purview.ts`, `collibra.ts`, `marquez.ts`.
 * The factory in `index.ts` resolves the active provider from
 * `LINEAGE_PROVIDER`. The dispatcher in `index.ts` retries on
 * `LineageEmitError(retriable=true)` and gives up otherwise.
 */
import type { RunEvent } from "./facets";

export interface LineageProvider {
  /** Stable identifier persisted on `lineage_dispatch_outbox.provider`. */
  readonly name: string;
  /** Send the event. Throws `LineageEmitError` on failure. */
  emit(event: RunEvent, signal?: AbortSignal): Promise<void>;
}

export class LineageEmitError extends Error {
  constructor(
    message: string,
    public readonly retriable: boolean,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = "LineageEmitError";
  }
}

/** 5xx + 429 are worth a retry; 4xx (other) is a permanent rejection. */
export function classifyHttpStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 408;
}
