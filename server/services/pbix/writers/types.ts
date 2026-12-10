import type { IrPbix } from "../ir";

/**
 * PBIX writer contract (Task #81). Two implementations:
 *
 *   - `legacyWriter` — hand-rolled JSZip emission, runs anywhere
 *     (Linux/CI/dev). The path that has shipped to production since
 *     v1.0. Kept as the fallback so we never wedge on sidecar
 *     unavailability.
 *
 *   - `pbiToolsWriter` — drives `pbi-tools core compile` (MIT, open
 *     source) on the postprocess Windows sidecar. pbi-tools owns the
 *     Microsoft-schema-validation responsibility, so when it's available
 *     we get an upstream guarantee that the PBIX will open in Power BI
 *     Desktop. Linux-side this writer is `isAvailable()=false` and
 *     `selectWriter()` falls back to `legacy`.
 */
export interface PbixWriter {
  /** Stable identifier for logging + audit (`legacy`, `pbi-tools`, …). */
  readonly name: string;
  /**
   * Cheap pre-flight. Should not throw; return false on any unmet
   * precondition (env unset, sidecar unreachable, dependency missing).
   * Selectors that need a hard fail must call `write()` and let it
   * throw with a typed reason.
   */
  isAvailable(): Promise<boolean>;
  /**
   * Serialize the IR to a PBIX byte buffer. MUST throw `PbixWriterError`
   * on failure so the selector can decide whether to fall back.
   */
  write(ir: IrPbix): Promise<Buffer>;
}

/**
 * Typed writer error. `retriable` distinguishes a transient sidecar
 * failure (sidecar restart, network blip — selector falls back) from a
 * deterministic IR-shape problem the user has to fix (selector
 * surfaces, no fallback).
 */
export class PbixWriterError extends Error {
  constructor(
    message: string,
    public readonly writer: string,
    public readonly retriable: boolean,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "PbixWriterError";
  }
}
