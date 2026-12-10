/**
 * Task #77 — Admin UI for ABAC scope override.
 *
 * SSO claims drive scope on every login, but security needs a manual
 * break-glass to grant or revoke department / data-class access for a
 * named user without round-tripping through the IdP. This page is that
 * break-glass. Every save POSTs to `PATCH /api/admin/users/:id/scope`
 * which emits a `user_scope_updated` audit row.
 *
 * `null` allowlist (rendered as "Unrestricted") = admin-equivalent on
 * that axis. Empty array = explicit deny-all (rendered "Deny all").
 */
import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ShieldCheck, Save, AlertTriangle } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type DataClass = "deidentified" | "limited_dataset" | "phi";

interface UserScopeRow {
  id: string;
  username: string;
  email: string | null;
  role: string;
  department: string | null;
  departmentAllowlist: string[] | null;
  dataClassAllowlist: DataClass[] | null;
}

const ALL_DATA_CLASSES: DataClass[] = ["deidentified", "limited_dataset", "phi"];

function ScopeEditor({ user }: { user: UserScopeRow }) {
  const { toast } = useToast();
  const [deptUnrestricted, setDeptUnrestricted] = useState(
    user.departmentAllowlist === null,
  );
  const [deptText, setDeptText] = useState(
    (user.departmentAllowlist ?? []).join(", "),
  );
  const [dcUnrestricted, setDcUnrestricted] = useState(
    user.dataClassAllowlist === null,
  );
  const [dcSet, setDcSet] = useState<Set<DataClass>>(
    new Set(user.dataClassAllowlist ?? []),
  );

  const mutation = useMutation({
    mutationFn: async () => {
      const departmentAllowlist = deptUnrestricted
        ? null
        : deptText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      const dataClassAllowlist = dcUnrestricted ? null : Array.from(dcSet);
      return apiRequest("PATCH", `/api/admin/users/${user.id}/scope`, {
        departmentAllowlist,
        dataClassAllowlist,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users/scope"] });
      toast({ title: "Scope updated", description: `Saved scope for ${user.username}` });
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to update scope",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    },
  });

  return (
    <Card data-testid={`card-user-${user.id}`}>
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-base">
          <span data-testid={`text-username-${user.id}`}>
            {user.username}
            {user.email && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {user.email}
              </span>
            )}
          </span>
          <Badge variant={user.role === "admin" ? "default" : "outline"}>
            {user.role}
          </Badge>
        </CardTitle>
        {user.role === "admin" && (
          <CardDescription>
            Admins bypass ABAC scope checks; allowlist values are advisory only.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor={`dept-unrestricted-${user.id}`}>Departments</Label>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              Unrestricted
              <Switch
                id={`dept-unrestricted-${user.id}`}
                data-testid={`switch-dept-unrestricted-${user.id}`}
                checked={deptUnrestricted}
                onCheckedChange={setDeptUnrestricted}
              />
            </div>
          </div>
          {!deptUnrestricted && (
            <Input
              data-testid={`input-departments-${user.id}`}
              value={deptText}
              onChange={(e) => setDeptText(e.target.value)}
              placeholder="cardiology, behavioral_health (comma-separated; empty = deny all)"
            />
          )}
        </div>
        <Separator />
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor={`dc-unrestricted-${user.id}`}>Data classes</Label>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              Unrestricted
              <Switch
                id={`dc-unrestricted-${user.id}`}
                data-testid={`switch-dc-unrestricted-${user.id}`}
                checked={dcUnrestricted}
                onCheckedChange={setDcUnrestricted}
              />
            </div>
          </div>
          {!dcUnrestricted && (
            <div className="flex flex-wrap gap-2">
              {ALL_DATA_CLASSES.map((dc) => {
                const active = dcSet.has(dc);
                return (
                  <Button
                    key={dc}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    data-testid={`button-dc-${dc}-${user.id}`}
                    onClick={() => {
                      const next = new Set(dcSet);
                      if (active) next.delete(dc);
                      else next.add(dc);
                      setDcSet(next);
                    }}
                  >
                    {dc}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
        <Button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
          data-testid={`button-save-${user.id}`}
        >
          <Save className="mr-2 h-4 w-4" />
          {mutation.isPending ? "Saving..." : "Save scope"}
        </Button>
      </CardContent>
    </Card>
  );
}

export default function UserScopeAdmin() {
  const { data, isLoading, error } = useQuery<UserScopeRow[]>({
    queryKey: ["/api/admin/users/scope"],
  });

  const sorted = useMemo(
    () => (data ?? []).slice().sort((a, b) => a.username.localeCompare(b.username)),
    [data],
  );

  return (
    <div className="container mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex items-center gap-3">
        <ShieldCheck className="h-7 w-7 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold">User scope (ABAC)</h1>
          <p className="text-sm text-muted-foreground">
            Override SSO-derived department / data-class allowlists. Every change is audited.
          </p>
        </div>
      </div>

      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>SSO is authoritative</AlertTitle>
        <AlertDescription>
          On the next IdP sign-in, claim values overwrite anything set here. Use for break-glass
          access only.
        </AlertDescription>
      </Alert>

      {isLoading && <Skeleton className="h-48 w-full" />}
      {error && (
        <Alert variant="destructive" data-testid="alert-error">
          <AlertDescription>
            Failed to load users: {error instanceof Error ? error.message : String(error)}
          </AlertDescription>
        </Alert>
      )}
      {!isLoading && sorted.length === 0 && (
        <p className="text-sm text-muted-foreground">No users found.</p>
      )}
      <div className="space-y-4">
        {sorted.map((u) => (
          <ScopeEditor key={u.id} user={u} />
        ))}
      </div>
    </div>
  );
}
