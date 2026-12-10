/**
 * Task #298 — cross-tab coordination for the idle-logout timer.
 *
 * Problem this solves: SessionTimeoutWarning's activity tracking was per-tab
 * and in-memory only. All tabs of one browser share ONE server session, so an
 * idle tab's local timer could reach its deadline, pass its pre-logout server
 * resync inside the heartbeat gap (GETs deliberately never refresh the
 * server's idle clock), and destroy the session while the user was actively
 * typing in a sibling tab.
 *
 * Mechanism: every sampled user-activity event is published as a millisecond
 * stamp under ONE localStorage key. localStorage is shared across all tabs of
 * the origin, and `storage` events fire in every OTHER tab on each write, so
 *   - live tabs learn about foreign activity within a timer tick, and
 *   - a direct read covers tabs that just opened or missed an event (the
 *     pre-logout final check re-reads instead of trusting a cached value).
 *
 * Chosen over BroadcastChannel because the persisted value doubles as the
 * mount-time seed for newly opened tabs and survives listener gaps — a
 * BroadcastChannel message is simply gone if nobody was listening when it
 * fired, and it would still need a storage fallback for older engines.
 *
 * Trust model: the stamp is same-origin browser state — advisory and client-
 * side only. The server's own idle/absolute enforcement
 * (server/middleware/sessionPolicy.ts, driven by heartbeats and mutating
 * requests) stays fully authoritative. A corrupted or hostile stamp can at
 * most keep the CLIENT timer quiet, which is no more than any same-origin
 * script could already do by suppressing the timer itself; it cannot keep the
 * server-side session alive.
 *
 * All storage access is best-effort: quota errors or disabled storage (some
 * private-browsing modes) degrade to the old per-tab behavior, never throw.
 */

export const SESSION_ACTIVITY_STORAGE_KEY = "vizshift-session-activity";

/**
 * Tabs of one browser share one clock, so a stamp meaningfully in the future
 * is corruption, not skew. Values within this tolerance are clamped to `now`;
 * beyond it they are rejected outright — clamping a far-future value would
 * turn garbage into a maximally session-extending stamp on every re-read.
 * Rejection fails toward signing out, which is the safe direction.
 */
export const MAX_FUTURE_SKEW_MS = 30_000;

/** Publish a user-activity stamp for every other tab of this session. */
export function publishSessionActivity(atMs: number): void {
  try {
    window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, String(atMs));
  } catch {
    // Storage unavailable — other tabs just won't see this tab's activity
    // (pre-#298 behavior; the server-side policy is unaffected).
  }
}

function parseStamp(raw: string | null, nowMs: number): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n > nowMs + MAX_FUTURE_SKEW_MS) return null;
  return Math.min(n, nowMs);
}

/**
 * Read the freshest cross-tab activity stamp, or null when absent, invalid,
 * or unreadable. This is a direct read — use it for mount seeding and for
 * the pre-logout final check, where a cached value from a possibly-missed
 * `storage` event is not good enough evidence to destroy a shared session.
 */
export function readSessionActivity(nowMs: number): number | null {
  try {
    return parseStamp(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY), nowMs);
  } catch {
    return null;
  }
}

/**
 * Subscribe to activity stamps published by OTHER tabs (per the HTML spec,
 * `storage` events never fire in the tab that performed the write, so every
 * delivery means "some other tab saw user activity"). Returns unsubscribe.
 */
export function onCrossTabSessionActivity(
  onStamp: (stampMs: number) => void,
): () => void {
  const listener = (ev: StorageEvent) => {
    if (ev.key !== SESSION_ACTIVITY_STORAGE_KEY) return;
    const stamp = parseStamp(ev.newValue, Date.now());
    if (stamp !== null) onStamp(stamp);
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/**
 * Task #531 — the mirror image of the activity broadcast: when the ONE shared
 * server session ends (manual sign-out, or one tab's idle expiry), sibling
 * tabs must leave their possibly-PHI-bearing screens now, not whenever their
 * next API call happens to 401.
 *
 * DISTINCT key from the activity stamp on purpose: the activity key means
 * "the session is alive and in use", this one means "the session is gone".
 * Overloading one key would force every consumer to disambiguate.
 */
export const SESSION_ENDED_STORAGE_KEY = "vizshift-session-ended";

/**
 * Broadcast "the shared server session no longer exists" to sibling tabs.
 *
 * Contract for callers: publish ONLY after the server confirmed the session
 * is destroyed — the logout POST succeeded, or a 401 proved it was already
 * gone. An unconfirmed broadcast could sign out tabs whose session is still
 * alive (the false-positive Task #298 exists to prevent).
 */
export function publishSessionEnded(atMs: number): void {
  try {
    window.localStorage.setItem(SESSION_ENDED_STORAGE_KEY, String(atMs));
  } catch {
    // Storage unavailable — sibling tabs fall back to pre-#531 behavior
    // (they discover the dead session on their next 401).
  }
}

/**
 * Subscribe to session-ended broadcasts from OTHER tabs. Returns unsubscribe.
 *
 * Deliberately event-only — there is NO mount-time read of the persisted
 * value (unlike the activity stamp): a stale "ended" stamp from a previous
 * sign-out must never end a fresh session. A tab that opens after a sign-out
 * has no session anyway and is handled by the normal 401 redirect. The value
 * is validated like an activity stamp so key removal, `localStorage.clear()`
 * from another tab, and garbage writes are all ignored — only a well-formed
 * stamp our own publishers would write triggers the callback.
 */
export function onCrossTabSessionEnded(onEnded: () => void): () => void {
  const listener = (ev: StorageEvent) => {
    if (ev.key !== SESSION_ENDED_STORAGE_KEY) return;
    if (parseStamp(ev.newValue, Date.now()) === null) return;
    onEnded();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
