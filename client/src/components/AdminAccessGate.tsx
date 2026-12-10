import { Link } from "wouter";
import { ShieldAlert, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSessionAdminState } from "@/hooks/use-is-admin";

/**
 * Task #517 — honest wall shown in place of an /admin/* page when the REAL
 * session (GET /api/auth/me — never the cosmetic localStorage role switcher)
 * is not an administrator. Without it, a viewer/analyst who navigates to an
 * admin URL gets a page whose admin-gated queries all 403: a dead end for
 * them and 403 log noise for support.
 *
 * This is UX + noise reduction, NOT security — requireMinRole on the server
 * remains the authority, and admins render the exact same pages as before.
 */
export function AdminAccessGate() {
  return (
    <div
      className="mx-auto flex max-w-lg flex-col items-center gap-5 rounded-lg border border-border bg-card px-8 py-14 text-center"
      data-testid="admin-access-gate"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
        <ShieldAlert className="h-7 w-7 text-primary" aria-hidden />
      </div>
      <div className="space-y-2">
        <h1
          className="text-xl font-semibold text-foreground"
          data-testid="text-admin-gate-title"
        >
          Admin access required
        </h1>
        <p className="text-sm text-muted-foreground">
          This area is limited to administrator accounts, and your current
          sign-in doesn't have admin access. If you need something here, ask
          an administrator to make the change or to grant your account the
          admin role.
        </p>
      </div>
      <Button variant="outline" asChild>
        <Link href="/command-center" data-testid="link-admin-gate-command-center">
          Back to Command Center
        </Link>
      </Button>
    </div>
  );
}

/**
 * Wraps the route tree: renders it untouched unless `active` (the current
 * location is an admin-only path) AND the resolved session is non-admin.
 * While the session check is still in flight it shows a neutral spinner so
 * an admin's first paint never flashes the access wall.
 */
export function AdminRouteGuard({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}) {
  const { isAdmin, isPending } = useSessionAdminState();
  if (!active || isAdmin) return <>{children}</>;
  if (isPending) {
    return (
      <div
        className="flex items-center justify-center min-h-[50vh]"
        data-testid="admin-gate-loading"
      >
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return <AdminAccessGate />;
}
