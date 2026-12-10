/**
 * Build a synchronous QVD-registry lookup closure from the database.
 * The conversion pipeline calls this once before generating a PBIX so
 * `emitPowerQueryM` can stay synchronous and pure.
 *
 * Task #417 — composite identity. The closure no longer picks the first
 * basename match: it feeds the evidence at hand (the script path's own
 * directory, plus the upload's content hash when the caller has one) into
 * the shared composite matcher, which resolves with precedence
 * path+fingerprint → path → basename and returns zero / one / MANY.
 * "Many" surfaces as a `QvdRegistryAmbiguity` — the emitter falls back to
 * an honest placeholder naming the contenders instead of silently binding
 * to whichever row sorted first.
 */
import { storage } from "../storage";
import { basenameOf } from "./qvdRegistry";
import { matchQvdComposite } from "@shared/qvdPatternMatch";
import type { QvdRegistryLookup } from "./powerQueryEmitter";

/**
 * Directory part of the QVD path as written in the load script, or null
 * when the reference is bare. Same rule as the job_qvd_index extractor's
 * `dirOf` (kept separate on purpose: this one shapes LOOKUP evidence at
 * conversion time; the extractor shapes PERSISTED index rows and sits
 * under the parser-lockstep hash).
 */
function dirOfQvdPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (idx <= 0) return null;
  const dir = trimmed.slice(0, idx).replace(/[\\/]+$/, "");
  return dir || null;
}

export interface QvdLookupContext {
  /**
   * sha256 of the uploaded file's bytes — supplied ONLY on the standalone
   * bare-.qvd path, where the uploaded file IS the QVD (a QVW/QVF job's
   * hash is the app container, so script paths never pass one).
   */
  contentSha256?: string | null;
}

/**
 * Lookup context for a PERSISTED job — the regeneration paths (validation
 * build, download, bulk download, postprocess, visual fidelity, guidance
 * backfill) must feed the same fingerprint evidence the original
 * conversion used, or a hash-pinned mapping that bound at conversion time
 * would silently degrade to basename tier (different M, or a different
 * ambiguity verdict, than the stored fidelity report).
 *
 * Evidence rule: the persisted `qvdMetadata.sourceSha256` fingerprints the
 * UPLOADED FILE — for a bare `.qvd` upload that IS the QVD's content hash;
 * for QVW/QVF it hashes the app container, which is NOT QVD identity.
 * Gate on the filename, same as the worker's probe path.
 */
export function qvdLookupCtxForJob(
  job:
    | {
        sourceFileName?: string | null;
        conversionReport?: unknown;
      }
    | null
    | undefined,
): QvdLookupContext | undefined {
  if (!job || !/\.qvd$/i.test(job.sourceFileName ?? "")) return undefined;
  const sha = (
    job.conversionReport as
      | { qvdMetadata?: { sourceSha256?: unknown } }
      | null
      | undefined
  )?.qvdMetadata?.sourceSha256;
  return typeof sha === "string" && /^[0-9a-f]{64}$/i.test(sha.trim())
    ? { contentSha256: sha.trim().toLowerCase() }
    : undefined;
}

export async function buildQvdLookup(
  ctx?: QvdLookupContext,
): Promise<QvdRegistryLookup> {
  return buildQvdLookupFromEntries(await storage.listQvdRegistry(), ctx);
}

/**
 * Same closure, but over a caller-supplied registry snapshot — for callers
 * that resolve MANY jobs against one consistent snapshot (e.g. the estate
 * data-location roll-up) instead of re-querying per job. Behavior is
 * identical to `buildQvdLookup` by construction (it delegates here).
 */
export function buildQvdLookupFromEntries(
  entries: Awaited<ReturnType<typeof storage.listQvdRegistry>>,
  ctx?: QvdLookupContext,
): QvdRegistryLookup {
  const hash = ctx?.contentSha256?.trim().toLowerCase() || null;
  return (qvdPath: string) => {
    const dir = dirOfQvdPath(qvdPath);
    const result = matchQvdComposite(entries, {
      basename: basenameOf(qvdPath),
      ...(dir ? { dirPaths: [dir] } : {}),
      ...(hash ? { contentSha256s: [hash] } : {}),
    });
    if (result.status === "none") return null;
    if (result.status === "ambiguous") {
      return {
        ambiguous: true as const,
        candidates: result.candidates.map((e) => ({
          entryId: e.id,
          filenamePattern: e.filenamePattern,
          sourceDirPath: e.sourceDirPath ?? null,
        })),
      };
    }
    const hit = result.entry!;
    return {
      upstreamKind: hit.upstreamKind,
      upstreamConfig: hit.upstreamConfig,
      entryId: hit.id,
      filenamePattern: hit.filenamePattern,
      sourceDirPath: hit.sourceDirPath ?? null,
      matchedBy: result.matchedBy,
    };
  };
}
