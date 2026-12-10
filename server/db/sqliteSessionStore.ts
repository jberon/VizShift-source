/**
 * SQLite-backed express-session store for local (single-node) installs —
 * the provider-matched counterpart of connect-mssql-v2 on enterprise
 * SQL Server. Persists to the same `sessions` table the baseline schema
 * ships (sid TEXT PK, session TEXT JSON, expires TEXT ISO-8601 UTC), so
 * sessions survive restarts exactly like they do on MSSQL.
 *
 * better-sqlite3 is synchronous; callbacks fire on the same tick. That is
 * fine for express-session (it treats the store API as async-shaped, not
 * async-required) and keeps this store free of connection-pool failure
 * modes — the embedded file is either usable or the whole app is down.
 */
import session from "express-session";
import { rawSqliteHandle } from "../db.sqlite";

const FALLBACK_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PRUNE_INTERVAL_MS = 10 * 60 * 1000;

type Callback = (err?: unknown) => void;
type GetCallback = (err: unknown, sess?: session.SessionData | null) => void;

function computeExpiresIso(sess: session.SessionData): string {
  const exp = sess.cookie?.expires;
  if (exp) {
    const d = exp instanceof Date ? exp : new Date(exp);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date(Date.now() + FALLBACK_TTL_MS).toISOString();
}

export class SqliteSessionStore extends session.Store {
  private pruneTimer: NodeJS.Timeout | undefined;

  constructor(opts: { pruneIntervalMs?: number } = {}) {
    super();
    const interval = opts.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS;
    if (interval > 0) {
      this.pruneTimer = setInterval(() => {
        try {
          this.prune();
        } catch {
          // Prune is best-effort housekeeping; a failed sweep must never
          // take the app down. Expired rows also die lazily in get().
        }
      }, interval);
      this.pruneTimer.unref?.();
    }
  }

  /** Lazy on purpose — first use happens after boot migrations have
   *  guaranteed the sessions table exists. */
  private db() {
    return rawSqliteHandle();
  }

  get(sid: string, cb: GetCallback): void {
    try {
      const row = this.db()
        .prepare("SELECT session, expires FROM sessions WHERE sid = ?")
        .get(sid) as { session: string; expires: string } | undefined;
      if (!row) return cb(null, null);
      if (new Date(row.expires).getTime() <= Date.now()) {
        this.destroy(sid, () => cb(null, null));
        return;
      }
      cb(null, JSON.parse(row.session) as session.SessionData);
    } catch (err) {
      cb(err);
    }
  }

  set(sid: string, sess: session.SessionData, cb?: Callback): void {
    try {
      this.db()
        .prepare(
          `INSERT INTO sessions (sid, session, expires) VALUES (?, ?, ?)
           ON CONFLICT (sid) DO UPDATE SET
             session = excluded.session,
             expires = excluded.expires`,
        )
        .run(sid, JSON.stringify(sess), computeExpiresIso(sess));
      cb?.(null);
    } catch (err) {
      cb?.(err);
    }
  }

  destroy(sid: string, cb?: Callback): void {
    try {
      this.db().prepare("DELETE FROM sessions WHERE sid = ?").run(sid);
      cb?.(null);
    } catch (err) {
      cb?.(err);
    }
  }

  touch(sid: string, sess: session.SessionData, cb?: Callback): void {
    try {
      this.db()
        .prepare("UPDATE sessions SET expires = ? WHERE sid = ?")
        .run(computeExpiresIso(sess), sid);
      cb?.(null);
    } catch (err) {
      cb?.(err);
    }
  }

  length(cb: (err: unknown, length?: number) => void): void {
    try {
      const row = this.db()
        .prepare("SELECT COUNT(*) AS n FROM sessions")
        .get() as { n: number };
      cb(null, Number(row.n));
    } catch (err) {
      cb(err);
    }
  }

  clear(cb?: Callback): void {
    try {
      this.db().prepare("DELETE FROM sessions").run();
      cb?.(null);
    } catch (err) {
      cb?.(err);
    }
  }

  all(
    cb: (err: unknown, obj?: session.SessionData[] | null) => void,
  ): void {
    try {
      const rows = this.db()
        .prepare("SELECT session FROM sessions WHERE expires > ?")
        .all(new Date().toISOString()) as Array<{ session: string }>;
      cb(null, rows.map((r) => JSON.parse(r.session) as session.SessionData));
    } catch (err) {
      cb(err);
    }
  }

  /** Delete expired rows. Public for tests. */
  prune(): number {
    const res = this.db()
      .prepare("DELETE FROM sessions WHERE expires <= ?")
      .run(new Date().toISOString());
    return Number(res.changes ?? 0);
  }

  /** Stop the background prune timer (tests / graceful shutdown). */
  stopPruneTimer(): void {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.pruneTimer = undefined;
  }
}
