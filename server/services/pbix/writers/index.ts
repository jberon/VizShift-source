import type { IrPbix } from "../ir";
import { legacyWriter } from "./legacyWriter";
import { pbiToolsWriter } from "./pbiToolsWriter";
import { type PbixWriter, PbixWriterError } from "./types";

export { PbixWriterError } from "./types";
export type { PbixWriter } from "./types";
export { legacyWriter } from "./legacyWriter";
export { pbiToolsWriter } from "./pbiToolsWriter";

/**
 * Writer-selection policy (Task #81).
 *
 * `PBIX_WRITER=auto` (default): probe pbi-tools first; fall back to
 *   legacy when the sidecar is unconfigured/unreachable. This is the
 *   on-prem-friendly default — Linux-only deployments transparently
 *   keep using legacy, Windows-equipped ones get upstream Microsoft
 *   schema validation through pbi-tools.
 * `PBIX_WRITER=pbi-tools`: hard-require pbi-tools; throw if
 *   unavailable. Use in environments where the audit team requires the
 *   schema-validated path.
 * `PBIX_WRITER=legacy`: hard-pin legacy. Use for repro of pre-#81
 *   behavior or when intentionally bypassing the sidecar.
 */
export type WriterMode = "auto" | "pbi-tools" | "legacy";

export function resolveWriterMode(): WriterMode {
  const raw = (process.env.PBIX_WRITER ?? "auto").trim().toLowerCase();
  if (raw === "pbi-tools" || raw === "pbitools") return "pbi-tools";
  if (raw === "legacy") return "legacy";
  return "auto";
}

export interface WritePbixResult {
  buffer: Buffer;
  /** Which writer actually produced the bytes — for audit + telemetry. */
  writer: "legacy" | "pbi-tools";
  /** True ⇒ a configured/preferred writer failed and we fell back. */
  fellBack: boolean;
  /** Fallback reason (`PbixWriterError.message`), undefined when no fallback. */
  fallbackReason?: string;
  /**
   * True ⇒ `auto` mode wanted pbi-tools but the sidecar was
   * unconfigured/unreachable, so we silently resolved to the legacy
   * writer WITHOUT a runtime error. This is distinct from `fellBack`
   * (a configured writer threw). Operators who intend a Linux-only,
   * legacy-only deployment should pin `PBIX_WRITER=legacy`, which takes
   * the explicit-legacy branch and leaves this `false` (no alert noise).
   * Task #253 surfaces this as `vizshift_pbix_writer_sidecar_absent_total`.
   */
  sidecarAbsent?: boolean;
}

/**
 * Build the PBIX from IR using the configured writer policy. Always
 * returns a buffer when *some* writer succeeds; throws only when every
 * applicable writer fails (in `auto` mode that's a legacy failure too,
 * which is a hard regression).
 */
export async function writePbix(ir: IrPbix): Promise<WritePbixResult> {
  const mode = resolveWriterMode();

  if (mode === "legacy") {
    const buffer = await legacyWriter.write(ir);
    return { buffer, writer: "legacy", fellBack: false };
  }

  if (mode === "pbi-tools") {
    const buffer = await pbiToolsWriter.write(ir);
    return { buffer, writer: "pbi-tools", fellBack: false };
  }

  // auto: prefer pbi-tools when the sidecar is configured. Task #131
  // closed the per-translator IR-emission migration so EVERY IR shape
  // (visual-bearing + visual-less) is now pbi-tools-eligible by
  // default. The previous `prebuiltLayout` carve-out is gone — the
  // visual translator output flows through `layoutJsonToIrPages()`
  // into `pages[]` before reaching the writer.
  const pbiToolsAvailable = await pbiToolsWriter.isAvailable();
  if (pbiToolsAvailable) {
    try {
      const buffer = await pbiToolsWriter.write(ir);
      return { buffer, writer: "pbi-tools", fellBack: false };
    } catch (err) {
      const reason =
        err instanceof PbixWriterError
          ? err.message
          : `pbi-tools writer threw: ${(err as Error).message}`;
      // Non-retriable (4xx IR-shape rejection) MUST surface — falling
      // back to legacy would let a bad IR ship a PBIX pbi-tools
      // refused, defeating the whole point of upstream validation.
      if (err instanceof PbixWriterError && !err.retriable) throw err;
      const buffer = await legacyWriter.write(ir);
      return { buffer, writer: "legacy", fellBack: true, fallbackReason: reason };
    }
  }

  // auto mode, pbi-tools sidecar not available: resolve to legacy WITHOUT
  // a runtime error. Flag `sidecarAbsent` so telemetry can surface a
  // Linux-only / mis-provisioned deployment that expected the sidecar.
  const buffer = await legacyWriter.write(ir);
  return {
    buffer,
    writer: "legacy",
    fellBack: false,
    sidecarAbsent: true,
  };
}

/** Test/diagnostic helper: which writer would `auto` pick right now? */
export async function previewSelection(): Promise<"legacy" | "pbi-tools"> {
  const mode = resolveWriterMode();
  if (mode === "legacy") return "legacy";
  if (mode === "pbi-tools") return "pbi-tools";
  return (await pbiToolsWriter.isAvailable()) ? "pbi-tools" : "legacy";
}

/**
 * Backwards-compat alias for {@link previewSelection}.
 *
 * Pre Task #131 this returned a different result than `previewSelection()`
 * for IRs carrying `report.prebuiltLayout` (forced legacy in `auto` mode
 * because the sidecar refused that shape). Post Task #131 the
 * `prebuiltLayout` carve-out is gone — every IR is pbi-tools-eligible
 * in `auto`, so the IR argument no longer affects the answer and this
 * function simply delegates. Kept as a stable symbol so existing worker
 * UI / health-page callers don't have to change, and so a future ADR
 * that re-introduces IR-aware gating has a place to land.
 */
export async function previewSelectionForIr(_ir: IrPbix): Promise<"legacy" | "pbi-tools"> {
  return previewSelection();
}

export const writers: Record<"legacy" | "pbi-tools", PbixWriter> = {
  legacy: legacyWriter,
  "pbi-tools": pbiToolsWriter,
};
