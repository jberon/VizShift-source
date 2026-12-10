import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { RolePermissionsMatrix, ROLE_PERMISSIONS } from "@/components/RolePermissions";
import { Users, Copy, Check, Ban, Info, UserPlus, KeyRound } from "lucide-react";
import { format } from "date-fns";

type Role = "admin" | "analyst" | "viewer";
type InviteStatus = "pending" | "accepted" | "revoked" | "expired";

interface InvitationRow {
  id: string;
  role: Role;
  email: string | null;
  department: string | null;
  invitedByUsername: string | null;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  status: InviteStatus;
}

interface CreatedInvitation extends InvitationRow {
  inviteUrl: string;
}

interface UserRow {
  id: string;
  username: string;
  role: Role;
  email: string | null;
  department: string | null;
  createdAt: string;
}

const INVITES_KEY = ["/api/admin/invitations"] as const;
const USERS_KEY = ["/api/auth/users"] as const;

const ROLE_BADGE: Record<Role, string> = {
  admin: "bg-destructive/10 text-destructive",
  analyst: "bg-chart-2/10 text-chart-2",
  viewer: "bg-muted text-muted-foreground",
};

const STATUS_BADGE: Record<InviteStatus, { label: string; className: string }> = {
  pending: { label: "Pending", className: "bg-chart-2/10 text-chart-2" },
  accepted: { label: "Accepted", className: "bg-chart-1/10 text-chart-1" },
  revoked: { label: "Revoked", className: "bg-destructive/10 text-destructive" },
  expired: { label: "Expired", className: "bg-muted text-muted-foreground" },
};

interface AuthSettingsResponse {
  localLoginDisabled: boolean;
  effectiveLocalLoginEnabled: boolean;
  envOverride: "enabled" | "disabled" | null;
  ssoReady: { oidc: boolean; saml: boolean };
  updatedAt: string | null;
  updatedBy: string | null;
}

const AUTH_SETTINGS_KEY = ["/api/admin/auth-settings"];

/**
 * Task #292 — admin toggle for local password sign-in. The server is
 * authoritative (PUT /api/admin/auth-settings enforces the three fail-safes:
 * env override active, no SSO ready, requester not SSO-signed-in); this card
 * just surfaces state honestly and forwards the server's exact error message
 * when a fail-safe refuses the change.
 */
