/**
 * Per-org admin opt-in for the QVD-to-Parquet emitter path — Task #135.
 *
 * Two pieces of state, both persisted via `app_settings` (encrypted):
 *
 *  1. `qvd.materializeAsParquet` — boolean opt-in. **Default true as of
 *     Task #143** ("as automated as possible" pre-go-live sweep). When
 *     true (default), the emitter consults the materialized-path map
 *     and, for any matching QVD, emits
 *     `Parquet.Document(File.Contents(<path>))` with `fidelity: "real"`
 *     and reason `qvd_materialized_parquet`. When explicitly set to
 *     false via the admin UI, unmapped QVDs continue to emit the
 *     placeholder. The default flip is safe because the emitter still
 *     no-ops when the materialized-path map is empty (i.e. the sidecar
 *     hasn't materialized anything yet) — flipping the default just
 *     stops a fresh install from silently ignoring already-materialized
 *     parquet files.
 *
 *  2. `qvd.materialized` — JSON map keyed by lowercase QVD basename of
 *     `{parquetPath, sha256, materializedAt, sourceJobId}` records. The
 *     sidecar route writes this; the emitter reads it.
 *
 * Both are read often per conversion. We cache for 30 seconds in-process
 * to avoid hammering `app_settings` on every QVD lookup. The cache is
 * invalidated explicitly by every write path and by every test that
 * exercises a write (via `clearMaterializedCache`).
 */

import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

const OPT_IN_KEY = "qvd.materializeAsParquet";
const PATH_MAP_KEY = "qvd.materialized";

const CACHE_TTL_MS = 30_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

let optInCache: CacheEntry<boolean> | null = null;
let pathMapCache: CacheEntry<Record<string, MaterializedQvd>> | null = null;

export interface MaterializedQvd {
  parquetPath: string;
  sha256: string;
  materializedAt: string; // ISO
  sourceJobId: string | null;
  rowCount?: number;
  sizeBytes?: number;
}

export type MaterializedQvdMap = Record<string, MaterializedQvd>;

/** Read the opt-in flag (cached). Default `true` per Task #143. */
export async function isMaterializeAsParquetEnabled(): Promise<boolean> {
  if (optInCache && optInCache.expiresAt > Date.now()) return optInCache.value;
  const stored = await storage.getAppSetting(OPT_IN_KEY);
  let v = true; // Task #143 — default ON for "as automated as possible".
  if (stored) {
    try {
      // Explicit admin opt-out wins over the new default.
      v = decryptSecret(stored.value) === "true";
    } catch {
      v = true;
    }
  }
  optInCache = { value: v, expiresAt: Date.now() + CACHE_TTL_MS };
  return v;
}

export async function setMaterializeAsParquetEnabled(
  enabled: boolean,
  updatedBy: string | null,
): Promise<void> {
  await storage.setAppSetting(OPT_IN_KEY, encryptSecret(enabled ? "true" : "false"), updatedBy);
  optInCache = { value: enabled, expiresAt: Date.now() + CACHE_TTL_MS };
}

/** Read the materialized-path map (cached). */
export async function loadMaterializedQvdMap(): Promise<MaterializedQvdMap> {
  if (pathMapCache && pathMapCache.expiresAt > Date.now()) return pathMapCache.value;
  const stored = await storage.getAppSetting(PATH_MAP_KEY);
  let parsed: MaterializedQvdMap = {};
  if (stored) {
    try {
      parsed = JSON.parse(decryptSecret(stored.value)) as MaterializedQvdMap;
      if (!parsed || typeof parsed !== "object") parsed = {};
    } catch {
      parsed = {};
    }
  }
  pathMapCache = { value: parsed, expiresAt: Date.now() + CACHE_TTL_MS };
  return parsed;
}

/**
 * Insert / update a single materialization record. Map is keyed by
 * lowercase QVD basename so the lookup is case-insensitive (Qlik file
 * paths frequently mix case across environments).
 */
export async function upsertMaterializedQvd(
  qvdBasename: string,
  record: MaterializedQvd,
  updatedBy: string | null,
): Promise<MaterializedQvdMap> {
  const map = await loadMaterializedQvdMap();
  const next = { ...map, [qvdBasename.toLowerCase()]: record };
  await storage.setAppSetting(PATH_MAP_KEY, encryptSecret(JSON.stringify(next)), updatedBy);
  pathMapCache = { value: next, expiresAt: Date.now() + CACHE_TTL_MS };
  return next;
}

export async function deleteMaterializedQvd(
  qvdBasename: string,
  updatedBy: string | null,
): Promise<MaterializedQvdMap> {
  const map = await loadMaterializedQvdMap();
  const key = qvdBasename.toLowerCase();
  if (!(key in map)) return map;
  const { [key]: _drop, ...rest } = map;
  await storage.setAppSetting(PATH_MAP_KEY, encryptSecret(JSON.stringify(rest)), updatedBy);
  pathMapCache = { value: rest, expiresAt: Date.now() + CACHE_TTL_MS };
  return rest;
}

/**
 * Build a synchronous lookup the Power Query emitter can call without
 * awaiting on every QVD. Resolves the opt-in + the path map ONCE per
 * conversion, then closes over both.
 */
export async function buildMaterializedQvdLookup(): Promise<
  ((qvdPath: string) => MaterializedQvd | null) | null
> {
  const enabled = await isMaterializeAsParquetEnabled();
  if (!enabled) return null;
  const map = await loadMaterializedQvdMap();
  if (Object.keys(map).length === 0) return null;
  return (qvdPath: string) => {
    const base = (qvdPath.split(/[\\/]/).pop() ?? qvdPath).toLowerCase();
    return map[base] ?? null;
  };
}

/** Test-only — flush both caches. */
export function clearMaterializedCache(): void {
  optInCache = null;
  pathMapCache = null;
}
