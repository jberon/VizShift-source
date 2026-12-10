/**
 * Task #292 — client half of the healthcare-grade session policy.
 * Task #298 — cross-tab coordination: one browser session behaves as one.
 *
 * Renders nothing unless the server reports an active idle timeout
 * (`/api/auth/me` → `sessionPolicy.idleMs > 0`) for a real (non-bypassed)
 * session. While active it:
 *
 *  - tracks user activity (mouse / key / touch / scroll, sampled) and sends
 *    a lightweight `POST /api/auth/heartbeat` so genuine activity keeps the
 *    server-side session alive across read-only browsing (GET polling never
 *    counts as activity on the server — the heartbeat is the honest signal);
 *  - publishes each sampled activity stamp to a browser-shared localStorage
 *    key (lib/crossTabActivity.ts) and folds stamps from OTHER tabs into its
 *    own idle math, so every tab's idle clock runs from the freshest
 *    activity in ANY tab of this session — an idle tab can no longer destroy
 *    the shared session while the user is typing in a sibling tab;
 *  - shows a countdown AlertDialog ~2 minutes before the idle deadline; the
 *    only way to extend from THIS tab's dialog is the explicit "Stay signed
 *    in" button (mouse movement alone must not silently extend a session
 *    that HIPAA policy says should be ending). Activity another tab recorded
 *    legitimately — its own dialog was closed, or its button was pressed —
 *    dismisses the dialog here, because that tab already extended the one
 *    shared session for everyone;
 *  - on expiry, re-checks the shared cross-tab stamp AND the server's own
 *    stamps one final time; only when every tab has been idle past the limit
 *    does it best-effort log out and hard-redirect to /login with a
 *    sanitized returnTo, so the next paint is the sign-in page, never a
 *    stale PHI-bearing screen. The absolute cap is untouched by all of this:
 *    it is server-enforced and ends every tab regardless of activity.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, type ApiError } from "@/lib/queryClient";
import {
  onCrossTabSessionActivity,
  publishSessionActivity,
  publishSessionEnded,
  readSessionActivity,
} from "@/lib/crossTabActivity";
import { clearAllToolStateRecovery } from "@/lib/toolStateRecovery";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface MeResponse {
  id: string;
  username: string;
  authBypassed?: boolean;
  sessionPolicy?: { idleMs: number; absoluteMs: number };
  lastSeenAt?: number | null;
  loginAt?: number | null;
}

const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = [
  "mousemove",
  "mousedown",
  "keydown",
  "touchstart",
  "scroll",
];
/** Don't record activity more than once per this window (cheap throttle). */
const ACTIVITY_SAMPLE_MS = 5_000;
/** Warn this long before the idle deadline (clamped for tiny timeouts). */
const WARN_BEFORE_MS = 2 * 60_000;
const TICK_MS = 1_000;

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Sanitized /login redirect preserving the current path as returnTo. Also
 * used by CrossTabLogoutListener so every sign-out path lands identically. */
export function loginRedirectUrl(): string {
  const path = window.location.pathname + window.location.search;
  const safe =
    path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/login")
      ? path
      : "/";
  return `/login?returnTo=${encodeURIComponent(safe)}`;
}

