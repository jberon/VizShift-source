/**
 * Data Connections readiness view (Task #399).
 *
 * One page answering "are the data connections actually ready?" before a
 * cutover: coverage rollup ("12 of 14 signed in"), the honest per-upstream
 * state in the shared five-word vocabulary (Task #413: Signed in /
 * Reachable only / Failed / Not supported), a one-click sweep (same engine
 * as the registry Validate button and the nightly drift job), and the
 * exportable evidence pack (CSV/PDF, including the gateway prerequisites
 * checklist).
 *
 * Honesty rules mirrored from the server: `verified` only ever comes from
 * a real credentialed sign-in — a TCP-only or file-access success renders
 * as "Reachable only", never as a green "Signed in". Labels come from the
 * server (`stateLabel`); this page never re-derives them.
 */
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Cable,
  FileDown,
  FileText,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from "lucide-react";

type ConnectionState = "verified" | "unverified" | "failed";

interface SweepRow {
  registryId: string;
  filenamePattern: string;
  upstreamKind: string;
  endpoint: string;
  target: string;
  state: ConnectionState;
  stateLabel: string;
  status: string;
  verification: string;
  message: string;
  durationMs: number;
}

interface SweepSummary {
  sweptAt: string;
  trigger: string;
  runBy: string | null;
  totals: { total: number; verified: number; unverified: number; failed: number };
  rows: SweepRow[];
}

const STATE_ORDER: Record<ConnectionState, number> = { failed: 0, unverified: 1, verified: 2 };

const KIND_LABELS: Record<string, string> = {
  sql_server: "SQL Server",
  fabric_warehouse: "Fabric Warehouse",
  postgres: "PostgreSQL",
  mysql: "MySQL",
  oracle: "Oracle",
  odbc: "ODBC",
  parquet: "Parquet",
  csv: "CSV",
};

