/**
 * SQL Server-backed CacheProvider for passport-saml.
 *
 * `passport-saml` keeps `InResponseTo` request IDs in process memory by
 * default. In a multi-instance deployment behind a load balancer, an
 * AuthnRequest issued by instance A can be answered to instance B; the
 * in-memory cache on B does not know the ID and rejects the response as
 * a replay. This module is the shared-cache fix: a small table backed by
 * SQL Server so any instance can validate an InResponseTo regardless of
 * which one issued the AuthnRequest.
 *
 * NOTE: The class name `PostgresSamlCacheProvider` is preserved for
 * backward compatibility with existing call sites; the storage backend
 * is now SQL Server (Kysely + tedious) — see .local/tasks/sqlserver-port.md.
 *
 * Contract — must match `passport-saml`'s `CacheProvider` shape:
 *   saveAsync(key, value)  → { value, createdAt } | null  (null if dup)
 *   getAsync(key)          → string | null
 *   removeAsync(key)       → key | null
 *
 * Expiry is enforced TWO ways for belt-and-braces:
 *   1. `getAsync` filters out rows older than `keyExpirationPeriodMs`
 *      so a stale row can never be honored even between sweeps.
 *   2. A periodic sweep deletes expired rows so the table stays bounded.
 *      The sweep is `unref()`-ed so it doesn't keep the process alive.
 *
 * Uses MERGE WITH (HOLDLOCK) + OUTPUT so duplicate-key writes match the
 * in-memory provider's "first wins, return null on collision" semantics
 * rather than throwing.
 */
import { sql } from "kysely";
import { db } from "../db";

export interface CacheItem {
  value: string;
  createdAt: number;
}

export interface PostgresCacheProviderOptions {
  /** Match passport-saml default: 8 hours. */
  keyExpirationPeriodMs?: number;
  /** How often to sweep expired rows. Defaults to expiration period. */
  sweepIntervalMs?: number;
  /** When false, the periodic sweep is not registered (used in tests). */
  enableSweep?: boolean;
}

interface SaveRow {
  key: string;
  value: string;
  created_at: Date;
}

interface GetRow {
  value: string;
  created_at: Date;
}

interface KeyRow {
  key: string;
}

export class PostgresSamlCacheProvider {
  private readonly keyExpirationPeriodMs: number;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(opts: PostgresCacheProviderOptions = {}) {
    this.keyExpirationPeriodMs = opts.keyExpirationPeriodMs ?? 8 * 60 * 60 * 1000;
    if (opts.enableSweep !== false) {
      const interval = opts.sweepIntervalMs ?? this.keyExpirationPeriodMs;
      this.sweepTimer = setInterval(() => {
        this.sweep().catch(() => { /* swept on next tick */ });
      }, interval);
      // Don't keep the event loop alive just for the sweeper.
      this.sweepTimer.unref?.();
    }
  }

  /** For tests / graceful shutdown. */
  stop(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  async saveAsync(key: string, value: string): Promise<CacheItem | null> {
    // MERGE WITH (HOLDLOCK) + OUTPUT gives us "first writer wins" semantics
    // (returns null on duplicate key) atomically. The OUTPUT clause emits
    // rows only on the WHEN NOT MATCHED branch, so a duplicate yields zero
    // rows.
    const result = await sql<SaveRow>`
      MERGE INTO saml_request_cache WITH (HOLDLOCK) AS target
      USING (SELECT ${key} AS [key], ${value} AS [value]) AS src
      ON target.[key] = src.[key]
      WHEN NOT MATCHED THEN INSERT ([key], [value]) VALUES (src.[key], src.[value])
      OUTPUT inserted.[key], inserted.[value], inserted.[created_at];
    `.execute(db);
    const rows = result.rows;
    if (rows.length === 0) return null;
    const row = rows[0];
    return { value: row.value, createdAt: new Date(row.created_at).getTime() };
  }

  async getAsync(key: string): Promise<string | null> {
    const result = await sql<GetRow>`
      SELECT TOP 1 [value], [created_at] FROM saml_request_cache WHERE [key] = ${key}
    `.execute(db);
    const rows = result.rows;
    if (rows.length === 0) return null;
    const row = rows[0];
    const ageMs = Date.now() - new Date(row.created_at).getTime();
    if (ageMs > this.keyExpirationPeriodMs) {
      // Lazy expiry — sweep would catch it eventually but never honor a
      // stale row in the interim. Best-effort delete; ignore failure.
      this.removeAsync(key).catch(() => {});
      return null;
    }
    return row.value;
  }

  async removeAsync(key: string): Promise<string | null> {
    const result = await sql<KeyRow>`
      DELETE FROM saml_request_cache OUTPUT deleted.[key] WHERE [key] = ${key}
    `.execute(db);
    const rows = result.rows;
    return rows.length > 0 ? rows[0].key : null;
  }

  /** Delete every row older than the expiration window. */
  async sweep(): Promise<number> {
    const cutoff = new Date(Date.now() - this.keyExpirationPeriodMs);
    const result = await sql<KeyRow>`
      DELETE FROM saml_request_cache OUTPUT deleted.[key] WHERE [created_at] < ${cutoff}
    `.execute(db);
    return result.rows.length;
  }

  /** Test-only: nuke everything. Not exposed to the SAML strategy. */
  async _truncateForTests(): Promise<void> {
    await sql.raw("TRUNCATE TABLE saml_request_cache").execute(db);
  }
}
