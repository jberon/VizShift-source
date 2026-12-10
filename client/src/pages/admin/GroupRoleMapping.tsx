import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Shield, Save, Trash2, Info, History, ScanSearch } from "lucide-react";

type Role = "admin" | "analyst" | "viewer";

interface MergedRoleMap {
  map: Record<string, Role>;
  defaultRole: Role;
  sources: { env: Record<string, Role>; stored: Record<string, Role> };
}

interface GroupRoleMappingMeta {
  configured: boolean;
  config: { map: Record<string, Role>; defaultRole: Role | null };
  updatedAt: string | null;
  updatedBy: string | null;
  merged: MergedRoleMap;
}

interface RoleMappingDiff {
  added: Record<string, Role>;
  removed: Record<string, Role>;
  changed: Record<string, { from: Role; to: Role }>;
  defaultRoleBefore: Role | null;
  defaultRoleAfter: Role | null;
}

interface HistoryRow {
  id: string;
  createdAt: string;
  username: string | null;
  ipAddress: string | null;
  details: { op?: string; diff?: RoleMappingDiff } | null;
}

const KEY = ["/api/admin/group-role-mapping"] as const;
const HISTORY_KEY = ["/api/admin/group-role-mapping/history"] as const;

function mapToText(m: Record<string, Role>): string {
  return Object.entries(m)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function textToMap(text: string): Record<string, Role> {
  const out: Record<string, Role> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (k && (v === "admin" || v === "analyst" || v === "viewer")) out[k] = v;
  }
  return out;
}

function DiffPanel({ diff }: { diff: RoleMappingDiff }) {
  const addedKeys = Object.keys(diff.added);
  const removedKeys = Object.keys(diff.removed);
  const changedKeys = Object.keys(diff.changed);
  if (
    addedKeys.length === 0 &&
    removedKeys.length === 0 &&
    changedKeys.length === 0 &&
    diff.defaultRoleBefore === diff.defaultRoleAfter
  ) {
    return <p className="text-sm text-muted-foreground">(no changes)</p>;
  }
  return (
    <div className="space-y-2 text-sm">
      {addedKeys.map((k) => (
        <div key={`a-${k}`} data-testid={`diff-added-${k}`} className="text-emerald-700 dark:text-emerald-400">
          + <code>{k}</code> → <Badge variant="outline">{diff.added[k]}</Badge>
        </div>
      ))}
      {removedKeys.map((k) => (
        <div key={`r-${k}`} data-testid={`diff-removed-${k}`} className="text-red-700 dark:text-red-400">
          − <code>{k}</code> (was <Badge variant="outline">{diff.removed[k]}</Badge>)
        </div>
      ))}
      {changedKeys.map((k) => (
        <div key={`c-${k}`} data-testid={`diff-changed-${k}`} className="text-amber-700 dark:text-amber-400">
          ~ <code>{k}</code>: <Badge variant="outline">{diff.changed[k].from}</Badge> →{" "}
          <Badge variant="outline">{diff.changed[k].to}</Badge>
        </div>
      ))}
      {diff.defaultRoleBefore !== diff.defaultRoleAfter && (
        <div className="text-amber-700 dark:text-amber-400">
          ~ default role: <Badge variant="outline">{diff.defaultRoleBefore ?? "(env)"}</Badge> →{" "}
          <Badge variant="outline">{diff.defaultRoleAfter ?? "(env)"}</Badge>
        </div>
      )}
    </div>
  );
}

