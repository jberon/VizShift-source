/**
 * Task #516 — real-session admin check for gating admin-only queries.
 * Task #517 — also feeds the /admin/* route guard and nav filtering.
 *
 * Reads the shared server-derived session capability source. Components use
 * this to skip polling admin-gated endpoints
 * entirely for non-admin sessions instead of firing doomed 403 requests
 * every minute, and to hide admin-only destinations from nav surfaces.
 *
 * `useIsAdmin` returns false while the session check is unresolved
 * (loading / error / signed out / smoke harnesses that stub every query
 * as `[]`), so gated queries simply don't run and the surfaces render
 * nothing — the hide-on-no-data honesty behavior is unchanged. In
 * AUTH_DISABLED / local single-user bypass modes the server reports the
 * synthetic admin, so those environments behave exactly as before.
 *
 * `useSessionAdminState` additionally exposes whether the check is still
 * in flight, so the route guard can show a neutral loading state instead
 * of flashing "admin access required" at an admin whose session lookup
 * hasn't resolved yet. This is UX only — requireMinRole on the server
 * remains the security boundary.
 */
import { useSessionCapabilities } from "@/hooks/use-session-capabilities";

export interface SessionAdminState {
  /** True only when the RESOLVED session user has role === "admin". */
  isAdmin: boolean;
  /** True while the session check is still in flight (no verdict yet). */
  isPending: boolean;
}

export function useSessionAdminState(): SessionAdminState {
  const { isAdmin, isPending } = useSessionCapabilities();
  return {
    isAdmin,
    isPending,
  };
}

export function useIsAdmin(): boolean {
  return useSessionAdminState().isAdmin;
}
