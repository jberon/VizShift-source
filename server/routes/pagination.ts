/**
 * Task #251 — one canonical offset-pagination parser for every list route.
 *
 * Before this, each list route re-implemented its own clamp with a different
 * ceiling (500 / 1000 / 200 / 50 / and one route with NO upper bound at all),
 * so a caller could ask for an unbounded page on the QVD probe-history route
 * and force the server to materialize an arbitrarily large result set. This
 * centralizes the hard ceiling (`MAX_PAGE_SIZE`) and the parse/clamp so a new
 * list route can't silently drift back out of bounds.
 *
 * The parse semantics intentionally mirror the pre-existing inline clamps
 * (`parseInt(...) || defaultLimit`, then clamp to [1, ceiling]; offset floored
 * at 0) so wiring existing routes through this helper is behavior-preserving —
 * the only functional change is that every route now shares the same ceiling.
 */

/** Hard upper bound on any single page across the whole API. */
export const MAX_PAGE_SIZE = 500;

export interface PageParams {
  limit: number;
  offset: number;
}

/**
 * Parse `limit` / `offset` from an Express `req.query`-shaped object and clamp
 * them into safe ranges.
 *
 * - `limit` clamps to `[1, min(maxLimit, MAX_PAGE_SIZE)]`, defaulting to
 *   `defaultLimit` when absent, non-numeric, or zero.
 * - `offset` is floored at 0 (non-numeric / negative → 0).
 *
 * Never throws — garbage input falls back to the safe default so a list route
 * can call it unconditionally.
 */
export function parsePageParams(
  query: Record<string, unknown>,
  opts: { defaultLimit: number; maxLimit?: number },
): PageParams {
  const ceiling = Math.min(opts.maxLimit ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE);
  const limit = Math.min(
    Math.max((parseInt(String(query.limit ?? ""), 10) || opts.defaultLimit), 1),
    ceiling,
  );
  const offset = Math.max(parseInt(String(query.offset ?? ""), 10) || 0, 0);
  return { limit, offset };
}

/**
 * Task #251 — keyset (seek) cursor for the append-only audit log.
 *
 * Offset pagination degrades on an ever-growing table (deep `OFFSET` still
 * scans + discards every skipped row). Keyset mode seeks directly to the page
 * boundary via the `(created_at, id)` total order. This parser is strictly
 * opt-in: keyset is only active when `?keyset=1` (or `true`) is present, so
 * existing offset callers are unaffected.
 *
 * The first keyset page has no cursor (returns `{ active: true }` with no
 * `cursor`); subsequent pages echo back the `cursorCreatedAt` (ISO) +
 * `cursorId` returned as `nextCursor`. Malformed cursors are ignored (treated
 * as a first page) rather than throwing.
 */
export interface AuditKeyset {
  active: boolean;
  cursor?: { beforeCreatedAt: Date; beforeId: string };
}

export function parseAuditKeyset(query: Record<string, unknown>): AuditKeyset {
  const active = query.keyset === "1" || query.keyset === "true";
  if (!active) return { active: false };
  const rawTs = query.cursorCreatedAt;
  const rawId = query.cursorId;
  if (typeof rawTs === "string" && rawTs && typeof rawId === "string" && rawId) {
    const d = new Date(rawTs);
    if (!Number.isNaN(d.getTime())) {
      return { active: true, cursor: { beforeCreatedAt: d, beforeId: rawId } };
    }
  }
  return { active: true };
}
