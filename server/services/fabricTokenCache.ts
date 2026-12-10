/**
 * Task #492 — in-process Fabric API token reuse for the polling paths.
 *
 * Every run-status poll used to mint a fresh Entra token. One followed
 * run polled every 20-30s is fine; a whole estate of runs is not — the
 * token round-trip becomes the dominant per-poll cost and an avoidable
 * load on Entra. This cache keys tokens by the credential MATERIAL (so a
 * re-saved credential can never be served a stale token) and refuses to
 * serve anything within a safety window of its expiry.
 *
 * Scope & honesty:
 *  - In-process only. Replicas each hold their own cache — that is the
 *    point (fewer token mints per replica), not a consistency mechanism.
 *  - Success-only: token FAILURES are never cached, so a broken
 *    credential keeps failing loudly instead of being masked.
 *  - Used by the AUTOMATIC polling paths (run-status route, server-side
 *    run follower). Explicit one-shot admin actions (create, run,
 *    check-access, verify) keep minting fresh tokens — freshness beats
 *    savings when a human is watching a single action.
 */

import { createHash } from "node:crypto";
import {
  acquireFabricApiToken,
  type FabricApiDeps,
  type FabricMovementCredential,
  type FabricTokenResult,
} from "./fabricApi";

/** Don't serve a cached token within this window of its reported expiry. */
export const TOKEN_EXPIRY_SAFETY_MS = 5 * 60_000;

/**
 * TTL when the provider reported no expiry (test fakes, stub mode).
 * Deliberately far below the ~60-90min Entra service-principal token
 * lifetime, so a conservative guess can never outlive a real token.
 */
export const TOKEN_FALLBACK_TTL_MS = 10 * 60_000;

interface CacheEntry {
  token: string;
  /** Epoch ms after which this entry must not be served. */
  expiresAtMs: number;
}

const cache = new Map<string, CacheEntry>();

/**
 * In-flight mints keyed like the cache — concurrent cold-key callers
 * share ONE Entra round-trip (and share its failure) instead of
 * stampeding the token endpoint when a whole estate polls at once.
 */
const pending = new Map<string, Promise<FabricTokenResult>>();

/**
 * Cache key = hash of the credential material + implicit API scope. The
 * material itself (secret/PEM) goes INTO the hash and nowhere else — the
 * key cannot leak it, and any change to the stored credential naturally
 * misses the cache.
 */
function cacheKey(cred: FabricMovementCredential): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        m: cred.authMode ?? "",
        t: cred.tenantId ?? "",
        c: cred.clientId ?? "",
        s: cred.clientSecret ?? "",
        p: cred.certificatePem ?? "",
        scope: "fabric-api",
      }),
    )
    .digest("hex");
}

/**
 * Fabric-API-scope token with in-process reuse. Same result contract as
 * `acquireFabricApiToken` — callers cannot tell (and must not care)
 * whether the token was minted or reused.
 */
export async function getCachedFabricApiToken(
  cred: FabricMovementCredential,
  timeoutMs: number,
  deps: FabricApiDeps = {},
): Promise<FabricTokenResult> {
  const key = cacheKey(cred);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAtMs - TOKEN_EXPIRY_SAFETY_MS > now) {
    return { token: hit.token };
  }
  if (hit) cache.delete(key);
  // Singleflight: whoever gets here first mints; everyone else awaits the
  // same promise. A shared FAILURE is still never cached — the pending
  // entry is removed on settle, so the next call retries fresh.
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const mint = (async (): Promise<FabricTokenResult> => {
    const fresh = await acquireFabricApiToken(cred, timeoutMs, deps);
    if ("error" in fresh) return fresh; // failures are never cached
    cache.set(key, {
      token: fresh.token,
      expiresAtMs:
        typeof fresh.expiresOnTimestamp === "number"
          ? fresh.expiresOnTimestamp
          : now + TOKEN_FALLBACK_TTL_MS,
    });
    // The credential store holds ONE movement credential, so the cache
    // should never grow past a handful of entries — bound it anyway.
    // (No Map for...of — this repo's tsc target predates ES2015 iteration.)
    if (cache.size > 16) {
      const staleKeys: string[] = [];
      cache.forEach((v, k) => {
        if (v.expiresAtMs - TOKEN_EXPIRY_SAFETY_MS <= now) staleKeys.push(k);
      });
      staleKeys.forEach((k) => cache.delete(k));
    }
    // Uniform result on mint AND hit (token only) — callers genuinely
    // cannot tell which path served them, as documented.
    return { token: fresh.token };
  })();
  pending.set(key, mint);
  // Cleanup on settle lives OUTSIDE the mint body (tsc flags a closure
  // reading the const it initializes): drop the pending entry once the
  // mint settles — unless clearFabricTokenCache already removed it.
  const settle = () => {
    if (pending.get(key) === mint) pending.delete(key);
  };
  mint.then(settle, settle);
  return mint;
}

/** Test/reset hook — also correct to call after a credential delete. */
export function clearFabricTokenCache(): void {
  cache.clear();
  // In-flight mints keep their promise (awaiters are already attached);
  // dropping the pending entry just means the next caller mints fresh.
  pending.clear();
}
