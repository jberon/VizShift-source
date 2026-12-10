import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Loader2, Rocket, ShieldCheck, Eye, EyeOff, CheckCircle2, ServerCrash, RefreshCw } from "lucide-react";

interface BootstrapStatus {
  needsBootstrap: boolean;
}

export default function FirstRunSetup() {
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { data: status, isLoading, isError, refetch, isFetching } = useQuery<BootstrapStatus>({
    queryKey: ["/api/auth/bootstrap-status"],
    retry: 1,
  });

  useEffect(() => {
    if (status && !status.needsBootstrap) {
      setLocation("/login");
    }
  }, [status, setLocation]);

  const passwordsMatch = password.length > 0 && password === confirm;
  const passwordLongEnough = password.length >= 8;
  const usernameLongEnough = username.trim().length >= 3;
  const canSubmit = usernameLongEnough && passwordLongEnough && passwordsMatch && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passwordsMatch) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest("POST", "/api/auth/bootstrap", {
        username: username.trim(),
        password,
        email: email.trim() || null,
      });
      queryClient.clear();
      window.location.assign("/go-live");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Setup failed";
      const friendly = message.replace(/^\d+:\s*/, "");
      try {
        const parsed = JSON.parse(friendly);
        setError(parsed.error || parsed.details?.[0]?.message || friendly);
      } catch {
        setError(friendly || "Setup failed");
      }
      setSubmitting(false);
    }
  };

  if (isLoading || (status && !status.needsBootstrap)) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-blue-50 via-background to-emerald-50 dark:from-blue-950/40 dark:via-background dark:to-emerald-950/40 p-4">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" data-testid="status-setup-loading" />
      </div>
    );
  }

  // The very first moment on a fresh install: the backend can't yet reach
  // SQL Server (connection string unset, migrations not applied, or the
  // server is still booting). Show a calm, actionable message instead of
  // letting the operator fill out a form that will fail on submit.
  if (isError) {
    return (
      <div
        className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-blue-50 via-background to-emerald-50 dark:from-blue-950/40 dark:via-background dark:to-emerald-950/40 p-4"
        data-testid="page-first-run-setup-unreachable"
      >
        <Card className="w-full max-w-md shadow-lg">
          <CardHeader className="space-y-2 text-center">
            <div className="flex justify-center">
              <div className="rounded-full bg-destructive/10 p-3">
                <ServerCrash className="h-8 w-8 text-destructive" data-testid="icon-server-crash" />
              </div>
            </div>
            <CardTitle className="text-2xl" data-testid="text-unreachable-title">Almost there</CardTitle>
            <CardDescription data-testid="text-unreachable-subtitle">
              VizShift is running, but it can't reach the database yet. This is normal on a brand-new install.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground space-y-2">
              <p>Make sure you have:</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Set <code className="text-xs">MSSQL_CONNECTION_STRING</code> in your <code className="text-xs">.env</code></li>
                <li>Run database migrations (<code className="text-xs">npm run db:push</code>)</li>
                <li>Confirmed SQL Server has finished starting up</li>
              </ul>
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={() => refetch()}
              disabled={isFetching}
              data-testid="button-retry-connection"
            >
              {isFetching ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Try again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-blue-50 via-background to-emerald-50 dark:from-blue-950/40 dark:via-background dark:to-emerald-950/40 p-4"
      data-testid="page-first-run-setup"
    >
      <Card className="w-full max-w-md shadow-lg">
        <CardHeader className="space-y-2 text-center">
          <div className="flex justify-center">
            <div className="rounded-full bg-primary/10 p-3">
              <Rocket className="h-8 w-8 text-primary" data-testid="icon-rocket" />
            </div>
          </div>
          <CardTitle className="text-2xl" data-testid="text-setup-title">Welcome to VizShift</CardTitle>
          <CardDescription data-testid="text-setup-subtitle">
            Let's create your administrator account. This is a one-time step — once it's done, you'll go straight to the Go-Live Cockpit.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-3" data-testid="form-first-run-setup">
            <div className="space-y-1.5">
              <Label htmlFor="username">Administrator username</Label>
              <Input
                id="username"
                type="text"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. admin"
                required
                data-testid="input-username"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email">Email <span className="text-muted-foreground">(optional)</span></Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.org"
                data-testid="input-email"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="pr-10"
                  data-testid="input-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  data-testid="button-toggle-password"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-xs text-muted-foreground" data-testid="text-password-hint">
                At least 8 characters.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm">Confirm password</Label>
              <Input
                id="confirm"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                data-testid="input-confirm-password"
              />
              {confirm.length > 0 && !passwordsMatch && (
                <p className="text-xs text-destructive" data-testid="text-password-mismatch">
                  Passwords do not match.
                </p>
              )}
            </div>

            {error && (
              <Alert variant="destructive" data-testid="alert-setup-error">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <Button
              type="submit"
              className="w-full"
              disabled={!canSubmit}
              data-testid="button-create-admin"
            >
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Create administrator &amp; continue
            </Button>

            <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-muted-foreground" data-testid="text-setup-security-note">
              <ShieldCheck className="h-3.5 w-3.5" />
              This screen only appears until the first account exists.
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