export function SessionTimeoutWarning() {
  const { data: me } = useQuery<MeResponse | null>({
    queryKey: ["/api/auth/me"],
    retry: false,
    staleTime: 60_000,
  });

  const idleMs = me?.sessionPolicy?.idleMs ?? 0;
  const active = Boolean(me && !me.authBypassed && idleMs > 0);

  const [warning, setWarning] = useState<{ open: boolean; remainingMs: number }>({
    open: false,
    remainingMs: 0,
  });

  /** Own-tab DOM activity only — the one signal allowed to trigger OUR heartbeats. */
  const lastLocalActivityRef = useRef<number>(Date.now());
  /** Freshest activity learned from elsewhere: other tabs' stamps, server resync. */
  const lastCrossTabActivityRef = useRef<number>(0);
  const lastHeartbeatRef = useRef<number>(Date.now());
  const dialogOpenRef = useRef(false);
  const expiredRef = useRef(false);
  /** True while the pre-logout resync is in flight (re-entrancy guard). */
  const checkingRef = useRef(false);
  dialogOpenRef.current = warning.open;

  useEffect(() => {
    if (!active) return;

    // Clamp so short test timeouts still get a visible warning window.
    const warnMs = Math.min(WARN_BEFORE_MS, Math.max(15_000, Math.floor(idleMs / 5)));
    // Heartbeat cadence: often enough that an active user never idles out,
    // rare enough to be negligible load.
    const heartbeatEveryMs = Math.min(4 * 60_000, Math.max(30_000, Math.floor(idleMs / 3)));

    /** Idle time counts from the freshest activity in ANY tab of this session. */
    const effectiveLastActivity = () =>
      Math.max(lastLocalActivityRef.current, lastCrossTabActivityRef.current);

    /** Fold the persisted shared stamp (direct read) into the cross-tab clock. */
    const adoptSharedStamp = () => {
      const stamp = readSessionActivity(Date.now());
      if (stamp !== null && stamp > lastCrossTabActivityRef.current) {
        lastCrossTabActivityRef.current = stamp;
      }
    };

    // A tab opened mid-session seeds from the persisted stamp so its idle
    // clock isn't blind to activity that just happened in a sibling tab.
    adoptSharedStamp();

    // Live feed: `storage` events fire only in OTHER tabs, so each delivery
    // is exactly "another tab saw user activity". Deliberately NOT gated on
    // this tab's dialog: the publishing tab enforced the explicit-consent
    // rule on its side (it never records while its own dialog is open), and
    // adopting its stamp is precisely what keeps this tab from destroying a
    // session the user is actively using elsewhere.
    const unsubscribeCrossTab = onCrossTabSessionActivity((stampMs) => {
      if (expiredRef.current) return;
      if (stampMs > lastCrossTabActivityRef.current) {
        lastCrossTabActivityRef.current = stampMs;
      }
    });

    let lastSample = 0;
    const onActivity = () => {
      // Explicit-consent rule: activity while the warning dialog is open
      // does NOT extend the session — only the button does. (It is neither
      // recorded locally nor published to other tabs.)
      if (dialogOpenRef.current || expiredRef.current) return;
      const now = Date.now();
      if (now - lastSample < ACTIVITY_SAMPLE_MS) return;
      lastSample = now;
      lastLocalActivityRef.current = now;
      // Share the same sampled stamp with every sibling tab (best-effort).
      publishSessionActivity(now);
    };
    for (const ev of ACTIVITY_EVENTS) {
      window.addEventListener(ev, onActivity, { passive: true });
    }

    const sendHeartbeat = async () => {
      lastHeartbeatRef.current = Date.now();
      try {
        await apiRequest("POST", "/api/auth/heartbeat");
      } catch {
        // Best-effort: a failed heartbeat just means the idle clock keeps
        // running server-side; the expiry path below stays authoritative.
      }
    };

    const expireNow = async () => {
      if (expiredRef.current || checkingRef.current) return;
      checkingRef.current = true;
      let serverSaysExpired = false;
      try {
        // Cross-tab guard, pass 1 — direct localStorage re-read, not the
        // cached ref: a `storage` event could have been dropped or delayed,
        // and destroying a shared session deserves fresh evidence.
        adoptSharedStamp();
        if (Date.now() - effectiveLastActivity() < idleMs) return;

        try {
          // Server resync: GET /api/auth/me is read-only and never refreshes
          // the idle clock, so an idle tab can't extend the session by
          // checking. Covers activity that reached the server but not this
          // browser's stamp (e.g. a mutating request racing the write).
          const res = await fetch("/api/auth/me", { credentials: "include" });
          if (res.ok) {
            const fresh = (await res.json()) as MeResponse;
            const serverSeen = typeof fresh.lastSeenAt === "number" ? fresh.lastSeenAt : null;
            if (serverSeen !== null && serverSeen > lastCrossTabActivityRef.current) {
              // Adopt the server's clock — into the cross-tab bucket, so it
              // can never trigger this tab's own heartbeats. Clock skew can
              // only log us out sooner, never keep a dead session alive.
              lastCrossTabActivityRef.current = serverSeen;
            }
          } else if (res.status === 401) {
            // The server already expired this session — no client-side stamp
            // can revive it. Sign out now; lingering would leave a
            // PHI-bearing screen up with no valid session behind it.
            serverSaysExpired = true;
          }
          // Other non-OK statuses (e.g. 503 during a DB outage) prove
          // nothing about the session — fall through, let the stamps decide.
        } catch {
          // Network error — the server can't be consulted. The shared stamp
          // below still decides: destroying the shared session on a fetch
          // blip while the user types in a sibling tab would re-introduce
          // the cross-tab logout bug with no security gain (this logout POST
          // wouldn't reach the server either). All-tabs-idle still fails
          // safe to the logout below.
        }

        if (!serverSaysExpired) {
          // Cross-tab guard, final pass — a stamp may have landed while the
          // resync above was in flight.
          adoptSharedStamp();
          if (Date.now() - effectiveLastActivity() < idleMs) return;
        }
        // Server-confirmed 401 or genuinely idle in every tab → sign out.
      } finally {
        checkingRef.current = false;
      }
      if (expiredRef.current) return;
      expiredRef.current = true;
      setWarning({ open: false, remainingMs: 0 });
      // Task #531: broadcast the end to sibling tabs, but only once it is
      // CONFIRMED — the resync above saw a 401, the logout POST succeeded,
      // or the POST failed with a 401 because the session was already gone.
      // A network failure confirms nothing: broadcasting then could sign out
      // tabs whose session is still alive (each idle sibling still fails
      // safe through its own timer, so nothing lingers in that case either).
      let sessionConfirmedEnded = serverSaysExpired;
      try {
        await apiRequest("POST", "/api/auth/logout");
        sessionConfirmedEnded = true;
      } catch (err) {
        // Session may already be gone server-side — redirect regardless.
        if ((err as ApiError).status === 401) sessionConfirmedEnded = true;
      }
      if (sessionConfirmedEnded) {
        publishSessionEnded(Date.now());
        clearAllToolStateRecovery();
      }
      window.location.assign(loginRedirectUrl());
    };

    const timer = window.setInterval(() => {
      if (expiredRef.current) return;
      const now = Date.now();
      const idleFor = now - effectiveLastActivity();

      if (idleFor >= idleMs) {
        void expireNow();
        return;
      }
      if (idleFor >= idleMs - warnMs) {
        setWarning({ open: true, remainingMs: idleMs - idleFor });
        return;
      }
      if (dialogOpenRef.current) {
        // Fresh activity — local or from another tab — moved the deadline
        // back out of the warning window: dismiss the countdown.
        setWarning({ open: false, remainingMs: 0 });
      }
      if (
        lastLocalActivityRef.current > lastHeartbeatRef.current &&
        now - lastHeartbeatRef.current >= heartbeatEveryMs
      ) {
        void sendHeartbeat();
      }
    }, TICK_MS);

    return () => {
      window.clearInterval(timer);
      unsubscribeCrossTab();
      for (const ev of ACTIVITY_EVENTS) {
        window.removeEventListener(ev, onActivity);
      }
    };
  }, [active, idleMs]);

  const staySignedIn = () => {
    const now = Date.now();
    lastLocalActivityRef.current = now;
    lastHeartbeatRef.current = now;
    // Explicit consent extends the ONE shared session — publish so sibling
    // tabs adopt the stamp and their countdown dialogs dismiss themselves.
    publishSessionActivity(now);
    setWarning({ open: false, remainingMs: 0 });
    void apiRequest("POST", "/api/auth/heartbeat").catch(() => {
      // Best-effort — the next mutating request also counts as activity.
    });
  };

  if (!active) return null;

  return (
    <AlertDialog open={warning.open}>
      <AlertDialogContent data-testid="dialog-session-timeout">
        <AlertDialogHeader>
          <AlertDialogTitle>Still there?</AlertDialogTitle>
          <AlertDialogDescription>
            For security, you'll be signed out after a period of inactivity.
            Your session ends in{" "}
            <span className="font-semibold tabular-nums" data-testid="text-session-countdown">
              {formatCountdown(warning.remainingMs)}
            </span>
            .
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={staySignedIn} data-testid="button-stay-signed-in">
            Stay signed in
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
