import { useState } from "react";
import { useLocation, useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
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
import { Loader2, UserPlus, XCircle } from "lucide-react";

type InviteStatus = "pending" | "accepted" | "revoked" | "expired" | "not_found";

interface InviteStatusResponse {
  status: InviteStatus;
  role?: string;
  email?: string | null;
  department?: string | null;
  expiresAt?: string;
}

const DEAD_STATUS_COPY: Record<Exclude<InviteStatus, "pending">, { title: string; body: string }> = {
  accepted: {
    title: "Invite already used",
    body: "This invite link has already been used to create an account. If that was you, sign in instead.",
  },
  revoked: {
    title: "Invite revoked",
    body: "This invite link has been revoked by an administrator. Ask your administrator for a new one.",
  },
  expired: {
    title: "Invite expired",
    body: "This invite link has expired (links are valid for 7 days). Ask your administrator for a new one.",
  },
  not_found: {
    title: "Invalid invite link",
    body: "This invite link is not valid. Check that you copied the full link, or ask your administrator for a new one.",
  },
};

export default function AcceptInvite() {
  const [, setLocation] = useLocation();
  const [, params] = useRoute("/invite/:token");
  const token = params?.token ?? "";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const statusQuery = useQuery<InviteStatusResponse>({
    queryKey: ["/api/invitations", token, "status"],
    queryFn: async () => {
      const res = await fetch(`/api/invitations/${encodeURIComponent(token)}/status`, {
        credentials: "include",
      });
      // 404/410 still carry a JSON body with a status we want to render.
      const body = (await res.json().catch(() => null)) as InviteStatusResponse | null;
      if (body && typeof body.status === "string") return body;
      if (!res.ok) throw new Error(`Could not check this invite link (HTTP ${res.status}).`);
      throw new Error("Could not check this invite link.");
    },
    enabled: token.length > 0,
    retry: false,
    staleTime: Infinity,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest("POST", `/api/invitations/${encodeURIComponent(token)}/accept`, {
        username: username.trim(),
        password,
      });
      // Session established server-side; refresh auth state and enter the app.
      await queryClient.invalidateQueries();
      setLocation("/");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create your account.";
      // apiRequest throws "<status>: <body>" — surface the server's message.
      setError(msg.replace(/^\d{3}:\s*/, "").replace(/^\{.*"error"\s*:\s*"([^"]+)".*\}$/, "$1"));
      setSubmitting(false);
    }
  };

  const status = statusQuery.data?.status;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md" data-testid="card-accept-invite">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <UserPlus className="h-6 w-6 text-primary" />
          </div>
          <CardTitle data-testid="text-invite-title">Join VizShift</CardTitle>
          <CardDescription>
            {status === "pending"
              ? `You've been invited${statusQuery.data?.role ? ` as ${statusQuery.data.role}` : ""}. Choose a username and password to create your account.`
              : "Accept your invitation to create an account."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!token ? (
            <Alert variant="destructive" data-testid="alert-invite-error">
              <XCircle className="h-4 w-4" />
              <AlertTitle>Invalid invite link</AlertTitle>
              <AlertDescription>
                This invite link is missing its invitation code. Check that you copied the full link, or sign in if you already have an account.
              </AlertDescription>
              <Button
                variant="outline"
                className="mt-4 w-full"
                onClick={() => setLocation("/login")}
                data-testid="button-go-to-login"
              >
                Go to sign in
              </Button>
            </Alert>
          ) : statusQuery.isLoading || statusQuery.isFetching ? (
            <div
              className="flex items-center justify-center gap-2 py-8"
              data-testid="loader-invite-status"
              role="status"
              aria-live="polite"
            >
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
              <span>Checking invitation…</span>
            </div>
          ) : statusQuery.isError ? (
            <div className="space-y-4">
              <Alert variant="destructive" data-testid="alert-invite-error">
                <XCircle className="h-4 w-4" />
                <AlertTitle>Could not check this invite</AlertTitle>
                <AlertDescription>
                  {(statusQuery.error as Error)?.message ??
                    "This invite link is not valid."}
                </AlertDescription>
              </Alert>
              <Button
                className="w-full"
                onClick={() => statusQuery.refetch()}
                data-testid="button-retry-invite-status"
              >
                Try again
              </Button>
            </div>
          ) : status !== "pending" ? (
            <div className="space-y-4">
              <Alert variant="destructive" data-testid="alert-invite-dead">
                <XCircle className="h-4 w-4" />
                <AlertTitle>{DEAD_STATUS_COPY[status as Exclude<InviteStatus, "pending">]?.title ?? "Invalid invite link"}</AlertTitle>
                <AlertDescription>
                  {DEAD_STATUS_COPY[status as Exclude<InviteStatus, "pending">]?.body ??
                    "This invite link is not valid."}
                </AlertDescription>
              </Alert>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => setLocation("/login")}
                data-testid="button-go-to-login"
              >
                Go to sign in
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {(statusQuery.data?.email || statusQuery.data?.department) && (
                <p className="text-center text-xs text-muted-foreground" data-testid="text-invite-meta">
                  {[statusQuery.data?.email, statusQuery.data?.department]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              <div className="space-y-2">
                <Label htmlFor="invite-username">Username</Label>
                <Input
                  id="invite-username"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  minLength={3}
                  maxLength={50}
                  pattern="[a-zA-Z0-9_.\-]+"
                  title="Letters, numbers, underscores, dots, and hyphens only"
                  data-testid="input-invite-username"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invite-password">Password</Label>
                <Input
                  id="invite-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  maxLength={128}
                  data-testid="input-invite-password"
                />
                <p className="text-xs text-muted-foreground">At least 8 characters.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="invite-confirm-password">Confirm password</Label>
                <Input
                  id="invite-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  data-testid="input-invite-confirm-password"
                />
              </div>
              {error && (
                <Alert variant="destructive" data-testid="alert-accept-error">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <Button
                type="submit"
                className="w-full"
                disabled={submitting}
                data-testid="button-accept-invite"
              >
                {submitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Creating account…
                  </>
                ) : (
                  "Create account"
                )}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
