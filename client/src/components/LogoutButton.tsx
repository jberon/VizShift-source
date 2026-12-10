import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LogOut, UserCircle2, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RolePermissionList } from "@/components/RolePermissions";
import { userRoleValues, type UserRole } from "@shared/schema";
import { apiRequest, queryClient, getQueryFn, type ApiError } from "@/lib/queryClient";
import { publishSessionEnded } from "@/lib/crossTabActivity";
import { clearAllToolStateRecovery } from "@/lib/toolStateRecovery";
import { useToast } from "@/hooks/use-toast";

function asKnownRole(role: string): UserRole | null {
  return (userRoleValues as readonly string[]).includes(role) ? (role as UserRole) : null;
}

interface CurrentUser {
  id: string;
  username: string;
  role: string;
  email: string | null;
  department: string | null;
  /** True when the server runs with AUTH_DISABLED / PORTAL_ONLY — every
   * visitor shares the built-in anonymous admin and logout is meaningless. */
  authBypassed: boolean;
}

/**
 * Header identity + sign-out control.
 *
 * Honest per auth mode (Task #285):
 * - Real auth: shows the signed-in username + role so people sharing a
 *   server can tell sessions apart, plus a working sign-out button.
 * - Bypassed auth (dev `AUTH_DISABLED` / hosted `PORTAL_ONLY` demo): shows a
 *   "Sign-in off" indicator instead of a logout button that pretends to work
 *   — in bypass mode the next request would silently sign the visitor back
 *   in as the shared anonymous admin.
 */
export function LogoutButton() {
  const [pending, setPending] = useState(false);
  const { toast } = useToast();

  const { data: me } = useQuery<CurrentUser | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 60_000,
  });

  const handleLogout = async () => {
    setPending(true);
    try {
      await apiRequest("POST", "/api/auth/logout");
    } catch (err) {
      // A 401 means the session was ALREADY gone server-side — that is a
      // confirmed end, not a failure: fall through and sign this tab out
      // rather than stranding the user on a dead session. Anything else
      // (network blip, 5xx) proves nothing about the session, so no
      // broadcast and no redirect — the user can retry.
      if ((err as ApiError).status !== 401) {
        setPending(false);
        toast({
          title: "Logout failed",
          description: err instanceof Error ? err.message : "Please try again",
          variant: "destructive",
        });
        return;
      }
    }
    // Task #531: the server session is confirmed destroyed (2xx or 401) —
    // tell every sibling tab BEFORE this tab tears down, so none of them
    // lingers on a PHI-bearing screen. The login page ignores the signal.
    publishSessionEnded(Date.now());
    clearAllToolStateRecovery();
    queryClient.clear();
    window.location.assign("/login");
  };

  // Auth state not resolved yet (or session expired mid-flight — the global
  // 401 interceptor handles redirecting): render nothing rather than a
  // control whose behavior we can't stand behind.
  if (!me) return null;

  if (me.authBypassed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="hidden sm:inline-flex">
            <Badge
              variant="outline"
              className="inline-flex items-center gap-1 text-muted-foreground font-normal cursor-default"
              data-testid="status-auth-bypassed"
            >
              <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
              Sign-in off
            </Badge>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-[260px]">
          Sign-in is turned off on this server (demo / preview mode), so every
          visitor shares a built-in admin identity and there is no session to
          sign out of. On a real install, each person signs in with their own
          account and this becomes a working sign-out button.
        </TooltipContent>
      </Tooltip>
    );
  }

  const knownRole = asKnownRole(me.role);

  return (
    <div className="flex items-center gap-1 md:gap-2">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="hidden md:flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground hover-elevate active-elevate-2"
            aria-label={`Signed in as ${me.username} (${me.role}) — view your permissions`}
            data-testid="chip-current-user"
          >
            <UserCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="max-w-[140px] truncate font-medium text-foreground" data-testid="text-current-username">
              {me.username}
            </span>
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px] uppercase tracking-wide" data-testid="text-current-role">
              {me.role}
            </Badge>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80" data-testid="popover-role-permissions">
          <p className="text-sm font-medium">
            Signed in as {me.username}
            <span className="ml-1.5 capitalize text-muted-foreground">({me.role})</span>
          </p>
          {knownRole ? (
            <>
              <p className="mb-2 mt-1 text-xs text-muted-foreground">
                What your role lets you do:
              </p>
              <RolePermissionList role={knownRole} />
            </>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Unrecognized role — contact an administrator.
            </p>
          )}
        </PopoverContent>
      </Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleLogout}
            disabled={pending}
            aria-label="Sign out"
            data-testid="button-logout"
            className="min-h-[44px] min-w-[44px]"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Sign out {me.username}</TooltipContent>
      </Tooltip>
    </div>
  );
}
