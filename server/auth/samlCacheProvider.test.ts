/**
 * SAML CacheProvider integration tests.
 *
 * These tests exercise the real `PostgresSamlCacheProvider` (now
 * MSSQL-backed — see module header) against a live SQL Server. They are
 * GATED by `RUN_MSSQL_INTEGRATION=1` so the dev sandbox (which has no
 * MSSQL container) auto-skips. CI brings up the service container in
 * `.github/workflows/ci.yml` and sets the gate.
 *
 * Contract under test (from `passport-saml`'s CacheProvider shape):
 *   saveAsync(key, value)  → { value, createdAt } | null  (null on dup)
 *   getAsync(key)          → string | null  (null when expired or absent)
 *   removeAsync(key)       → key | null
 *   sweep()                → count of rows deleted
 *
 * The provider is also exercised end-to-end by `server/auth/saml.test.ts`
 * (98.36% coverage); these isolated unit-style tests pin the contract
 * directly so a regression in the SQL surface is caught even if the
 * SAML strategy stops calling a particular method.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { PostgresSamlCacheProvider } from "./samlCacheProvider";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const KEY_PREFIX = `samlcache_test_${process.pid}_`;

describe.skipIf(!GATED)("MssqlSamlCacheProvider (integration)", () => {
  let provider: PostgresSamlCacheProvider;

  beforeAll(() => {
    // enableSweep:false so the timer never fires during the test run —
    // sweeps are exercised explicitly via provider.sweep().
    provider = new PostgresSamlCacheProvider({
      keyExpirationPeriodMs: 5_000,
      enableSweep: false,
    });
  });

  afterEach(async () => {
    await sql.raw(`DELETE FROM saml_request_cache WHERE [key] LIKE '${KEY_PREFIX}%'`).execute(db);
  });

  afterAll(() => {
    provider.stop();
  });

  it("saveAsync inserts and returns the row", async () => {
    const key = `${KEY_PREFIX}save`;
    const result = await provider.saveAsync(key, "v1");
    expect(result).not.toBeNull();
    expect(result!.value).toBe("v1");
    expect(typeof result!.createdAt).toBe("number");
  });

  it("saveAsync returns null on duplicate key (first-writer-wins)", async () => {
    const key = `${KEY_PREFIX}dup`;
    const first = await provider.saveAsync(key, "v1");
    const second = await provider.saveAsync(key, "v2");
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    // First write must still be readable — second was a no-op.
    expect(await provider.getAsync(key)).toBe("v1");
  });

  it("getAsync returns the stored value within the expiration window", async () => {
    const key = `${KEY_PREFIX}get`;
    await provider.saveAsync(key, "v1");
    expect(await provider.getAsync(key)).toBe("v1");
  });

  it("getAsync returns null for an absent key", async () => {
    expect(await provider.getAsync(`${KEY_PREFIX}missing`)).toBeNull();
  });

  it("getAsync filters out expired rows (lazy expiry)", async () => {
    const shortLived = new PostgresSamlCacheProvider({
      keyExpirationPeriodMs: 50,
      enableSweep: false,
    });
    try {
      const key = `${KEY_PREFIX}expired`;
      await shortLived.saveAsync(key, "v1");
      await new Promise((r) => setTimeout(r, 100));
      expect(await shortLived.getAsync(key)).toBeNull();
    } finally {
      shortLived.stop();
    }
  });

  it("removeAsync deletes a present row and returns its key", async () => {
    const key = `${KEY_PREFIX}rm`;
    await provider.saveAsync(key, "v1");
    expect(await provider.removeAsync(key)).toBe(key);
    expect(await provider.getAsync(key)).toBeNull();
  });

  it("removeAsync returns null when nothing to delete", async () => {
    expect(await provider.removeAsync(`${KEY_PREFIX}notthere`)).toBeNull();
  });

  it("sweep deletes only expired rows", async () => {
    const shortLived = new PostgresSamlCacheProvider({
      keyExpirationPeriodMs: 50,
      enableSweep: false,
    });
    try {
      await shortLived.saveAsync(`${KEY_PREFIX}stale`, "old");
      await new Promise((r) => setTimeout(r, 100));
      await shortLived.saveAsync(`${KEY_PREFIX}fresh`, "new");
      const swept = await shortLived.sweep();
      expect(swept).toBeGreaterThanOrEqual(1);
      expect(await shortLived.getAsync(`${KEY_PREFIX}fresh`)).toBe("new");
    } finally {
      shortLived.stop();
    }
  });
});
