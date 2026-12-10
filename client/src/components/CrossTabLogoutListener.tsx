/**
 * Task #531 — the mirror image of Task #298's shared-activity coordination.
 *
 * #298 made tabs share ACTIVITY so an idle tab can't destroy a session that
 * is in use elsewhere. This component closes the opposite gap: when the one
 * shared server session ENDS (manual sign-out or idle expiry in any tab),
 * sibling tabs used to keep showing their current — possibly PHI-bearing —
 * screen until their next API call happened to 401; pages without polling
 * could linger indefinitely. On shared clinical workstations that is a
 * walk-away exposure window.
 *
 * Mounted once in the authenticated app shell; renders nothing. On a
 * session-ended broadcast (lib/crossTabActivity.ts) it purges the query
 * cache and hard-redirects to /login with a sanitized returnTo, so the next
 * paint is the sign-in page.
 *
 * No false sign-outs, no loops — by construction:
 *  - the broadcast is only ever PUBLISHED after the server confirmed the
 *    session is gone (logout POST succeeded, or a 401 proved it already
 *    was) — see LogoutButton and SessionTimeoutWarning's expiry path;
 *  - only live `storage` events are honored, never the persisted value, so
 *    a stale stamp from a previous sign-out cannot end a fresh session;
 *  - the login route renders outside the app shell, so this listener is not
 *    even mounted there; a runtime pathname guard covers navigation races —
 *    the login page ignores the signal and can never bounce itself;
 *  - reacting never re-publishes, so sibling tabs cannot ping-pong;
 *  - inert until /api/auth/me shows a real signed-in session in THIS tab,
 *    and always inert under bypassed auth (no real session to end).
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryClient, getQueryFn } from "@/lib/queryClient";
import { onCrossTabSessionEnded } from "@/lib/crossTabActivity";
import { loginRedirectUrl } from "@/components/SessionTimeoutWarning";
import { clearAllToolStateRecovery } from "@/lib/toolStateRecovery";

interface MeGate {
  id: string;
  /** True under AUTH_DISABLED / PORTAL_ONLY — no real session exists. */
  authBypassed?: boolean;
}

export function CrossTabLogoutListener() {
  const { data: me } = useQuery<MeGate | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 60_000,
  });
  const active = Boolean(me && !me.authBypassed);

  useEffect(() => {
    if (!active) return;
    let handled = false;
    return onCrossTabSessionEnded(() => {
      if (handled) return;
      // Belt to the mount-level suspenders: never react on the login page
      // itself — that is the loop the design forbids.
      if (window.location.pathname === "/login") return;
      handled = true;
      // Purge cached (possibly PHI-bearing) query data before navigating.
      clearAllToolStateRecovery();
      queryClient.clear();
      window.location.assign(loginRedirectUrl());
    });
  }, [active]);

  return null;
}
