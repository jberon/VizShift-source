import type { IrPbix } from "../ir";
import { type PbixWriter, PbixWriterError } from "./types";

/**
 * pbi-tools writer (Task #81). Posts the IR to the postprocess Windows
 * sidecar (Task #61/#79), which drives `pbi-tools core compile` (MIT,
 * open-source) for the report layer + Tabular Editor 2 (free, MIT) for
 * the model layer, and returns a fully-built PBIX byte stream.
 *
 * The sidecar runs on Windows because both pbi-tools and Tabular Editor
 * 2 are .NET-Framework-on-Windows binaries — there is no Linux build
 * path. Linux-side VizShift therefore can never invoke pbi-tools
 * directly; the sidecar is the only contractual surface.
 *
 * Configuration:
 *   PBI_TOOLS_SIDECAR_URL   — e.g. https://sidecar.internal:8443
 *   PBI_TOOLS_SERVICE_TOKEN — bearer token (the same secret pattern the
 *                             postprocess + visual-fidelity sidecars use,
 *                             stored in Windows Credential Manager and
 *                             rotated via tools/postprocess-sidecar/
 *                             rotate-token.ps1).
 *   PBI_TOOLS_TIMEOUT_MS    — request timeout (default 120000).
 *
 * Until the sidecar implementation lands (Task #82 candidate — the
 * sidecar's pbi-tools driver loop), `isAvailable()` returns false on
 * any deployment that doesn't have both env vars set, and
 * `selectWriter()` transparently falls back to `legacy`. This preserves
 * the IR pipeline as the writer contract while the Windows-side work is
 * scheduled.
 */

const DEFAULT_TIMEOUT_MS = 120_000;

function envSidecarUrl(): string | null {
  const raw = process.env.PBI_TOOLS_SIDECAR_URL;
  if (!raw || !raw.trim()) return null;
  return raw.replace(/\/+$/, "");
}

function envServiceToken(): string | null {
  const raw = process.env.PBI_TOOLS_SERVICE_TOKEN;
  if (!raw || !raw.trim()) return null;
  return raw;
}

export const pbiToolsWriter: PbixWriter = {
  name: "pbi-tools",

  async isAvailable() {
    return envSidecarUrl() !== null && envServiceToken() !== null;
  },

  async write(ir: IrPbix): Promise<Buffer> {
    const url = envSidecarUrl();
    const token = envServiceToken();
    if (!url || !token) {
      throw new PbixWriterError(
        "pbi-tools sidecar not configured (PBI_TOOLS_SIDECAR_URL + PBI_TOOLS_SERVICE_TOKEN)",
        "pbi-tools",
        true,
      );
    }

    // Task #131 — the `prebuiltLayout` escape hatch is retired on the
    // production hot path. The field is still tolerated for backwards
    // compat (stored fixtures, legacy unit tests); the sidecar's
    // pbi-tools driver knows to fall through `prebuiltLayout` verbatim
    // when it can't decompose to `pages[]`. New translators MUST emit
    // `pages[]` per ADR-002 §"Translator migration policy".
    const timeoutMs = Number(process.env.PBI_TOOLS_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);

    try {
      const resp = await fetch(`${url}/api/pbi-tools/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          Accept: "application/octet-stream",
        },
        body: JSON.stringify({ ir }),
        signal: ac.signal,
      });

      if (!resp.ok) {
        // 4xx (except 408/425/429) is a deterministic IR-shape problem
        // pbi-tools refused — surface, do not retry/fall back. 5xx +
        // network timeouts are sidecar-side and retriable: selector
        // will fall back to legacy with an audit row.
        const retriable =
          resp.status >= 500 || resp.status === 408 || resp.status === 425 || resp.status === 429;
        const body = await resp.text().catch(() => "");
        throw new PbixWriterError(
          `pbi-tools sidecar HTTP ${resp.status}: ${body.slice(0, 500)}`,
          "pbi-tools",
          retriable,
        );
      }

      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length === 0) {
        throw new PbixWriterError("pbi-tools sidecar returned an empty body", "pbi-tools", true);
      }
      return buf;
    } catch (err) {
      if (err instanceof PbixWriterError) throw err;
      const isAbort =
        err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message));
      throw new PbixWriterError(
        isAbort
          ? `pbi-tools sidecar request timed out after ${timeoutMs}ms`
          : `pbi-tools sidecar request failed: ${(err as Error).message}`,
        "pbi-tools",
        true,
        err,
      );
    } finally {
      clearTimeout(timer);
    }
  },
};