function EffectivePermissionsTool({ merged }: { merged: MergedRoleMap }) {
  const [username, setUsername] = useState("");
  const [groupsText, setGroupsText] = useState("");
  const [result, setResult] = useState<{
    resolved: Role;
    matchedGroup: string | null;
    defaultRoleApplied: boolean;
    storedRole: string | null;
    drift: boolean;
    historical?: boolean;
    asOf?: string | null;
  } | null>(null);
  const [asOf, setAsOf] = useState("");
  const { toast } = useToast();

  const run = useMutation({
    mutationFn: async () => {
      const groups = groupsText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const body: { groups: string[]; username?: string; asOf?: string } = { groups };
      if (username.trim()) body.username = username.trim();
      if (asOf.trim()) body.asOf = new Date(asOf).toISOString();
      const resp = await apiRequest("POST", "/api/admin/group-role-mapping/effective", body);
      return (await resp.json()) as typeof result;
    },
    onSuccess: (r) => setResult(r),
    onError: (err: Error) =>
      toast({ title: "Resolve failed", description: err.message, variant: "destructive" }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScanSearch className="h-5 w-5" /> Effective permissions
        </CardTitle>
        <CardDescription>
          Paste a user's IdP group claims to see what role the active mapping would assign.
          Useful when a user reports unexpected access — and as a dry-run before saving a
          mapping change.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="ep-username">Username (optional — for drift comparison)</Label>
          <Input
            id="ep-username"
            data-testid="input-effective-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="jdoe"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ep-asof">As of (optional — historical replay from audit chain)</Label>
          <Input
            id="ep-asof"
            data-testid="input-effective-asof"
            type="datetime-local"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Leave blank for the current map. With a timestamp, the resolver replays
            <code className="mx-1">group_role_mapping_changed</code> audit rows to
            reconstruct the override that was active at that moment. Env-driven
            <code className="mx-1">OIDC_ROLE_MAP_*</code> values aren't audited, so
            the env layer always reflects the current process.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="ep-groups">Groups (one per line, or comma/semicolon separated)</Label>
          <Textarea
            id="ep-groups"
            data-testid="textarea-effective-groups"
            value={groupsText}
            onChange={(e) => setGroupsText(e.target.value)}
            rows={5}
            placeholder="vizshift-admins&#10;vizshift-analysts"
            className="font-mono text-sm"
          />
        </div>
        <Button
          onClick={() => run.mutate()}
          disabled={run.isPending || groupsText.trim().length === 0}
          data-testid="button-resolve-effective"
        >
          {run.isPending ? "Resolving…" : "Resolve role"}
        </Button>
        {result && (
          <Alert>
            <AlertTitle data-testid="text-effective-resolved">
              Resolved role: <Badge>{result.resolved}</Badge>
              {result.defaultRoleApplied && (
                <Badge variant="outline" className="ml-2">default fallback</Badge>
              )}
              {result.historical && result.asOf && (
                <Badge variant="secondary" className="ml-2" data-testid="badge-effective-historical">
                  as-of {new Date(result.asOf).toLocaleString()}
                </Badge>
              )}
            </AlertTitle>
            <AlertDescription>
              <div className="text-sm">
                {result.matchedGroup ? (
                  <>
                    Highest-privilege match: <code>{result.matchedGroup}</code>
                  </>
                ) : (
                  <>No supplied group matched the active map; default role applied.</>
                )}
              </div>
              {result.storedRole !== null && (
                <div className="mt-1 text-sm">
                  Persisted role for <code>{username}</code>:{" "}
                  <Badge variant="outline">{result.storedRole}</Badge>
                  {result.drift && (
                    <Badge variant="destructive" className="ml-2" data-testid="badge-effective-drift">
                      drift — next sign-in will sync to {result.resolved}
                    </Badge>
                  )}
                </div>
              )}
            </AlertDescription>
          </Alert>
        )}
        <p className="text-xs text-muted-foreground">
          Active default role: <Badge variant="outline">{merged.defaultRole}</Badge> ·{" "}
          {Object.keys(merged.map).length} groups in merged map
        </p>
      </CardContent>
    </Card>
  );
}

export default function GroupRoleMappingAdmin() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<GroupRoleMappingMeta>({ queryKey: KEY });
  const { data: history } = useQuery<{ history: HistoryRow[] }>({ queryKey: HISTORY_KEY });

  const [mapText, setMapText] = useState("");
  const [defaultRole, setDefaultRole] = useState<"" | Role>("");
  const [diffOpen, setDiffOpen] = useState<HistoryRow | null>(null);

  useEffect(() => {
    if (data?.config) {
      setMapText(mapToText(data.config.map));
      setDefaultRole(data.config.defaultRole ?? "");
    }
  }, [data]);

  const merged = data?.merged;
  const envOnlyKeys = useMemo(() => {
    if (!merged) return [];
    return Object.keys(merged.sources.env).filter((k) => !(k in merged.sources.stored));
  }, [merged]);

  const save = useMutation({
    mutationFn: async () =>
      apiRequest("PUT", "/api/admin/group-role-mapping", {
        map: textToMap(mapText),
        defaultRole: defaultRole === "" ? null : defaultRole,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: KEY });
      queryClient.invalidateQueries({ queryKey: HISTORY_KEY });
      toast({ title: "Group → role mapping saved" });
    },
    onError: (err: Error) =>
      toast({ title: "Save failed", description: err.message, variant: "destructive" }),
  });

  const clear = useMutation({
    mutationFn: async () => apiRequest("DELETE", "/api/admin/group-role-mapping"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: KEY });
      queryClient.invalidateQueries({ queryKey: HISTORY_KEY });
      toast({ title: "Reverted to env-only mapping" });
    },
  });

  return (
    <div className="container max-w-4xl space-y-6 py-6" data-testid="page-group-role-mapping">
      <div className="flex items-center gap-3">
        <Shield className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold" data-testid="text-page-title">
            Group → Role Mapping
          </h1>
          <p className="text-sm text-muted-foreground">
            Owns which IdP group claim grants which VizShift role. Edits here override the
            env-driven <code>OIDC_ROLE_MAP_*</code> / <code>SAML_ROLE_MAP_*</code> values on a
            per-key basis. See <code>docs/access-management.md</code> for the RACI and SOP.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Stored override</CardTitle>
          <CardDescription>
            Saved mappings persist in <code>app_settings</code> (encrypted at rest) and apply
            to every subsequent SSO sign-in. Existing sessions are unaffected until the user
            signs in again.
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
                      <Badge variant="default" className="mr-2">Override active</Badge>
                      {data.updatedAt && `updated ${new Date(data.updatedAt).toLocaleString()}`}
                      {data.updatedBy && ` by ${data.updatedBy}`}
                    </span>
                  ) : (
                    <span data-testid="badge-status-default">
                      <Badge variant="outline" className="mr-2">Env-only</Badge>
                      No DB override saved. Falling back to <code>OIDC_ROLE_MAP_*</code> /{" "}
                      <code>SAML_ROLE_MAP_*</code>.
                    </span>
                  )}
                </AlertDescription>
              </Alert>

              <div className="space-y-2">
                <Label htmlFor="map">Mapping (one per line, GROUP=role)</Label>
                <Textarea
                  id="map"
                  data-testid="textarea-mapping"
                  value={mapText}
                  onChange={(e) => setMapText(e.target.value)}
                  rows={8}
                  placeholder={"vizshift-admins=admin\nvizshift-analysts=analyst"}
                  className="font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Role must be one of <code>admin</code>, <code>analyst</code>, or{" "}
                  <code>viewer</code>. Lines without a valid role are silently dropped on save.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="default-role">Default role (when no group matches)</Label>
                <Select
                  value={defaultRole === "" ? "__env__" : defaultRole}
                  onValueChange={(v) => setDefaultRole(v === "__env__" ? "" : (v as Role))}
                >
                  <SelectTrigger id="default-role" data-testid="select-default-role" className="w-64">
                    <SelectValue placeholder="(env default)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__env__">(env default)</SelectItem>
                    <SelectItem value="admin">admin</SelectItem>
                    <SelectItem value="analyst">analyst</SelectItem>
                    <SelectItem value="viewer">viewer</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Active merged default: <Badge variant="outline">{merged?.defaultRole ?? "viewer"}</Badge>
                </p>
              </div>

              {envOnlyKeys.length > 0 && (
                <Alert>
                  <Info className="h-4 w-4" />
                  <AlertTitle>{envOnlyKeys.length} env-only group(s) currently in effect</AlertTitle>
                  <AlertDescription>
                    These come from <code>OIDC_ROLE_MAP_*</code> / <code>SAML_ROLE_MAP_*</code>{" "}
                    and are NOT shown in the override above. They still resolve unless you add
                    a key with the same name above.
                    <ul className="mt-2 list-disc pl-5 text-xs">
                      {envOnlyKeys.slice(0, 12).map((k) => (
                        <li key={k}>
                          <code>{k}</code> = {merged?.sources.env[k]}
                        </li>
                      ))}
                      {envOnlyKeys.length > 12 && <li>… {envOnlyKeys.length - 12} more</li>}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex gap-2">
                <Button
                  onClick={() => save.mutate()}
                  disabled={save.isPending}
                  data-testid="button-save-mapping"
                >
                  <Save className="mr-2 h-4 w-4" />
                  {save.isPending ? "Saving…" : "Save"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (window.confirm("Drop the DB override and revert to env-only mapping?")) {
                      clear.mutate();
                    }
                  }}
                  disabled={clear.isPending || !data?.configured}
                  data-testid="button-clear-mapping"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Revert to env-only
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {merged && <EffectivePermissionsTool merged={merged} />}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-5 w-5" /> Change history
          </CardTitle>
          <CardDescription>
            Every save / clear is recorded as <code>group_role_mapping_changed</code> in the
            tamper-evident audit log. Click a row to see the structured diff.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {history?.history && history.history.length > 0 ? (
            <ul className="space-y-2" data-testid="list-history">
              {history.history.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                  data-testid={`history-row-${row.id}`}
                >
                  <div>
                    <div className="font-medium">
                      {row.username ?? "(unknown)"}{" "}
                      <Badge variant="outline" className="ml-2">{row.details?.op ?? "?"}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(row.createdAt).toLocaleString()}
                      {row.ipAddress && ` · ${row.ipAddress}`}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDiffOpen(row)}
                    data-testid={`button-view-diff-${row.id}`}
                  >
                    View diff
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="text-history-empty">
              No edits yet.
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={diffOpen !== null} onOpenChange={(o) => !o && setDiffOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mapping change diff</DialogTitle>
            <DialogDescription>
              {diffOpen && (
                <>
                  By {diffOpen.username ?? "(unknown)"} on{" "}
                  {new Date(diffOpen.createdAt).toLocaleString()}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {diffOpen?.details?.diff && <DiffPanel diff={diffOpen.details.diff} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