function sweepAgeDays(sweptAt: string): number | null {
  const t = Date.parse(sweptAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
}

function StateBadge({ row }: { row: SweepRow }) {
  if (row.state === "verified") {
    return (
      <Badge
        variant="outline"
        className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400 gap-1"
        data-testid={`badge-state-${row.registryId}`}
      >
        <ShieldCheck className="h-3 w-3" />
        {row.stateLabel}
      </Badge>
    );
  }
  if (row.state === "unverified") {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/40 text-amber-600 dark:text-amber-400 gap-1"
        data-testid={`badge-state-${row.registryId}`}
      >
        <ShieldQuestion className="h-3 w-3" />
        {row.stateLabel}
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" className="gap-1" data-testid={`badge-state-${row.registryId}`}>
      <ShieldAlert className="h-3 w-3" />
      {row.stateLabel}
    </Badge>
  );
}

async function downloadEvidence(ext: "csv" | "pdf", onError: (msg: string) => void) {
  try {
    const res = await fetch(`/api/admin/connection-readiness/evidence.${ext}`, {
      credentials: "include",
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      try {
        const body = await res.json();
        if (body?.error) msg = body.error;
      } catch {
        /* non-JSON error body */
      }
      onError(msg);
      return;
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const name =
      /filename="([^"]+)"/.exec(disposition)?.[1] ?? `connection-evidence.${ext}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    onError((e as Error).message);
  }
}

export default function ConnectionReadiness() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ sweep: SweepSummary | null }>({
    queryKey: ["/api/admin/connection-readiness"],
  });

  // Defensive: test harnesses (and older cached shapes) may hand back a
  // non-object here; treat anything unexpected as "no sweep yet".
  const sweep: SweepSummary | null =
    data && typeof data === "object" && !Array.isArray(data) && data.sweep
      ? data.sweep
      : null;

  const sweepMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/connection-readiness/sweep", {});
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/connection-readiness"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      toast({ description: "Sweep complete — snapshot updated." });
    },
    onError: (e: Error) => {
      toast({ description: `Sweep failed: ${e.message}`, variant: "destructive" });
    },
  });

  const rows = sweep
    ? [...sweep.rows].sort(
        (a, b) =>
          STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
          a.filenamePattern.localeCompare(b.filenamePattern),
      )
    : [];
  const age = sweep ? sweepAgeDays(sweep.sweptAt) : null;
  const stale = age !== null && age > 7;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12" data-testid="loading-connections">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6" data-testid="page-connection-readiness">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <Cable className="h-6 w-6" />
            Data Connections
          </h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
            One-click readiness sweep across every mapped upstream — honest per-connection
            states, and an exportable evidence pack for the cutover meeting. Manage mappings
            and stored sign-ins in the{" "}
            <Link href="/admin/qvd-registry" className="underline" data-testid="link-registry">
              QVD Source Registry
            </Link>
            .
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => sweepMut.mutate()}
            disabled={sweepMut.isPending}
            data-testid="button-run-sweep"
          >
            {sweepMut.isPending ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {sweepMut.isPending ? "Sweeping…" : "Run sweep"}
          </Button>
          <Button
            variant="outline"
            disabled={!sweep}
            onClick={() =>
              downloadEvidence("csv", (msg) =>
                toast({ description: `CSV export failed: ${msg}`, variant: "destructive" }),
              )
            }
            data-testid="button-export-csv"
          >
            <FileDown className="h-4 w-4 mr-2" />
            Evidence CSV
          </Button>
          <Button
            variant="outline"
            disabled={!sweep}
            onClick={() =>
              downloadEvidence("pdf", (msg) =>
                toast({ description: `PDF export failed: ${msg}`, variant: "destructive" }),
              )
            }
            data-testid="button-export-pdf"
          >
            <FileText className="h-4 w-4 mr-2" />
            Evidence PDF
          </Button>
        </div>
      </div>

      {!sweep ? (
        <Alert data-testid="alert-no-sweep">
          <AlertTitle>No sweep has run yet</AlertTitle>
          <AlertDescription>
            Run a sweep to probe every registry upstream with the stored read-only sign-ins.
            The nightly drift job will keep the snapshot fresh afterwards. Evidence exports
            unlock after the first sweep.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card data-testid="stat-total">
              <CardHeader className="pb-2">
                <CardDescription>Connections</CardDescription>
                <CardTitle className="text-3xl">{sweep.totals.total}</CardTitle>
              </CardHeader>
            </Card>
            <Card data-testid="stat-verified">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" /> Signed in
                </CardDescription>
                <CardTitle className="text-3xl text-emerald-600 dark:text-emerald-400">
                  {sweep.totals.verified}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card data-testid="stat-unverified">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1">
                  <ShieldQuestion className="h-4 w-4 text-amber-500" /> Reachable only
                </CardDescription>
                <CardTitle className="text-3xl text-amber-600 dark:text-amber-400">
                  {sweep.totals.unverified}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card data-testid="stat-failed">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1">
                  <ShieldAlert className="h-4 w-4 text-red-500" /> Failed
                </CardDescription>
                <CardTitle className="text-3xl text-red-600 dark:text-red-400">
                  {sweep.totals.failed}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <div
            className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
            data-testid="text-sweep-meta"
          >
            <span>
              {sweep.totals.total === 0
                ? "Registry is empty — map upstreams in the registry, then re-run the sweep."
                : `${sweep.totals.verified} of ${sweep.totals.total} connections signed in.`}
            </span>
            <span>
              Last swept {new Date(sweep.sweptAt).toLocaleString()} ({sweep.trigger}
              {sweep.runBy ? ` by ${sweep.runBy}` : ""})
            </span>
            {stale && (
              <Badge
                variant="outline"
                className="border-amber-500/40 text-amber-600 dark:text-amber-400"
                data-testid="badge-stale"
              >
                {age}d old — re-run recommended
              </Badge>
            )}
          </div>

          {sweep.totals.total > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Per-connection results</CardTitle>
                <CardDescription>
                  Failures first. “Reachable only” upgrades to a green “Signed in” once a
                  read-only probe credential is stored for that upstream.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pattern</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Endpoint</TableHead>
                      <TableHead>Target</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead className="hidden lg:table-cell">Detail</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.registryId} data-testid={`row-connection-${r.registryId}`}>
                        <TableCell className="font-mono text-xs">{r.filenamePattern}</TableCell>
                        <TableCell>{KIND_LABELS[r.upstreamKind] ?? r.upstreamKind}</TableCell>
                        <TableCell className="font-mono text-xs max-w-[220px] truncate" title={r.endpoint}>
                          {r.endpoint}
                        </TableCell>
                        <TableCell className="font-mono text-xs max-w-[180px] truncate" title={r.target}>
                          {r.target || "—"}
                        </TableCell>
                        <TableCell>
                          <StateBadge row={r} />
                        </TableCell>
                        <TableCell
                          className="hidden lg:table-cell text-xs text-muted-foreground max-w-[340px] truncate"
                          title={r.message}
                        >
                          {r.message}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          <p className="text-xs text-muted-foreground max-w-3xl" data-testid="text-honesty-note">
            “Signed in” means this app authenticated with the stored read-only probe credential
            and confirmed the target — it is the only green. “Reachable only” means something
            answered but sign-in was not verified (TCP-only, or a file readable from the app
            server’s filesystem view) — Power BI refresh still uses the credentials configured
            in the Power BI service or on the gateway. Details here are export-safe summaries;
            full driver messages stay on the registry rows. This signal is advisory on the
            Go-Live checklist and never blocks cutover.
          </p>
        </>
      )}
    </div>
  );
}
