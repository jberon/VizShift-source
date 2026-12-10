import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { Loader2, ShieldCheck, KeyRound } from "lucide-react";

interface SsoProviders {
  local: boolean;
  oidc: boolean;
  saml: boolean;
}

interface BootstrapStatus {
  needsBootstrap: boolean;
}

interface CurrentUser {
  id: string;
  username: string;
  role: string;
}

function getReturnTo(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("returnTo") ?? "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/login")) {
    return "/";
  }
  return raw;
}

export default function Login() {
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { data: bootstrap } = useQuery<BootstrapStatus>({
    queryKey: ["/api/auth/bootstrap-status"],
  });

  useEffect(() => {
    if (bootstrap?.needsBootstrap) {
      setLocation("/setup");
    }
  }, [bootstrap, setLocation]);

  const { data: providers, isLoading: providersLoading } = useQuery<SsoProviders>({
    queryKey: ["/api/auth/sso-providers"],
  });

  const { data: me } = useQuery<CurrentUser | null>({
    queryKey: ["/api/auth/me"],
    queryFn: async ({ queryKey }) => {
      const res = await fetch(queryKey.join("/") as string, { credentials: "include" });
      if (res.status === 401) return null;
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  useEffect(() => {
    if (me) {
      setLocation(getReturnTo());
    }
  }, [me, setLocation]);

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiRequest("POST", "/api/auth/login", { username, password });
      queryClient.clear();
      window.location.assign(getReturnTo());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Login failed";
      const friendly = message.replace(/^\d+:\s*/, "");
      try {
        const parsed = JSON.parse(friendly);
        setError(parsed.error || friendly);
      } catch {
        setError(friendly || "Invalid credentials");
      }
      setSubmitting(false);
    }
  };

  const ssoStart = (provider: "oidc" | "saml") => {
    const returnTo = encodeURIComponent(getReturnTo());
    window.location.assign(`/api/auth/${provider}/login?returnTo=${returnTo}`);
  };

  return (
    <div
      className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-blue-50 via-background to-emerald-50 dark:from-blue-950/40 dark:via-background dark:to-emerald-950/40 p-4"
      data-testid="page-login"
    >
      <Card className="w-full max-w-md shadow-lg">
        <CardHeader className="space-y-2 text-center">
          <div className="flex justify-center">
            <div className="rounded-full bg-primary/10 p-3">
              <ShieldCheck className="h-8 w-8 text-primary" data-testid="icon-shield" />
            </div>
          </div>
          <CardTitle className="text-2xl" data-testid="text-login-title">VizShift</CardTitle>
          <CardDescription data-testid="text-login-subtitle">
            Sign in to continue to your migration workspace
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {providersLoading ? (
            <div className="flex justify-center py-6" data-testid="status-providers-loading">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              {(providers?.oidc || providers?.saml) && (
                <div className="space-y-2" data-testid="group-sso">
                  {providers?.oidc && (
                    <Button
                      type="button"
                      variant="default"
                      className="w-full"
                      onClick={() => ssoStart("oidc")}
                      data-testid="button-sso-oidc"
                    >
                      <ShieldCheck className="mr-2 h-4 w-4" />
                      Sign in with single sign-on
                    </Button>
                  )}
                  {providers?.saml && !providers?.oidc && (
                    <Button
                      type="button"
                      variant="default"
                      className="w-full"
                      onClick={() => ssoStart("saml")}
                      data-testid="button-sso-saml"
                    >
                      <ShieldCheck className="mr-2 h-4 w-4" />
                      Sign in with single sign-on
                    </Button>
                  )}
                  {providers?.saml && providers?.oidc && (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={() => ssoStart("saml")}
                      data-testid="button-sso-saml"
                    >
                      Sign in with SAML
                    </Button>
                  )}
                  {providers?.local !== false && (
                    <div className="relative py-2">
                      <Separator />
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="bg-card px-2 text-xs uppercase tracking-wider text-muted-foreground">
                          or
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {providers?.local === false && (
                <Alert data-testid="alert-local-login-disabled">
                  <AlertDescription>
                    Password sign-in is disabled on this install — use single
                    sign-on above.
                  </AlertDescription>
                </Alert>
              )}

              {providers?.local !== false && (
              <form onSubmit={handleLocalLogin} className="space-y-3" data-testid="form-local-login">
                <div className="space-y-1.5">
                  <Label htmlFor="username">Username</Label>
                  <Input
                    id="username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    data-testid="input-username"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    data-testid="input-password"
                  />
                </div>
                {error && (
                  <Alert variant="destructive" data-testid="alert-login-error">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Button
                  type="submit"
                  variant={providers?.oidc || providers?.saml ? "outline" : "default"}
                  className="w-full"
                  disabled={submitting}
                  data-testid="button-submit-login"
                >
                  {submitting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="mr-2 h-4 w-4" />
                  )}
                  Sign in
                </Button>
              </form>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