function AuthSettingsCard() {
  const { toast } = useToast();
  const [confirmDisable, setConfirmDisable] = useState(false);
  const query = useQuery<AuthSettingsResponse>({ queryKey: AUTH_SETTINGS_KEY });

  const mutation = useMutation({
    mutationFn: async (localLoginDisabled: boolean) => {
      const res = await fetch("/api/admin/auth-settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({ localLoginDisabled }),
      });
      if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body.error) message = body.error;
        } catch {
          // Non-JSON error body — keep the generic message.
        }
        throw new Error(message);
      }
      return (await res.json()) as AuthSettingsResponse;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: AUTH_SETTINGS_KEY });
      toast({
        title: data.localLoginDisabled
          ? "Password sign-in disabled"
          : "Password sign-in enabled",
        description: data.localLoginDisabled
          ? "Users now sign in via SSO only. Break-glass recovery: set LOCAL_AUTH_ENABLED=true in the environment."
          : "The local username/password form is available again.",
      });
    },
    onError: (err: Error) => {
      toast({
        title: "Could not change sign-in settings",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  // Null-guards throughout: this page's smoke tests mock every query as an
  // empty array, and a half-shaped payload must render a fallback, not crash.
  const s = query.data;
  const shaped = Boolean(s && typeof s.localLoginDisabled === "boolean" && s.ssoReady);
  const ssoReadyAny = Boolean(s?.ssoReady?.oidc || s?.ssoReady?.saml);
  const envOverride = s?.envOverride ?? null;

  return (
    <Card data-testid="card-auth-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" /> Sign-in methods
        </CardTitle>
        <CardDescription>
          Once SSO is proven, password sign-in can be turned off so the
          identity provider is the only way in. The server refuses unsafe
          changes (no SSO ready, or you haven't signed in via SSO yourself).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : query.isError ? (
          <Alert variant="destructive">
            <AlertTitle>Could not load sign-in settings</AlertTitle>
            <AlertDescription>
              {(query.error as Error)?.message ?? "Unknown error"}
            </AlertDescription>
          </Alert>
        ) : !shaped ? (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertTitle>Sign-in settings unavailable</AlertTitle>
            <AlertDescription>
              The server did not return sign-in settings. Refresh to try again.
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1">
                <Label htmlFor="switch-local-login">Local password sign-in</Label>
                <p className="text-xs text-muted-foreground">
                  {envOverride !== null
                    ? `Managed by the LOCAL_AUTH_ENABLED environment variable (currently forced ${envOverride}). Remove the env var to manage it here.`
                    : s!.localLoginDisabled
                      ? "Disabled — users sign in via SSO only."
                      : "Enabled — the username/password form is shown on the login page."}
                </p>
              </div>
              <Switch
                id="switch-local-login"
                checked={s!.effectiveLocalLoginEnabled}
                disabled={envOverride !== null || mutation.isPending}
                onCheckedChange={(checked) => {
                  if (checked) {
                    mutation.mutate(false);
                  } else {
                    setConfirmDisable(true);
                  }
                }}
                data-testid="switch-local-login"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">SSO readiness:</span>
              <Badge
                variant="secondary"
                className={s!.ssoReady.oidc ? "bg-chart-2/10 text-chart-2" : "bg-muted text-muted-foreground"}
                data-testid="badge-sso-oidc"
              >
                OIDC {s!.ssoReady.oidc ? "ready" : "not configured"}
              </Badge>
              <Badge
                variant="secondary"
                className={s!.ssoReady.saml ? "bg-chart-2/10 text-chart-2" : "bg-muted text-muted-foreground"}
                data-testid="badge-sso-saml"
              >
                SAML {s!.ssoReady.saml ? "ready" : "not configured"}
              </Badge>
            </div>
            {!ssoReadyAny && !s!.localLoginDisabled && envOverride === null && (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle>SSO not configured</AlertTitle>
                <AlertDescription>
                  Password sign-in cannot be disabled until at least one SSO
                  provider (OIDC or SAML) is configured and ready.
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
      </CardContent>

      <AlertDialog open={confirmDisable} onOpenChange={setConfirmDisable}>
        <AlertDialogContent data-testid="dialog-confirm-disable-local-login">
          <AlertDialogHeader>
            <AlertDialogTitle>Disable password sign-in?</AlertDialogTitle>
            <AlertDialogDescription>
              Everyone — including admins — will only be able to sign in
              through SSO. If the identity provider becomes unavailable, the
              documented break-glass recovery is setting LOCAL_AUTH_ENABLED=true
              in the server environment and restarting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-disable-local-login">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDisable(false);
                mutation.mutate(true);
              }}
              data-testid="button-confirm-disable-local-login"
            >
              Disable password sign-in
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export default function UsersInvitations() {
  const { toast } = useToast();
  const [role, setRole] = useState<Role>("analyst");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [copied, setCopied] = useState(false);

  const invitesQuery = useQuery<InvitationRow[]>({ queryKey: INVITES_KEY });
  const usersQuery = useQuery<UserRow[]>({ queryKey: USERS_KEY });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/invitations", {
        role,
        email: email.trim() || null,
        department: department.trim() || null,
      });
      return (await res.json()) as CreatedInvitation;
    },
    onSuccess: (invite) => {
      setCreated(invite);
      setCopied(false);
      setEmail("");
      setDepartment("");
      queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    },
    onError: (err: Error) => {
      toast({
        title: "Could not create invitation",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/invitations/${id}/revoke`);
      return (await res.json()) as InvitationRow;
    },
    onSuccess: () => {
      toast({ title: "Invitation revoked" });
      queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    },
    onError: (err: Error) => {
      toast({
        title: "Could not revoke invitation",
        description: err.message,
        variant: "destructive",
      });
      // Status may have changed under us (accepted/expired) — refresh.
      queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    },
  });

  const copyInviteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast({ title: "Invite link copied to clipboard" });
    } catch {
      toast({
        title: "Copy failed",
        description: "Select the link text and copy it manually.",
        variant: "destructive",
      });
    }
  };

  const invites = invitesQuery.data ?? [];
  const users = usersQuery.data ?? [];

  return (
    <div className="space-y-6 p-6" data-testid="page-users-invitations">
      <div className="flex items-center gap-3">
        <Users className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold" data-testid="text-page-title">
            Users &amp; Invitations
          </h1>
          <p className="text-sm text-muted-foreground">
            Invite new users with one-time links. Open self-registration is
            disabled — accounts come only from invites, SSO, or first-run setup.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserPlus className="h-4 w-4" /> Create invitation
          </CardTitle>
          <CardDescription>
            Links are single-use and expire after 7 days. The link is shown
            exactly once — copy it before closing the dialog.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-[160px_1fr_1fr_auto] sm:items-end">
            <div className="space-y-2">
              <Label htmlFor="invite-role">Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger id="invite-role" data-testid="select-invite-role">
                  {/* Children override: show only the role name in the trigger —
                      the dropdown items carry the full description. */}
                  <SelectValue>
                    {ROLE_PERMISSIONS.find((tier) => tier.role === role)?.label ?? role}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ROLE_PERMISSIONS.map((tier) => (
                    <SelectItem key={tier.role} value={tier.role}>
                      <span className="flex flex-col items-start">
                        <span>{tier.label}</span>
                        <span className="text-xs text-muted-foreground">{tier.summary}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-email">Email (optional)</Label>
              <Input
                id="invite-email"
                type="email"
                placeholder="person@example.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="input-invite-email"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-department">Department (optional)</Label>
              <Input
                id="invite-department"
                placeholder="e.g. Clinical Analytics"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                data-testid="input-invite-department"
              />
            </div>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
              data-testid="button-create-invite"
            >
              {createMutation.isPending ? "Creating…" : "Create invite link"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <AuthSettingsCard />

      <RolePermissionsMatrix />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Users</CardTitle>
          <CardDescription>
            All accounts with access to VizShift, from any provisioning path
            (invite, SSO, or first-run setup).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {usersQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : usersQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load users</AlertTitle>
              <AlertDescription>
                {(usersQuery.error as Error)?.message ?? "Unknown error"}
              </AlertDescription>
            </Alert>
          ) : users.length === 0 ? (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>No users found</AlertTitle>
              <AlertDescription>
                Accounts appear here once created via invite, SSO, or setup.
              </AlertDescription>
            </Alert>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Username</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user) => (
                  <TableRow key={user.id} data-testid={`row-user-${user.id}`}>
                    <TableCell
                      className="font-medium"
                      data-testid={`text-username-${user.id}`}
                    >
                      {user.username}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="secondary"
                        className={`capitalize ${ROLE_BADGE[user.role] ?? ROLE_BADGE.viewer}`}
                        data-testid={`badge-user-role-${user.id}`}
                      >
                        {user.role}
                      </Badge>
                    </TableCell>
                    <TableCell>{user.email ?? "—"}</TableCell>
                    <TableCell>{user.department ?? "—"}</TableCell>
                    <TableCell>
                      {user.createdAt
                        ? format(new Date(user.createdAt), "MMM d, yyyy")
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Invitations</CardTitle>
          <CardDescription>
            All invitations, newest first. Only pending invitations can be
            revoked.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {invitesQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : invitesQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load invitations</AlertTitle>
              <AlertDescription>
                {(invitesQuery.error as Error)?.message ?? "Unknown error"}
              </AlertDescription>
            </Alert>
          ) : invites.length === 0 ? (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>No invitations yet</AlertTitle>
              <AlertDescription>
                Create an invite link above to onboard your first user.
              </AlertDescription>
            </Alert>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Invited by</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invites.map((invite) => {
                  const badge = STATUS_BADGE[invite.status] ?? STATUS_BADGE.expired;
                  return (
                    <TableRow key={invite.id} data-testid={`row-invite-${invite.id}`}>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={badge.className}
                          data-testid={`status-invite-${invite.id}`}
                        >
                          {badge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="capitalize">{invite.role}</TableCell>
                      <TableCell>{invite.email ?? "—"}</TableCell>
                      <TableCell>{invite.department ?? "—"}</TableCell>
                      <TableCell>{invite.invitedByUsername ?? "—"}</TableCell>
                      <TableCell>
                        {format(new Date(invite.expiresAt), "MMM d, yyyy HH:mm")}
                      </TableCell>
                      <TableCell className="text-right">
                        {invite.status === "pending" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => revokeMutation.mutate(invite.id)}
                            disabled={revokeMutation.isPending}
                            data-testid={`button-revoke-invite-${invite.id}`}
                          >
                            <Ban className="mr-1 h-3.5 w-3.5" /> Revoke
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={created !== null} onOpenChange={(open) => !open && setCreated(null)}>
        <DialogContent data-testid="dialog-invite-created">
          <DialogHeader>
            <DialogTitle>Invitation created</DialogTitle>
            <DialogDescription>
              Copy this link now — for security, it is shown only once and
              cannot be recovered. It expires{" "}
              {created ? format(new Date(created.expiresAt), "MMM d, yyyy HH:mm") : ""}.
            </DialogDescription>
          </DialogHeader>
          {created && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={created.inviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  data-testid="input-invite-url"
                />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => copyInviteUrl(created.inviteUrl)}
                  data-testid="button-copy-invite-url"
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Role: <span className="capitalize">{created.role}</span>
                {created.email ? ` · ${created.email}` : ""}
                {created.department ? ` · ${created.department}` : ""}
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
