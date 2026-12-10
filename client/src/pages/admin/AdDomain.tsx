import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Shield, Save, Trash2, Info } from "lucide-react";

interface AdDomainConfig {
  defaultDomain: string;
  aliasMap: Record<string, string>;
  upnSuffix: string | null;
}

interface AdDomainMeta {
  configured: boolean;
  version?: number;
  config?: AdDomainConfig;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

const KEY = ["/api/admin/ad-domain"] as const;

function aliasMapToText(m: Record<string, string>): string {
  return Object.entries(m)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function textToAliasMap(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const k = line.slice(0, eq).trim().toUpperCase();
    const v = line.slice(eq + 1).trim().toUpperCase();
    if (k && v) out[k] = v;
  }
  return out;
}

export default function AdDomainAdmin() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<AdDomainMeta>({ queryKey: KEY });

  const [defaultDomain, setDefaultDomain] = useState("CORP");
  const [upnSuffix, setUpnSuffix] = useState("your-company.example");
  const [aliasText, setAliasText] = useState("");

  useEffect(() => {
    if (data?.config) {
      setDefaultDomain(data.config.defaultDomain);
      setUpnSuffix(data.config.upnSuffix ?? "");
      setAliasText(aliasMapToText(data.config.aliasMap));
    }
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      const body: AdDomainConfig = {
        defaultDomain: defaultDomain.trim(),
        aliasMap: textToAliasMap(aliasText),
        upnSuffix: upnSuffix.trim() ? upnSuffix.trim() : null,
      };
      return apiRequest("PUT", "/api/admin/ad-domain", body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: KEY });
      toast({ title: "AD domain config saved" });
    },
    onError: (err: Error) => {
      toast({
        title: "Save failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const clear = useMutation({
    mutationFn: async () => apiRequest("DELETE", "/api/admin/ad-domain"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: KEY });
      toast({ title: "Reverted to default" });
    },
  });

  return (
    <div className="container max-w-3xl space-y-6 py-6" data-testid="page-ad-domain-admin">
      <div className="flex items-center gap-3">
        <Shield className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold" data-testid="text-page-title">
            AD Domain Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Used by the Section Access → RLS translator (Task #60) to expand
            bare NT logins, rewrite legacy domain prefixes, and emit the UPN
            OR-branch for Power-BI-cloud users.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Configuration</CardTitle>
          <CardDescription>
            Active across every conversion job. Stored encrypted at rest.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {isLoading ? (
            <div className="text-sm text-muted-foreground">Loading…</div>
          ) : (
            <>
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle>Status</AlertTitle>
                <AlertDescription>
                  {data?.configured ? (
                    <span data-testid="badge-status-configured">
                      <Badge variant="default" className="mr-2">
                        Configured
                      </Badge>
                      v{data.version ?? 1}
                      {data.updatedAt && ` · updated ${new Date(data.updatedAt).toLocaleString()}`}
                      {data.updatedBy && ` by ${data.updatedBy}`}
                    </span>
                  ) : (
                    <span data-testid="badge-status-default">
                      <Badge variant="outline" className="mr-2">
                        Default
                      </Badge>
                      Falling back to CORP / your-company.example.
                    </span>
                  )}
                </AlertDescription>
              </Alert>

              <div className="space-y-2">
                <Label htmlFor="defaultDomain">Default NetBIOS domain</Label>
                <Input
                  id="defaultDomain"
                  data-testid="input-default-domain"
                  value={defaultDomain}
                  onChange={(e) => setDefaultDomain(e.target.value)}
                  maxLength={15}
                />
                <p className="text-xs text-muted-foreground">
                  Auto-prefix bare logins (e.g. <code>jdoe</code> →{" "}
                  <code>CORP\jdoe</code>). 1–15 chars; letters / digits /
                  underscore / hyphen only.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="upnSuffix">UPN suffix (optional)</Label>
                <Input
                  id="upnSuffix"
                  data-testid="input-upn-suffix"
                  value={upnSuffix}
                  onChange={(e) => setUpnSuffix(e.target.value)}
                  placeholder="your-company.example"
                />
                <p className="text-xs text-muted-foreground">
                  When set, the translator emits an OR-branch matching{" "}
                  <code>USERPRINCIPALNAME() = "user@suffix"</code> so Power-BI-
                  cloud users (who present a UPN, not an NT name) match the role.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="aliasMap">Alias map (one per line, KEY=VALUE)</Label>
                <Textarea
                  id="aliasMap"
                  data-testid="textarea-alias-map"
                  value={aliasText}
                  onChange={(e) => setAliasText(e.target.value)}
                  rows={6}
                  placeholder="HQ=CORP&#10;EAST=CORP"
                  className="font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Rewrites legacy domain prefixes (left-hand side) to the canonical
                  current value (right-hand side). Both sides are upper-cased on
                  save and validated against the same NetBIOS regex as the
                  default domain.
                </p>
              </div>

              <div className="flex gap-2">
                <Button
                  onClick={() => save.mutate()}
                  disabled={save.isPending}
                  data-testid="button-save-ad-domain"
                >
                  <Save className="mr-2 h-4 w-4" />
                  {save.isPending ? "Saving…" : "Save"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => clear.mutate()}
                  disabled={clear.isPending || !data?.configured}
                  data-testid="button-clear-ad-domain"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Revert to default
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
