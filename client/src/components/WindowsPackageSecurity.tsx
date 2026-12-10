import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import {
  WINDOWS_SECURITY_REFRESH_PATH,
  type WindowsDownloadInfo,
  type WindowsSecurityCounts,
  type WindowsSecurityInfo,
} from "@shared/windowsRelease";

function SecurityCounts({ label, counts }: { label: string; counts: WindowsSecurityCounts | null }) {
  return (
    <p className="text-xs text-muted-foreground">
      <strong>{label}:</strong>{" "}
      {counts
        ? `${counts.total} ${counts.total === 1 ? "advisory" : "advisories"} (${counts.critical} critical, ${counts.high} high, ${counts.moderate} moderate, ${counts.low} low, ${counts.info} informational)`
        : "No completed registry check"}
    </p>
  );
}

function safeAdvisoryUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function WindowsPackageSecurity({ info, isAdmin }: { info: WindowsDownloadInfo | undefined; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const security = info?.security;
  const status = security?.status ?? "unavailable";
  const statusText: Record<WindowsSecurityInfo["status"], string> = {
    unavailable: "Security check unavailable",
    not_checked: "Security check not yet completed",
    clean: "Package security check clean",
    affected: "Package affected by advisories",
    failed: "Security check failed",
    stale: "Security check expired",
  };
  const cooldown = security?.nextCheckAllowedAt
    ? new Date(security.nextCheckAllowedAt).getTime() > Date.now()
    : false;
  const canRecheck = Boolean(isAdmin && info?.verifiedOnWindows && security?.identity);
  const refresh = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", WINDOWS_SECURITY_REFRESH_PATH);
      return response.json() as Promise<WindowsDownloadInfo>;
    },
    onSuccess: async (updated) => {
      const queryKey = ["/api/download/windows-info"];
      // Cancel older in-flight GETs before storing the POST's authoritative response.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, updated);
      await queryClient.invalidateQueries({ queryKey, refetchType: "active" });
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Security recheck failed"),
  });

  return (
    <Card data-testid="card-windows-security">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          {status === "clean" && info?.available ? <ShieldCheck className="h-5 w-5 text-green-600" /> : <AlertTriangle className="h-5 w-5 text-amber-600" />}
          Windows package security
        </CardTitle>
        <CardDescription>
          Security evidence is for the downloadable Windows ZIP, not an audit of your installed workspace.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div data-testid="text-windows-security-status" className="font-medium">{statusText[status]}</div>
        {security && (
          <>
            <p className="text-muted-foreground">{security.message}</p>
            {info?.verifiedOnWindows && !security.identity && (
              <p className="text-amber-700 dark:text-amber-400" data-testid="text-windows-invalid-inventory">
                The package inventory is missing or invalid. It must be repaired through approved Windows build evidence before a security recheck.
              </p>
            )}
            <div className="space-y-1">
              <SecurityCounts label="Full package lock" counts={security.full} />
              <SecurityCounts label="Installed production dependencies" counts={security.production} />
            </div>
            <p className="text-xs text-muted-foreground">
              {security.checkedAt
                ? `Last completed check: ${new Date(security.checkedAt).toLocaleString()}${security.expiresAt ? `; valid until ${new Date(security.expiresAt).toLocaleString()}` : ""}.`
                : "No completed security check recorded."}
              {security.attemptedAt && ` Last attempted: ${new Date(security.attemptedAt).toLocaleString()}.`}
            </p>
            {security.identity && (
              <details className="text-xs" data-testid="details-windows-hashes">
                <summary className="cursor-pointer">Package integrity hashes</summary>
                <div className="mt-2 space-y-1 break-all font-mono">
                  <p>ZIP SHA-256: {security.identity.zipSha256}</p>
                  <p>Package lock SHA-256: {security.identity.packageLockSha256}</p>
                </div>
              </details>
            )}
            {security.findings.length > 0 && (
              <details className="text-xs" data-testid="details-windows-findings">
                <summary className="cursor-pointer">Public advisory details ({security.findings.length})</summary>
                <ul className="mt-2 space-y-1 list-disc pl-4">
                  {security.findings.slice(0, 40).map((finding, index) => {
                    const url = safeAdvisoryUrl(finding.url);
                    return (
                      <li key={`${finding.scope}-${finding.advisoryId}-${finding.packageName}-${index}`}>
                        {finding.packageName} — {finding.severity} — {finding.scope === "production" ? "installed production" : "full package lock"} —{" "}
                        {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="underline">{finding.advisoryId}</a> : finding.advisoryId}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </>
        )}
        {canRecheck && (
          <div className="space-y-1">
            <Button
              variant="outline"
              size="sm"
              disabled={refresh.isPending || cooldown}
              onClick={() => { setError(null); refresh.mutate(); }}
              data-testid="button-windows-security-recheck"
            >
              {refresh.isPending ? "Rechecking package security…" : "Recheck package security"}
            </Button>
            {cooldown && <p className="text-xs text-muted-foreground" data-testid="text-windows-security-cooldown">
              Recheck available after {new Date(security!.nextCheckAllowedAt!).toLocaleString()}.
            </p>}
            {error && <p role="alert" className="text-sm text-destructive" data-testid="text-windows-security-error">{error}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}