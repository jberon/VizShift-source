import { useState, useRef, useMemo, useEffect, Fragment } from "react";
import { Link } from "wouter";
import { ArrowRightLeft } from "lucide-react";
import {
  RetargetDialog,
  SQL_ENDPOINT_KINDS,
  type ProbeCredentialImpact,
} from "@/components/RetargetDialog";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { MOVEMENT_SUMMARY_API_PATH } from "@shared/movementSummary";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { Trash2, Pencil, Plus, Check, X, Lightbulb, Upload, Download, Cloud, KeyRound, ShieldCheck, Lock, ChevronDown, ChevronRight, Activity, AlertTriangle, ListChecks, ClipboardCopy, ArrowLeft } from "lucide-react";
import { PreflightDialog } from "@/components/PreflightDialog";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  Legend,
  CartesianGrid,
} from "recharts";
import { Checkbox } from "@/components/ui/checkbox";
import type {
  QvdRegistryEntry,
  QvdRegistryProbeHistoryEntry,
  QvdRegistryRebindSuggestion,
  QvdRegistrySuggestion,
  QvdUpstreamConfig,
  QvdUpstreamKind,
} from "@shared/schema";
import {
  classifyConnectionStatus,
  type ConnectionStatusDisplay,
} from "@shared/connectionStatus";
import {
  ConnectionStatusBadge,
  probeHistoryDotClass,
} from "@/components/ConnectionStatusBadge";
import { fingerprintForEntry } from "@/lib/probeFingerprint";
import { matchPattern } from "@shared/qvdPatternMatch";
import {
  FABRIC_AUTH_MODES,
  FABRIC_AUTH_MODE_HELP,
  FABRIC_AUTH_MODE_LABELS,
  classifyCertificateExpiry,
  type FabricAuthMode,
} from "@shared/fabricProbeAuth";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import {
  kindDeploymentInfo,
  kindSetupPrereqs,
  renderConnectionTicketText,
} from "@shared/deploymentManifest";

/**
 * Task #405 — tab deep links. Supply-chain "Map" links (and anything else)
 * can open a specific tab via ?tab=<value>; unknown/absent values land on
 * Mappings, exactly as before. One-shot read on mount, same convention as
 * Calculators/Planning/etc.
 *
 * Task #410 — the reverse direction: tab clicks write ?tab=<value> back
 * into the address bar (syncTabToUrl, replaceState) so the URL an admin
 * copies always points at the tab they're looking at.
 */
const REGISTRY_TAB_VALUES = ["mappings", "suggestions", "health", "bulk", "probe-creds"] as const;

export function initialRegistryTab(search: string = window.location.search): string {
  const t = new URLSearchParams(search).get("tab");
  return (REGISTRY_TAB_VALUES as readonly string[]).includes(t ?? "") ? (t as string) : "mappings";
}

interface AcceptOverrides {
  filenamePattern?: string;
  upstreamKind?: QvdUpstreamKind;
  upstreamConfig?: QvdUpstreamConfig;
  notes?: string | null;
}

/**
 * Per-row expandable probe-history timeline (Task #44).
 *
 * Lazy: only fetches when the row is expanded. Renders the last N
 * probes as a compact horizontal sparkline of colored dots (oldest →
 * newest, left → right) so a flapping share visually pops as a striped
 * red/green bar, while a permanent breakage shows as a solid red bar.
 * Each dot has a hover tooltip with status / message / "checked X ago"
 * so admins can drill into specifics without leaving the table.
 */
/**
 * Task #58 — per-row rebind suggestions trigger.
 *
 * Reads from the page-level `/rebind-suggestions` query (one fetch
 * for the whole registry) so each row only renders if the drift
 * detector has proposed candidates for it. Opens a dialog with
 * Accept / Dismiss buttons per candidate.
 */
function RebindSuggestionsCell({ registryId }: { registryId: string }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const { data } = useQuery<{ suggestions: QvdRegistryRebindSuggestion[] }>({
    queryKey: ["/api/admin/qvd-registry/rebind-suggestions"],
  });
  const mine = (data?.suggestions ?? []).filter((s) => s.registryId === registryId);
  const acceptMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest("POST", `/api/admin/qvd-registry/rebind-suggestions/${id}/accept`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/rebind-suggestions"],
      });
      toast({ title: "Rebind accepted", description: "Mapping updated." });
      setOpen(false);
    },
    onError: (e: Error) => toast({ title: "Accept failed", description: e.message, variant: "destructive" }),
  });
  const dismissMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest("POST", `/api/admin/qvd-registry/rebind-suggestions/${id}/dismiss`),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/rebind-suggestions"],
      });
    },
    onError: (e: Error) => toast({ title: "Dismiss failed", description: e.message, variant: "destructive" }),
  });
  if (mine.length === 0) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="text-amber-600 border-amber-300"
          data-testid={`button-rebind-${registryId}`}
          title="Auto-rebind suggestions available"
        >
          <Lightbulb className="w-4 h-4 mr-1" />
          {mine.length}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Auto-rebind suggestions</DialogTitle>
          <DialogDescription>
            The upstream table no longer exists. These candidates were
            found on the same server with similar names — accepting one
            updates this mapping in place.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {mine.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between rounded border p-3"
              data-testid={`rebind-card-${s.id}`}
            >
              <div className="text-sm">
                <div className="font-mono">
                  {s.candidateSchema ? `${s.candidateSchema}.` : ""}
                  {s.candidateTable}
                </div>
                <div className="text-xs text-muted-foreground">
                  <Badge variant="secondary" className="mr-2" data-testid={`rebind-confidence-${s.id}`}>
                    {s.confidence}
                  </Badge>
                  score {s.score}{s.reason ? ` · ${s.reason}` : ""}
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => acceptMut.mutate(s.id)}
                  disabled={acceptMut.isPending || dismissMut.isPending}
                  data-testid={`button-rebind-accept-${s.id}`}
                >
                  <Check className="w-4 h-4 mr-1" /> Accept
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => dismissMut.mutate(s.id)}
                  disabled={acceptMut.isPending || dismissMut.isPending}
                  data-testid={`button-rebind-dismiss-${s.id}`}
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

type ProbeHistoryRow = QvdRegistryProbeHistoryEntry & {
  /** Task #413: server-computed five-word display for this probe. */
  display?: ConnectionStatusDisplay;
};

function ProbeHistoryTimeline({ registryId }: { registryId: string }) {
  const { data, isLoading } = useQuery<{ history: ProbeHistoryRow[] }>({
    queryKey: ["/api/admin/qvd-registry", registryId, "history"],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/admin/qvd-registry/${registryId}/history?limit=30`,
      );
      return res.json();
    },
  });
  if (isLoading) {
    return <div className="text-xs text-muted-foreground">Loading history…</div>;
  }
  const history = data?.history ?? [];
  if (history.length === 0) {
    return (
      <div className="text-xs text-muted-foreground" data-testid={`history-empty-${registryId}`}>
        No probe history yet. Drift detector runs nightly; the first nightly probe will populate this.
      </div>
    );
  }
  // API returns newest-first; reverse for left-to-right time order.
  const ordered = [...history].reverse();
  // Task #413: dot styling comes from the shared severity mapping —
  // solid green ONLY for verified sign-ins; a hollow amber ring for
  // reachable-only so the two are distinct even at sparkline size.
  const latest = ordered[ordered.length - 1];
  const latestLabel =
    latest.display?.label ?? `${latest.status}${latest.verification ? ` (${latest.verification})` : ""}`;
  return (
    <div className="space-y-2" data-testid={`history-${registryId}`}>
      <div className="flex items-center gap-1 flex-wrap">
        {ordered.map((h) => (
          <div
            key={h.id}
            className={`w-3 h-3 rounded-sm ${probeHistoryDotClass(h.status, h.verification)}`}
            title={`${h.display?.label ?? h.status}${h.display ? ` — ${h.display.detail}` : ""}${
              h.message ? `\n${h.message}` : ""
            }\nchecked ${formatChecked(
              new Date(h.checkedAt).toISOString(),
            )} (${h.durationMs}ms)`}
            data-testid={`history-dot-${h.id}`}
          />
        ))}
        <span className="text-xs text-muted-foreground ml-2">
          oldest → newest ({history.length} probe{history.length === 1 ? "" : "s"})
        </span>
      </div>
      <div className="text-xs text-muted-foreground" data-testid={`history-latest-${registryId}`}>
        Most recent: <span className="font-medium">{latestLabel}</span> ·{" "}
        {formatChecked(new Date(latest.checkedAt).toISOString())}
      </div>
    </div>
  );
}

/**
 * Task #48: fleet-wide drift health trend chart.
 *
 * Renders a stacked bar per time bucket (default: last 30 days, 1 day
 * per bar) of probe outcomes in the five-word vocabulary (Task #413):
 * green is ONLY verified sign-ins; reachable-only (TCP/file access
 * without a verified sign-in) is its own amber band; red merges every
 * failure mode (unreachable + table_missing + error); grey is
 * not-supported. Answers leadership's "is overall registry health
 * getting worse this month?" with one glance — and a fleet that has
 * never proven a sign-in shows 0% health, not a fabricated 100%.
 *
 * Empty buckets aren't returned by the server; we render whatever
 * comes back rather than synthesizing zero-bars (a quiet day is
 * indistinguishable from "no probes ran" in the data model, so
 * pretending we know is misleading).
 */
type HealthTrendBucket = {
  bucketStart: string;
  ok: number;
  /** Task #413: ok split by verification (signedIn + reachableOnly === ok). */
  signedIn: number;
  reachableOnly: number;
  unreachable: number;
  table_missing: number;
  error: number;
  not_supported: number;
  total: number;
};

function HealthTrendChart() {
  const [days, setDays] = useState(30);
  const { data, isLoading } = useQuery<{ trend: HealthTrendBucket[] }>({
    queryKey: ["/api/admin/qvd-registry/health-trend", days],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/admin/qvd-registry/health-trend?days=${days}`,
      );
      return res.json();
    },
  });
  const trend = data?.trend ?? [];
  // Task #413: signed-in and reachable-only are separate bands — never
  // summed. All failure modes (unreachable / table_missing / error)
  // merge into one red "Failed" band; per-row nuance lives on the
  // Mappings tab. Legacy buckets from servers without the split are
  // floored to reachable-only (never fabricated up to signed-in).
  const chartData = trend.map((b) => ({
    bucket: new Date(b.bucketStart).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
    signedIn: b.signedIn ?? 0,
    reachableOnly: b.reachableOnly ?? b.ok ?? 0,
    failed: b.unreachable + b.table_missing + b.error,
    skipped: b.not_supported,
  }));
  const totals = trend.reduce(
    (acc, b) => {
      acc.signedIn += b.signedIn ?? 0;
      acc.reachableOnly += b.reachableOnly ?? b.ok ?? 0;
      acc.failed += b.unreachable + b.table_missing + b.error;
      acc.skipped += b.not_supported;
      acc.total += b.total;
      return acc;
    },
    { signedIn: 0, reachableOnly: 0, failed: 0, skipped: 0, total: 0 },
  );
  // Single fleet-health number: % of probes in the window with a
  // VERIFIED sign-in (Task #413 — reachable-only no longer counts as
  // healthy; a TCP connect proves nothing about credentials). Rounded
  // to 1 decimal so a 99.7% week doesn't optimistically round up to
  // 100. Excludes `not_supported` from the denominator — those are
  // intentionally-skipped rows (ODBC / TNS-only Oracle) and counting
  // them as "fine" or "broken" both lie.
  const denom = totals.signedIn + totals.reachableOnly + totals.failed;
  const healthPct = denom === 0 ? null : (100 * totals.signedIn) / denom;
  return (
    <Card data-testid="card-health-trend">
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>Registry health trend</CardTitle>
          <CardDescription>
            Fleet-wide drift outcomes over the last {days} days. One
            stacked bar per day. Empty days mean no probes ran (e.g.
            scheduler off, app restarting).
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="trend-days" className="text-sm">Window</Label>
          <Select
            value={String(days)}
            onValueChange={(v) => setDays(Number(v))}
          >
            <SelectTrigger
              id="trend-days"
              className="w-32"
              data-testid="select-trend-days"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">7 days</SelectItem>
              <SelectItem value="14">14 days</SelectItem>
              <SelectItem value="30">30 days</SelectItem>
              <SelectItem value="90">90 days</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-muted-foreground">Loading trend…</p>
        ) : trend.length === 0 ? (
          <Alert>
            <Activity className="w-4 h-4" />
            <AlertDescription>
              No probe history in the last {days} days. The nightly
              drift detector populates this; click "Validate registry"
              on the Mappings tab to seed the first row immediately.
            </AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <div
                className="rounded-md border p-3"
                data-testid="stat-health-pct"
              >
                <div className="text-xs text-muted-foreground">
                  Fleet health
                </div>
                <div className="text-2xl font-semibold">
                  {healthPct === null ? "—" : `${healthPct.toFixed(1)}%`}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  % signed in
                </div>
              </div>
              <div className="rounded-md border p-3" data-testid="stat-total">
                <div className="text-xs text-muted-foreground">Probes</div>
                <div className="text-2xl font-semibold">{totals.total}</div>
              </div>
              <div className="rounded-md border p-3" data-testid="stat-signed-in">
                <div className="text-xs text-muted-foreground">Signed in</div>
                <div className="text-2xl font-semibold text-green-600">
                  {totals.signedIn}
                </div>
              </div>
              <div
                className="rounded-md border p-3"
                data-testid="stat-reachable-only"
              >
                <div className="text-xs text-muted-foreground">
                  Reachable only
                </div>
                <div className="text-2xl font-semibold text-amber-600">
                  {totals.reachableOnly}
                </div>
              </div>
              <div className="rounded-md border p-3" data-testid="stat-failed">
                <div className="text-xs text-muted-foreground">Failed</div>
                <div className="text-2xl font-semibold text-red-600">
                  {totals.failed}
                </div>
              </div>
              <div
                className="rounded-md border p-3"
                data-testid="stat-not-supported"
              >
                <div className="text-xs text-muted-foreground">
                  Not supported
                </div>
                <div className="text-2xl font-semibold text-muted-foreground">
                  {totals.skipped}
                </div>
              </div>
            </div>
            <div className="h-72" data-testid="chart-health-trend">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <RechartsTooltip />
                  <Legend />
                  <Bar dataKey="signedIn" stackId="s" fill="#16a34a" name="Signed in" />
                  <Bar
                    dataKey="reachableOnly"
                    stackId="s"
                    fill="#d97706"
                    name="Reachable only"
                  />
                  <Bar dataKey="failed" stackId="s" fill="#dc2626" name="Failed" />
                  <Bar dataKey="skipped" stackId="s" fill="#9ca3af" name="Not supported" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function formatChecked(iso: string): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return iso;
  const diffMs = Date.now() - t;
  const mins = Math.round(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/**
 * Task #433 — certificate expiry on the credential row. Certificate-mode
 * Fabric credentials stop signing in the moment their cert's notAfter
 * passes; this renders the date (always, for cert rows with a known
 * expiry) plus a warning badge inside the shared ~30-day window and a
 * destructive badge once past. Threshold lives in the shared
 * classifier so client and server can never disagree. When the expiry
 * is unknown (legacy rows whose stored PEM can't be parsed at list
 * time) it never fabricates a date — but it doesn't stay silent either
 * (Task #436): silence is indistinguishable from "everything fine"
 * while expiry warnings are quietly off for that row, so a muted
 * re-save hint points the admin at the fix.
 */
function CertificateExpiryIndicator({
  notAfter,
  fingerprint,
}: {
  notAfter: string | null | undefined;
  fingerprint: string;
}) {
  const expiry = classifyCertificateExpiry(notAfter);
  if (!notAfter || !expiry) {
    // Muted hint, not an alarm — the credential may still sign in fine;
    // only the warning coverage is missing. Every new save validates the
    // certificate, so re-saving moves the row onto the warned path.
    return (
      <span
        className="ml-2 text-[10px] text-muted-foreground"
        title="The stored certificate's expiry can't be read, so expiry warnings are off for this credential. Re-save it (new saves validate the certificate) to enable them."
        data-testid={`text-cert-expiry-unknown-${fingerprint}`}
      >
        expiry unknown — re-save this credential to enable expiry warnings
      </span>
    );
  }
  const dateText = new Date(notAfter).toLocaleDateString();
  if (expiry.state === "expired") {
    return (
      <Badge
        variant="destructive"
        className="ml-2"
        title={`This certificate expired on ${dateText} — Entra sign-ins fail with an AADSTS error until a renewed certificate is saved here.`}
        data-testid={`badge-cert-expired-${fingerprint}`}
      >
        <AlertTriangle className="w-3 h-3 mr-1" />
        cert expired {dateText}
      </Badge>
    );
  }
  if (expiry.state === "expiring_soon") {
    return (
      <Badge
        variant="outline"
        className="ml-2 border-amber-500 text-amber-600 dark:border-amber-400 dark:text-amber-400"
        title={`This certificate expires on ${dateText} — renew the app registration's certificate and re-save this credential before then, or sign-ins start failing.`}
        data-testid={`badge-cert-expiring-${fingerprint}`}
      >
        <AlertTriangle className="w-3 h-3 mr-1" />
        cert expires {expiry.daysRemaining === 0 ? "today" : `in ${expiry.daysRemaining}d`}
      </Badge>
    );
  }
  return (
    <span
      className="ml-2 text-[10px] text-muted-foreground whitespace-nowrap"
      title={`Certificate valid until ${dateText}`}
      data-testid={`text-cert-expiry-${fingerprint}`}
    >
      cert expires {dateText}
    </span>
  );
}

const KIND_OPTIONS: QvdUpstreamKind[] = [
  "sql_server",
  "fabric_warehouse",
  "postgres",
  "mysql",
  "oracle",
  "odbc",
  "parquet",
  "csv",
  "rest",
];

/** Human labels for the kind dropdown — values stay the raw enum strings. */
const KIND_LABELS: Record<QvdUpstreamKind, string> = {
  sql_server: "SQL Server",
  fabric_warehouse: "Fabric Warehouse (T-SQL endpoint)",
  postgres: "PostgreSQL",
  mysql: "MySQL",
  oracle: "Oracle",
  odbc: "ODBC",
  parquet: "Parquet file",
  csv: "CSV file",
  rest: "REST / Web API (GET)",
};

export type FormState = {
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  server: string;
  database: string;
  schema: string;
  table: string;
  query: string;
  dsn: string;
  filePath: string;
  tnsName: string;
  serviceName: string;
  // Task #468 — REST endpoint URL and comma-separated header NAMES
  // (parsed into an array on submit; values are never collected here).
  url: string;
  headerNames: string;
  notes: string;
  // Task #417 — optional origin pins (composite identity). Two mappings
  // may share a filename pattern when their pins differ; a pin also makes
  // the mapping bind ONLY to references whose evidence matches it.
  sourceDirPath: string;
  contentSha256: string;
};

export const EMPTY_FORM: FormState = {
  filenamePattern: "",
  upstreamKind: "sql_server",
  server: "",
  database: "",
  schema: "",
  table: "",
  query: "",
  dsn: "",
  filePath: "",
  tnsName: "",
  serviceName: "",
  url: "",
  headerNames: "",
  notes: "",
  sourceDirPath: "",
  contentSha256: "",
};

// ─── Task #415: guided create — defaults, prereqs, field visibility ──────

/** Conventional default schema for a kind ("" when the kind has none). */
export function defaultSchemaForKind(kind: QvdUpstreamKind): string {
  return kindDeploymentInfo(kind)?.defaultSchema ?? "";
}

/**
 * Kind switch with a TRACKED schema default. `tracked` means the schema
 * field is still under automatic control: a fresh create where the admin
 * has never edited it — the caller owns that flag (an explicit touched
 * bit, NOT a value comparison: an admin who deliberately types "dbo" or
 * deliberately clears the field has spoken, even though the value looks
 * like a default). While tracked, schema follows the new kind's
 * convention; once touched — or in edit / accept-suggestion flows —
 * nothing is ever rewritten.
 */
export function nextFormForKindChange(
  prev: FormState,
  kind: QvdUpstreamKind,
  tracked: boolean,
): FormState {
  const next = { ...prev, upstreamKind: kind };
  if (tracked) {
    next.schema = defaultSchemaForKind(kind);
  }
  return next;
}

/** Kinds whose config uses server+database (+schema except MySQL). */
const DB_ENDPOINT_KINDS: QvdUpstreamKind[] = [
  "sql_server",
  "fabric_warehouse",
  "postgres",
  "mysql",
];

/**
 * Which upstream fields the form shows for a kind — everything else is
 * noise the admin shouldn't have to decide about. A field with a non-empty
 * value is ALWAYS shown (legacy/edited rows keep full fidelity: a stale
 * hidden value could otherwise be submitted invisibly or become
 * unclearable).
 */
export function visibleUpstreamFields(kind: QvdUpstreamKind, f: FormState) {
  const isDb = DB_ENDPOINT_KINDS.includes(kind);
  const isFile = kind === "parquet" || kind === "csv";
  return {
    server: isDb || kind === "oracle" || f.server !== "",
    database: isDb || f.database !== "",
    schema:
      (isDb && kind !== "mysql") || kind === "oracle" || f.schema !== "",
    table: (isDb || kind === "oracle") || f.table !== "",
    dsn: kind === "odbc" || f.dsn !== "",
    tns: kind === "oracle" || f.tnsName !== "",
    service: kind === "oracle" || f.serviceName !== "",
    filePath: isFile || f.filePath !== "",
    // Task #468 — REST endpoint URL + header names. Same rule as every
    // other field: a non-empty value stays visible on any kind.
    url: kind === "rest" || f.url !== "",
    headers: kind === "rest" || f.headerNames !== "",
    // The query override is meaningless against an HTTP endpoint — hide
    // it for rest (unless a value must stay clearable).
    query: kind !== "rest" || f.query !== "",
  };
}

/** One-line gateway consequence of the chosen kind (prereq step). */
export function kindGatewayLine(kind: QvdUpstreamKind): string {
  // rest first: the generic "depends" wording below is file-share
  // specific and would mislead for an HTTP endpoint.
  if (kind === "rest")
    return "Public (internet-reachable) APIs refresh without a gateway; intranet-only APIs need a gateway machine that can reach the endpoint.";
  const gw = kindDeploymentInfo(kind)?.gateway;
  if (gw === "required")
    return "Refresh runs through the on-premises data gateway — a gateway machine that can reach this server is part of the setup.";
  if (gw === "not_required")
    return "Cloud endpoint — no on-premises gateway involved.";
  return "A gateway is needed only when the file lives on an on-prem share.";
}

/** Per-kind one-line hint under the Server input (fabric has its own). */
const SERVER_HINT_BY_KIND: Partial<Record<QvdUpstreamKind, string>> = {
  sql_server:
    "Host, host,port or HOST\\INSTANCE — port defaults to 1433 when omitted.",
  postgres: "Host or host:port — port defaults to 5432 when omitted.",
  mysql: "Host or host:port — port defaults to 3306 when omitted.",
  oracle:
    "Easy Connect host — pair with Service name below, or use TNS name instead (not both).",
};

// Probe credential fingerprint helpers (Task #40) live in
// `@/lib/probeFingerprint` (extracted in Task #361 so RetargetDialog
// can derive the same `<kind>:<host>:<port>` credential keys).

interface ProbeCredentialSummary {
  fingerprint: string;
  kind: QvdUpstreamKind;
  host: string;
  port: number;
  user: string;
  hasDatabase: boolean;
  trustServerCertificate: boolean;
  allowPlaintext: boolean;
  /** Task #418 — Fabric sign-in mode (null/absent for other kinds). */
  authMode?: FabricAuthMode | null;
  /** Task #418 — a certificate PEM is stored (never echoed back). */
  hasCertificate?: boolean;
  /**
   * Task #433 — the stored certificate's notAfter instant (ISO).
   * Metadata extracted server-side at save; null/absent when no cert is
   * stored or a legacy PEM couldn't be parsed.
   */
  certificateNotAfter?: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  coversRegistryEntries: number;
  /**
   * Task #413: most recent persisted probe outcome among the rows this
   * credential covers — real evidence from the last Validate/drift run,
   * shown NEXT TO the coverage count (which is not a health signal).
   */
  lastProbe?: { checkedAt: string | null; display: ConnectionStatusDisplay } | null;
}

/** Registry entry as served by the list route (Task #413 adds statusDisplay). */
type RegistryEntryRow = QvdRegistryEntry & {
  statusDisplay?: ConnectionStatusDisplay;
};

type ProbeCredFormState = {
  fingerprint: string;
  user: string;
  password: string;
  database: string;
  trustServerCertificate: boolean;
  // Postgres/MySQL only — explicit opt-in to plaintext when the server
  // offers no TLS at all (probes fail closed without it).
  allowPlaintext: boolean;
  // Fabric Warehouse — Entra service principal: user/password carry the
  // app registration's client ID/secret; tenantId completes the triplet.
  tenantId: string;
  // Task #418 — Fabric sign-in mode; certificate mode stores a PEM
  // bundle (never echoed back, so edits re-paste it like a password).
  authMode: FabricAuthMode;
  certificatePem: string;
  // Task #63 — Oracle-aware probe credential UX. Operator picks one of
  // two shapes; the form derives the canonical fingerprint from the
  // Oracle-specific inputs so they never have to hand-encode
  // `oracle:tns:<name>:0`.
  oracleShape: "host" | "tns";
  oracleHost: string;
  oraclePort: string;
  oracleServiceName: string;
  oracleTnsName: string;
};

const EMPTY_PROBE_FORM: ProbeCredFormState = {
  fingerprint: "",
  user: "",
  password: "",
  database: "",
  trustServerCertificate: false,
  allowPlaintext: false,
  tenantId: "",
  authMode: "client_secret",
  certificatePem: "",
  oracleShape: "host",
  oracleHost: "",
  oraclePort: "1521",
  oracleServiceName: "",
  oracleTnsName: "",
};

function entryToForm(e: QvdRegistryEntry): FormState {
  const c = e.upstreamConfig;
  return {
    filenamePattern: e.filenamePattern,
    upstreamKind: e.upstreamKind,
    server: c.server ?? "",
    database: c.database ?? "",
    schema: c.schema ?? "",
    table: c.table ?? "",
    query: c.query ?? "",
    dsn: c.dsn ?? "",
    filePath: c.filePath ?? "",
    tnsName: c.tnsName ?? "",
    serviceName: c.serviceName ?? "",
    url: c.url ?? "",
    headerNames: (c.headerNames ?? []).join(", "),
    notes: e.notes ?? "",
    sourceDirPath: e.sourceDirPath ?? "",
    contentSha256: e.contentSha256 ?? "",
  };
}

function formToPayload(f: FormState) {
  const cfg: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries({
    server: f.server, database: f.database, schema: f.schema, table: f.table,
    query: f.query, dsn: f.dsn, filePath: f.filePath, tnsName: f.tnsName,
    serviceName: f.serviceName, url: f.url,
  })) {
    if (v.trim()) cfg[k] = v.trim();
  }
  // Task #468 — header NAMES only, comma-separated in the input. The
  // server rejects entries containing ':' or '=' so a pasted
  // "Name: value" pair can't smuggle a secret into the registry.
  const headerNames = f.headerNames.split(",").map((s) => s.trim()).filter(Boolean);
  if (headerNames.length > 0) cfg.headerNames = headerNames;
  return {
    filenamePattern: f.filenamePattern.trim(),
    upstreamKind: f.upstreamKind,
    upstreamConfig: cfg,
    notes: f.notes.trim() ? f.notes.trim() : null,
    // Task #417 — pins: null (not "") clears the pin on update; the server
    // treats null create-side as "no pin".
    sourceDirPath: f.sourceDirPath.trim() ? f.sourceDirPath.trim() : null,
    contentSha256: f.contentSha256.trim() ? f.contentSha256.trim().toLowerCase() : null,
  };
}

// ─── Task #412: QVD name-collision warnings ─────────────────────────────
// Server-computed groups (GET /api/qvd-collisions); each carries the
// registry entry ids whose pattern matches the colliding basename, so the
// mapping rows below can flag "this row may cover two different files".
interface CollisionGroup {
  basename: string;
  basenameLower: string;
  reasons: Array<"directories" | "content" | "table_names">;
  dirs: Array<{ dirPath: string; jobCount: number; pinnedEntryId?: string | null }>;
  dirsOmitted: number;
  uploads: Array<{
    jobId: string;
    jobName: string | null;
    isSampleData: boolean;
    sha256Prefix: string | null;
    /** Task #417 — full hash so "Map this origin" can prefill a pin. */
    sha256?: string | null;
    tableName: string | null;
    pinnedEntryId?: string | null;
  }>;
  uploadsOmitted: number;
  signature: string;
  dismissed: boolean;
  previouslyDismissed: boolean;
  dismissedBy: string | null;
  dismissedAt: string | null;
  dismissalNote: string | null;
  matchingRegistryEntryIds: string[];
}

function collisionReasonPhrase(g: CollisionGroup): string {
  const parts: string[] = [];
  if (g.reasons.includes("directories")) parts.push("different folders");
  if (g.reasons.includes("content")) parts.push("different contents");
  if (g.reasons.includes("table_names")) parts.push("different table names");
  return parts.join(", ");
}

export default function QvdRegistryPage() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ entries: RegistryEntryRow[] }>({
    queryKey: ["/api/admin/qvd-registry"],
  });

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [retargetEntry, setRetargetEntry] = useState<QvdRegistryEntry | null>(null);
  // Task #414 — one-click preflight ladder (DNS → TCP → TLS → sign-in → query).
  const [preflightEntry, setPreflightEntry] = useState<QvdRegistryEntry | null>(null);

  // ─── Task #412: name-collision warnings on mapping rows ──────────────
  const { data: collisionsData } = useQuery<{ collisions: CollisionGroup[] }>({
    queryKey: ["/api/qvd-collisions"],
  });
  const collisionsByEntry = useMemo(() => {
    const map = new Map<string, CollisionGroup[]>();
    for (const g of collisionsData?.collisions ?? []) {
      for (const id of g.matchingRegistryEntryIds ?? []) {
        const list = map.get(id) ?? [];
        list.push(g);
        map.set(id, list);
      }
    }
    return map;
  }, [collisionsData]);
  const [dismissCollisionTarget, setDismissCollisionTarget] = useState<CollisionGroup | null>(null);
  const [dismissCollisionNote, setDismissCollisionNote] = useState("");
  const invalidateCollisionViews = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/qvd-collisions"] });
    // Supply-chain page keys are single URL strings with query params, so
    // prefix-invalidate by predicate rather than exact key.
    queryClient.invalidateQueries({
      predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/qvd-supply-chain"),
    });
  };
  const dismissCollisionMut = useMutation({
    mutationFn: async (g: CollisionGroup) => {
      const res = await apiRequest("POST", "/api/admin/qvd-collisions/dismiss", {
        basenameLower: g.basenameLower,
        // Concurrency token: server rejects with 409 if the evidence set
        // changed since this snapshot was rendered.
        signature: g.signature,
        ...(dismissCollisionNote.trim() ? { note: dismissCollisionNote.trim() } : {}),
      });
      return res.json();
    },
    onSuccess: () => {
      invalidateCollisionViews();
      setDismissCollisionTarget(null);
      setDismissCollisionNote("");
      toast({
        title: "Warning dismissed",
        description: "It will resurface automatically if new conflicting evidence appears.",
      });
    },
    onError: (e: any) => {
      invalidateCollisionViews();
      const msg = String(e?.message ?? "Error");
      if (msg.startsWith("409")) {
        setDismissCollisionTarget(null);
        toast({
          title: "Evidence changed",
          description: "New collision evidence appeared while you had this open — review the updated warning before dismissing.",
          variant: "destructive",
        });
      } else {
        toast({ title: "Couldn't dismiss warning", description: msg, variant: "destructive" });
      }
    },
  });
  const undismissCollisionMut = useMutation({
    mutationFn: async (basenameLower: string) => {
      const res = await apiRequest(
        "DELETE",
        `/api/admin/qvd-collisions/dismiss/${encodeURIComponent(basenameLower)}`,
      );
      return res.json();
    },
    onSuccess: () => {
      invalidateCollisionViews();
      toast({ title: "Warning restored" });
    },
    onError: (e: any) =>
      toast({ title: "Couldn't restore warning", description: e?.message ?? "Error", variant: "destructive" }),
  });
  // Task #405: ?tab= deep link (one-shot on mount) + transient ?file=
  // highlight so a supply-chain "Map" click lands directly on the
  // suggestion it advertised. Task #409 adds the mapped-file counterpart:
  // ?entry= highlights the covering registry row on the Mappings tab. The
  // id comes from the server's own specificity-based lookup (the
  // supply-chain page's file.registryEntry), so the highlighted row is the
  // SAME row that lookup picked — unknown ids simply highlight nothing.
  const [activeTab, setActiveTab] = useState<string>(initialRegistryTab);
  const [highlightFile, setHighlightFile] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get("file"),
  );
  const [highlightEntry, setHighlightEntry] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get("entry"),
  );
  const scrolledToHighlightRef = useRef(false);
  useEffect(() => {
    if (!highlightFile && !highlightEntry) return;
    // Strip the params so refresh / back-nav doesn't re-trigger the
    // highlight, then let the affordance fade (same pattern as the
    // queue's ?highlight=).
    const url = new URL(window.location.href);
    url.searchParams.delete("file");
    url.searchParams.delete("entry");
    window.history.replaceState({}, "", url.pathname + (url.search ? url.search : ""));
    const timer = setTimeout(() => {
      setHighlightFile(null);
      setHighlightEntry(null);
    }, 12000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // When an admin opens the dialog from a Suggestion (Edit & Accept),
  // we capture the suggestion id here so submitting routes through the
  // accept-with-overrides endpoint instead of the plain create. That's
  // what actually clears the suggestion from the queue — the previous
  // wiring left it stuck in `pending` forever.
  const [acceptingSuggestionId, setAcceptingSuggestionId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  // Task #415: guided create — the dialog opens on a prerequisite
  // checklist (pick the kind, see who to ask / what to have ready) and
  // only then shows the fields. Edit and accept-suggestion flows skip
  // straight to the form: their facts already exist.
  const [setupStep, setSetupStep] = useState<"prereqs" | "form">("form");
  // True once the admin edits the schema field in this dialog session —
  // from then on kind switches never touch it (explicit input wins, even
  // when the typed value happens to equal a kind's convention or "").
  const [schemaTouched, setSchemaTouched] = useState(false);
  // Task #44: per-row expand state for the probe-history timeline.
  // Kept as a plain Set so toggling one row doesn't re-render the
  // entire mappings table.
  const [expandedHistory, setExpandedHistory] = useState<Set<string>>(new Set());

  // ─── Task #64: registry-driven re-queue confirmation ────────────────
  // After an admin saves a registry entry, server may report past
  // conversions whose loadScript references a QVD basename matching
  // the new pattern. We surface a confirmation dialog ("N affected
  // jobs — re-queue at low priority?") so the admin opts in
  // explicitly. Skipped when count===0.
  type AffectedJobsResponse = {
    registryId: string;
    registryPattern: string;
    count: number;
    preview: Array<{
      jobId: string;
      jobName: string;
      status: string;
      matchedQvds: string[];
      /** Task #449 — this job's QVD list is reviewer-unconfirmed (may load more QVDs than scanned). */
      inventoryUnconfirmed?: boolean;
    }>;
    cap: number;
    capRemaining: number;
    recentRequeuesByMe: number;
    /** Task #449 — unconfirmed-inventory apps OUTSIDE the affected set: the count above may undercount. */
    unconfirmedInventories?: { count: number; preview: Array<{ id: string; name: string }> };
  };
  const [affectedDialog, setAffectedDialog] = useState<AffectedJobsResponse | null>(null);

  const requeueAffectedMut = useMutation({
    mutationFn: async (registryId: string) => {
      const res = await apiRequest(
        "POST",
        `/api/admin/qvd-registry/${registryId}/requeue-affected`,
        { priority: "low" },
      );
      return (await res.json()) as {
        requeuedCount: number;
        skipped: Array<{ jobId: string; reason: string }>;
        capRemaining: number;
      };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/conversion-jobs"] });
      const skippedNote = data.skipped.length > 0 ? ` · ${data.skipped.length} skipped` : "";
      toast({
        title: "Re-queued at low priority",
        description: `${data.requeuedCount} job(s)${skippedNote}. ${data.capRemaining} re-queues remaining this hour.`,
      });
      setAffectedDialog(null);
    },
    onError: (e: any) => {
      // Surface the per-admin/hour cap distinctly so admins know
      // *why* it was rejected and how many they have left.
      const msg = e?.message ?? "Error";
      toast({ title: "Re-queue failed", description: msg, variant: "destructive" });
    },
  });

  // Fire after a successful create/update. Best-effort — failure
  // here must not block the create/update toast or the table
  // refresh; we just skip the dialog.
  const offerRequeueIfApplicable = async (registryId: string | undefined) => {
    if (!registryId) return;
    try {
      const res = await apiRequest(
        "GET",
        `/api/admin/qvd-registry/${registryId}/affected-jobs?previewLimit=50`,
      );
      const data = (await res.json()) as AffectedJobsResponse;
      if (data.count > 0) setAffectedDialog(data);
    } catch (err) {
      console.warn("[QvdRegistry] affected-jobs preview failed:", err);
    }
  };
  const toggleHistory = (id: string) => {
    setExpandedHistory((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const createMut = useMutation({
    mutationFn: async (payload: ReturnType<typeof formToPayload>) => {
      const res = await apiRequest("POST", "/api/admin/qvd-registry", payload);
      return (await res.json()) as { entry: QvdRegistryEntry };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      setOpen(false);
      setForm(EMPTY_FORM);
      toast({ title: "Registry entry created" });
      void offerRequeueIfApplicable(data?.entry?.id);
    },
    onError: (e: any) => toast({ title: "Create failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: ReturnType<typeof formToPayload> }) => {
      const res = await apiRequest("PUT", `/api/admin/qvd-registry/${id}`, payload);
      return (await res.json()) as {
        entry: QvdRegistryEntry;
        probeCredential?: ProbeCredentialImpact;
      };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      setOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      toast({ title: "Registry entry updated" });
      // Task #361: a raw edit that moves the entry off a credentialed
      // host is a retarget in disguise — say so instead of letting the
      // next Validate run silently downgrade to "sign-in not verified".
      const impact = data?.probeCredential;
      if (impact?.credentialLost && impact.newFingerprint) {
        toast({
          title: "Stored sign-in no longer covers this entry",
          description: `Probe credentials were keyed to ${impact.previousFingerprint}. Add credentials for ${impact.newFingerprint} (row action or the Probe credentials tab) to keep signed-in validation.`,
          variant: "destructive",
        });
      }
      void offerRequeueIfApplicable(data?.entry?.id);
    },
    onError: (e: any) => toast({ title: "Update failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  // ─── Validate registry (Task #32) ─────────────────────────────────────
  // Probe each entry's upstream and stash status per-id so the table can
  // render a colored badge. Results are kept client-side only — re-running
  // Validate refreshes them; nothing is persisted.
  type ValidateRow = {
    id: string;
    status: "ok" | "unreachable" | "table_missing" | "not_supported" | "error";
    message: string;
    durationMs: number;
    checkedAt: string;
    /** Task #413: verification level + server-computed five-word display. */
    verification?: string;
    display?: ConnectionStatusDisplay;
  };
  type ValidateResponse = {
    checkedAt: string;
    summary: Record<ValidateRow["status"], number>;
    /** Task #413: split counts — signed-in is never summed with reachable-only. */
    verificationSummary?: {
      signedIn: number;
      reachableOnly: number;
      failed: number;
      notSupported: number;
    };
    results: ValidateRow[];
    newlyBroken?: Array<{ id: string; filenamePattern: string; status: ValidateRow["status"]; message: string }>;
  };
  // Manual-run overlay; merged on top of persisted per-entry results
  // (Task #37). After page reload, the persisted columns surface here
  // automatically so admins see "checked Xh ago" without re-probing.
  const [validation, setValidation] = useState<Map<string, ValidateRow> | null>(null);
  const validateMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/qvd-registry/validate", {});
      return (await res.json()) as ValidateResponse;
    },
    onSuccess: (data) => {
      const map = new Map<string, ValidateRow>();
      for (const r of data.results) map.set(r.id, r);
      setValidation(map);
      // Task #413: the run persisted new statuses + verification levels
      // server-side — refresh everything that renders them (entry badges,
      // credential last-probe column, sparklines, trend chart).
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/probe-credentials"],
      });
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/health-trend"],
      });
      // Task #413: four separate counts — a proven sign-in and a bare
      // TCP connect are never summed into one "ok" number.
      const v = data.verificationSummary;
      toast({
        title: "Registry validated",
        description: v
          ? `${v.signedIn} signed in · ${v.reachableOnly} reachable only (sign-in not verified) · ${v.failed} failed · ${v.notSupported} not supported`
          : (() => {
              const s = data.summary;
              const drift = s.unreachable + s.table_missing + s.error;
              return `${s.ok} reachable · ${drift} failed · ${s.not_supported} not supported`;
            })(),
      });
    },
    onError: (e: any) => toast({ title: "Validate failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  // ─── Probe credentials (Task #40) ─────────────────────────────────
  // Per-(kind,host,port) read-only DB logins admins paste so the
  // validator runs a real SELECT TOP 0 and reports table_missing
  // accurately. Dialog state is hoisted to the page so the Mappings
  // tab's Validate-results inline action can open the same dialog
  // pre-filled with the offending row's fingerprint.
  const probeCredsQuery = useQuery<{ credentials: ProbeCredentialSummary[] }>({
    queryKey: ["/api/admin/qvd-registry/probe-credentials"],
  });
  const probeCreds = probeCredsQuery.data?.credentials ?? [];
  const credByFingerprint = new Map(probeCreds.map((c) => [c.fingerprint, c]));
  // Task #361: RetargetDialog needs to know which endpoints have stored
  // sign-ins so it can offer carry-over / warn before the move.
  const storedCredentialFingerprints = useMemo(
    () => new Set(probeCreds.map((c) => c.fingerprint)),
    [probeCreds],
  );
  const [probeOpen, setProbeOpen] = useState(false);
  const [probeForm, setProbeForm] = useState<ProbeCredFormState>(EMPTY_PROBE_FORM);
  const [probeIsEdit, setProbeIsEdit] = useState(false);
  // Fabric fingerprints store an Entra service principal: relabel the
  // user/password inputs, surface the tenant-ID field, and hide the
  // SQL-Server-only trust-certificate override.
  const probeIsFabric = probeForm.fingerprint
    .trim()
    .toLowerCase()
    .startsWith("fabric_warehouse:");
  // Task #438: the row-level "expiry unknown — re-save to enable expiry
  // warnings" hint (Task #436) sends admins into this dialog, but Save
  // with a blank PEM keeps the stored certificate — and with it the
  // unreadable expiry. Derive (not state) whether the credential being
  // edited is in that situation so the certificate field can nudge the
  // admin to actually re-paste. Fingerprint is immutable in edit mode,
  // so the lookup stays stable while the dialog is open; same classifier
  // as the row hint so both surfaces agree on what "unknown" means.
  const probeEditCred = probeIsEdit
    ? credByFingerprint.get(probeForm.fingerprint)
    : undefined;
  const probeEditCertExpiryUnknown = !!(
    probeEditCred?.hasCertificate &&
    !classifyCertificateExpiry(probeEditCred.certificateNotAfter)
  );

  // Task #415: `inheritDatabase` — when opened from a registry row's "Add
  // credentials", the entry's database rides along so it's never re-typed
  // (the admin can still clear or change it).
  const openAddProbeCred = (fingerprint: string = "", inheritDatabase: string = "") => {
    setProbeForm({ ...EMPTY_PROBE_FORM, fingerprint, database: inheritDatabase });
    setProbeIsEdit(false);
    setProbeTestResult(null);
    setProbeOpen(true);
  };
  const openEditProbeCred = (c: ProbeCredentialSummary) => {
    // Task #63 — pre-populate the Oracle inputs from the fingerprint
    // so the "Test" button works for existing Oracle credentials too
    // (the server-side test endpoint requires an explicit serviceName
    // for host-based fingerprints — without these fields the operator
    // would have to delete + re-add to test).
    const tnsMatch = /^oracle:tns:([^:]+):0$/.exec(c.fingerprint);
    const hostMatch = /^oracle:([^:]+):(\d+)$/.exec(c.fingerprint);
    const oracleShape: "host" | "tns" = tnsMatch ? "tns" : "host";
    setProbeForm({
      ...EMPTY_PROBE_FORM,
      fingerprint: c.fingerprint,
      user: c.user === "<undecryptable>" ? "" : c.user,
      password: "",
      database: "",
      trustServerCertificate: c.trustServerCertificate,
      allowPlaintext: c.allowPlaintext,
      // Task #418: preserve the stored sign-in mode; the PEM (like the
      // password) is never echoed back, so the operator re-pastes it.
      authMode: c.authMode ?? "client_secret",
      oracleShape,
      oracleTnsName: tnsMatch ? tnsMatch[1] : "",
      oracleHost: hostMatch ? hostMatch[1] : "",
      oraclePort: hostMatch ? hostMatch[2] : "1521",
      // serviceName isn't stored at the credential layer — operator
      // re-supplies it before clicking Test. Empty by default so the
      // input renders.
      oracleServiceName: "",
    });
    setProbeIsEdit(true);
    setProbeTestResult(null);
    setProbeOpen(true);
  };

  const updateProbeForm = (patch: Partial<ProbeCredFormState>) => {
    setProbeForm((prev) => {
      const next = { ...prev, ...patch };
      // Task #63 — auto-derive Oracle fingerprint from the Oracle
      // shape inputs so the operator never has to hand-encode
      // `oracle:tns:<name>:0` or `oracle:<host>:<port>`. Only kicks in
      // when the user is editing Oracle fields (i.e. the
      // fingerprint already starts with `oracle:` OR they just changed
      // an Oracle-specific field).
      const touchedOracle =
        "oracleShape" in patch ||
        "oracleHost" in patch ||
        "oraclePort" in patch ||
        "oracleServiceName" in patch ||
        "oracleTnsName" in patch;
      // Edit mode: fingerprint is immutable (it's the lookup key for
      // the stored credential), so don't rewrite it from the Oracle
      // shape inputs even though those inputs render so the operator
      // can re-supply serviceName for the Test button.
      if (!probeIsEdit && (touchedOracle || next.fingerprint.startsWith("oracle:"))) {
        if (next.oracleShape === "tns" && next.oracleTnsName.trim()) {
          next.fingerprint = `oracle:tns:${next.oracleTnsName.trim().toLowerCase()}:0`;
        } else if (next.oracleShape === "host" && next.oracleHost.trim()) {
          const port = Number(next.oraclePort) || 1521;
          next.fingerprint = `oracle:${next.oracleHost.trim().toLowerCase()}:${port}`;
        }
      }
      return next;
    });
    if (probeTestResult !== null) setProbeTestResult(null);
  };

  // ─── Test connection (Task #45) ──────────────────────────────────
  // Inline result of the most recent test-connection attempt for the
  // currently-open dialog. Cleared whenever the dialog opens / fields
  // change so a stale green tick can't mislead the admin into Save-ing
  // a credential they later edited.
  const [probeTestResult, setProbeTestResult] = useState<
    | {
        ok: boolean;
        message: string;
        durationMs: number;
        display?: ReturnType<typeof classifyConnectionStatus>;
      }
    | null
  >(null);
  // Task #418 — mode-aware credential fields shared by Test and Save.
  // certificate / default_azure omit `password` (the server rejects a
  // stray one); default_azure sends `user` only when a user-assigned
  // managed-identity client ID was supplied, and no tenantId.
  const fabricAwarePayloadFields = () => {
    const isFabric = probeForm.fingerprint
      .trim()
      .toLowerCase()
      .startsWith("fabric_warehouse:");
    const mode = probeForm.authMode;
    return {
      ...(isFabric && mode === "default_azure"
        ? probeForm.user.trim()
          ? { user: probeForm.user.trim() }
          : {}
        : { user: probeForm.user.trim() }),
      ...(isFabric && mode !== "client_secret" ? {} : { password: probeForm.password }),
      ...(probeForm.tenantId.trim() && !(isFabric && mode === "default_azure")
        ? { tenantId: probeForm.tenantId.trim() }
        : {}),
      ...(isFabric ? { authMode: mode } : {}),
      ...(isFabric && mode === "certificate" && probeForm.certificatePem.trim()
        ? { certificatePem: probeForm.certificatePem }
        : {}),
    };
  };

  const testProbeCredMut = useMutation({
    mutationFn: () => {
      const fp = probeForm.fingerprint.trim();
      return apiRequest(
        "POST",
        "/api/admin/qvd-registry/probe-credentials/test",
        {
          fingerprint: fp,
          ...fabricAwarePayloadFields(),
          ...(probeForm.database.trim() ? { database: probeForm.database.trim() } : {}),
          // Task #63 — pass the dedicated serviceName field for Oracle
          // host-based fingerprints (the server requires it explicitly
          // rather than overloading `database`).
          ...(probeForm.fingerprint.startsWith("oracle:") &&
          !probeForm.fingerprint.startsWith("oracle:tns:") &&
          probeForm.oracleServiceName.trim()
            ? { serviceName: probeForm.oracleServiceName.trim() }
            : {}),
          ...(probeForm.trustServerCertificate ? { trustServerCertificate: true } : {}),
          ...(probeForm.allowPlaintext ? { allowPlaintext: true } : {}),
        },
      ).then(
        (r) =>
          r.json() as Promise<{
            ok: boolean;
            message: string;
            durationMs: number;
            display?: ReturnType<typeof classifyConnectionStatus>;
          }>,
      );
    },
    onSuccess: (data) => {
      setProbeTestResult(data);
    },
    onError: (e: any) => {
      setProbeTestResult({ ok: false, message: e?.message ?? "Test failed", durationMs: 0 });
    },
  });

  const saveProbeCredMut = useMutation({
    mutationFn: () => {
      const fp = probeForm.fingerprint.trim();
      return apiRequest("PUT", "/api/admin/qvd-registry/probe-credentials", {
        fingerprint: fp,
        ...fabricAwarePayloadFields(),
        ...(probeForm.database.trim() ? { database: probeForm.database.trim() } : {}),
        ...(probeForm.trustServerCertificate ? { trustServerCertificate: true } : {}),
        ...(probeForm.allowPlaintext ? { allowPlaintext: true } : {}),
      });
    },
    onSuccess: () => {
      const fp = probeForm.fingerprint.trim();
      // Coverage = how many current registry rows fingerprint to this
      // exact key. The save will be reflected on the next Validate run,
      // which is what the toast wording promises.
      const covers = entries.filter(
        (e) => fingerprintForEntry(e.upstreamKind, e.upstreamConfig) === fp,
      ).length;
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/probe-credentials"],
      });
      setProbeOpen(false);
      toast({
        title: "Stored",
        description: `${covers} registry row${covers === 1 ? "" : "s"} now verified on next validate`,
      });
    },
    onError: (e: any) =>
      toast({ title: "Save failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const deleteProbeCredMut = useMutation({
    mutationFn: (fingerprint: string) =>
      apiRequest(
        "DELETE",
        `/api/admin/qvd-registry/probe-credentials/${encodeURIComponent(fingerprint)}`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/probe-credentials"],
      });
      toast({ title: "Probe credential cleared" });
    },
    onError: (e: any) =>
      toast({ title: "Delete failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/admin/qvd-registry/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      toast({ title: "Registry entry deleted" });
    },
    onError: (e: any) => toast({ title: "Delete failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const onSubmit = () => {
    const payload = formToPayload(form);
    if (!payload.filenamePattern) {
      toast({ title: "Filename pattern required", variant: "destructive" });
      return;
    }
    if (editingId) updateMut.mutate({ id: editingId, payload });
    else if (acceptingSuggestionId) {
      // Route through the accept endpoint so the suggestion is marked
      // accepted in the same call that creates the registry row.
      acceptMut.mutate({ id: acceptingSuggestionId, overrides: payload });
    } else createMut.mutate(payload);
  };

  // Guarded against being used directly as an onClick handler: React would
  // pass the click event where the pattern belongs.
  // Task #417 — optional origin-pin prefills, so a collision card's "Map
  // this origin" opens the dialog already pinned to that directory/upload.
  const openCreate = (
    prefillPattern?: string,
    pins?: { dir?: string | null; sha?: string | null },
  ) => {
    const pattern = typeof prefillPattern === "string" ? prefillPattern : "";
    setEditingId(null);
    setAcceptingSuggestionId(null);
    // Task #415: schema starts on the kind's convention (dbo for the
    // default sql_server) — a tracked default the admin can overtype.
    setForm({
      ...EMPTY_FORM,
      filenamePattern: pattern,
      schema: defaultSchemaForKind(EMPTY_FORM.upstreamKind),
      sourceDirPath: pins?.dir ?? "",
      contentSha256: pins?.sha ?? "",
    });
    setSchemaTouched(false);
    setSetupStep("prereqs");
    setOpen(true);
  };

  const openEdit = (e: QvdRegistryEntry) => {
    setEditingId(e.id);
    setAcceptingSuggestionId(null);
    setSetupStep("form");
    setForm(entryToForm(e));
    setOpen(true);
  };

  // Task #415: kind changes run through the tracked-default helper —
  // create mode keeps schema on the kind's convention until the admin
  // edits the field (explicit touched flag); edit/accept modes never
  // rewrite anything.
  const onKindChange = (v: QvdUpstreamKind) => {
    setForm((prev) =>
      nextFormForKindChange(prev, v, !editingId && !acceptingSuggestionId && !schemaTouched),
    );
  };

  // Task #415: ?create=<basename> deep link — the supply chain's "Map in
  // registry" for a placeholder file with no pending suggestion lands
  // here, opening the guided create dialog with the pattern prefilled (an
  // exact basename is a valid pattern) so the filename is never re-typed.
  // One-shot + stripped from the URL, same convention as ?file=/?entry=.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const create = params.get("create");
    if (create === null) return;
    // Task #417 — optional origin-pin params from collision cards.
    const dir = params.get("dir");
    const sha = params.get("sha");
    const url = new URL(window.location.href);
    url.searchParams.delete("create");
    url.searchParams.delete("dir");
    url.searchParams.delete("sha");
    window.history.replaceState({}, "", url.pathname + (url.search ? url.search : ""));
    openCreate(create, { dir, sha });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Task #415: "Copy for IT ticket" — manifest-driven gateway/driver text
  // for this entry (driver to install, EXACT-match data-source strings,
  // port, read-only account) so the admin never writes the request from
  // memory. Clipboard API only exists in secure contexts; fail loudly.
  const copyTicket = async (e: RegistryEntryRow) => {
    const text = renderConnectionTicketText({
      kind: e.upstreamKind,
      filenamePattern: e.filenamePattern,
      ...e.upstreamConfig,
    });
    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: "IT ticket text copied",
        description:
          "Paste into your ticketing system — includes gateway, driver and credential-matching rules.",
      });
    } catch {
      toast({
        title: "Couldn't copy",
        description: "Clipboard is unavailable in this browser context.",
        variant: "destructive",
      });
    }
  };

  const entries = data?.entries ?? [];

  // ─── Auto-suggestions tab ────────────────────────────────────────────────
  const { data: suggestionsData, isLoading: suggestionsLoading } = useQuery<{
    suggestions: QvdRegistrySuggestion[];
  }>({
    queryKey: ["/api/admin/qvd-registry/suggestions"],
  });
  const suggestions = suggestionsData?.suggestions ?? [];
  const pendingSuggestions = suggestions.filter((s) => s.status === "pending");

  // Task #405: rows whose pattern covers the ?file= basename the user came
  // from — same matcher the server's suggestion↔file join uses, so the
  // highlight agrees with the "Suggestion pending" badge that sent them here.
  const highlightedSuggestionIds = useMemo(() => {
    if (!highlightFile) return new Set<string>();
    return new Set(
      pendingSuggestions
        .filter((s) => matchPattern(s.filenamePattern, highlightFile))
        .map((s) => s.id),
    );
  }, [pendingSuggestions, highlightFile]);
  const firstHighlightedSuggestionId =
    pendingSuggestions.find((s) => highlightedSuggestionIds.has(s.id))?.id ?? null;
  const scrollHighlightIntoView = (el: HTMLTableRowElement | null) => {
    if (el && !scrolledToHighlightRef.current) {
      scrolledToHighlightRef.current = true;
      // jsdom has no scrollIntoView; guard so tests can render this state.
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  };

  const acceptMut = useMutation({
    mutationFn: ({ id, overrides }: { id: string; overrides?: AcceptOverrides }) =>
      apiRequest("POST", `/api/admin/qvd-registry/suggestions/${id}/accept`, overrides ?? {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry/suggestions"] });
      // Close the dialog if we opened it via Edit & Accept — Quick
      // Accept (no dialog) is a no-op here.
      setOpen(false);
      setAcceptingSuggestionId(null);
      setForm(EMPTY_FORM);
      toast({ title: "Suggestion accepted" });
    },
    onError: (e: any) => toast({ title: "Accept failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const dismissMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest("POST", `/api/admin/qvd-registry/suggestions/${id}/dismiss`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry/suggestions"] });
      toast({ title: "Suggestion dismissed" });
    },
    onError: (e: any) => toast({ title: "Dismiss failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const editAndAccept = (s: QvdRegistrySuggestion) => {
    // Pre-fill the dialog with the suggestion's mined config; submit
    // routes through the accept-with-overrides endpoint, which both
    // creates the registry row and marks the suggestion `accepted` in
    // the same call.
    setEditingId(null);
    setAcceptingSuggestionId(s.id);
    setSetupStep("form");
    setForm({
      filenamePattern: s.filenamePattern,
      upstreamKind: s.upstreamKind,
      server: s.upstreamConfig.server ?? "",
      database: s.upstreamConfig.database ?? "",
      schema: s.upstreamConfig.schema ?? "",
      table: s.upstreamConfig.table ?? "",
      query: s.upstreamConfig.query ?? "",
      dsn: s.upstreamConfig.dsn ?? "",
      filePath: s.upstreamConfig.filePath ?? "",
      tnsName: s.upstreamConfig.tnsName ?? "",
      serviceName: s.upstreamConfig.serviceName ?? "",
      url: s.upstreamConfig.url ?? "",
      headerNames: (s.upstreamConfig.headerNames ?? []).join(", "),
      notes: `Auto-suggested (job ${s.sourceJobId ?? "?"} line ${s.sourceLine ?? "?"})`,
      // Task #417 — mined dir evidence prefills the directory pin; the
      // admin can clear it to accept as a name-only mapping.
      sourceDirPath: s.sourceDirPath ?? "",
      contentSha256: "",
    });
    setOpen(true);
  };

  const renderConfigCell = (cfg: QvdUpstreamConfig) => (
    <div className="font-mono text-xs">
      {cfg.server && <div>server: {cfg.server}</div>}
      {cfg.database && <div>db: {cfg.database}</div>}
      {cfg.table && <div>table: {cfg.schema ? `${cfg.schema}.` : ""}{cfg.table}</div>}
      {cfg.dsn && <div>dsn: {cfg.dsn}</div>}
      {cfg.tnsName && <div>tns: {cfg.tnsName}</div>}
      {cfg.serviceName && <div>service: {cfg.serviceName}</div>}
      {cfg.filePath && <div>path: {cfg.filePath}</div>}
      {cfg.url && <div className="truncate max-w-md">url: GET {cfg.url}</div>}
      {cfg.headerNames && cfg.headerNames.length > 0 && (
        <div>headers: {cfg.headerNames.join(", ")}</div>
      )}
      {cfg.query && <div className="truncate max-w-md">query: {cfg.query}</div>}
    </div>
  );

  // Task #415: prerequisite step only for fresh creates — edit and
  // accept-suggestion flows land straight on the form.
  const showPrereqStep =
    setupStep === "prereqs" && !editingId && !acceptingSuggestionId;
  const vis = visibleUpstreamFields(form.upstreamKind, form);
  const schemaDefault = defaultSchemaForKind(form.upstreamKind);

  return (
    <div className="container mx-auto p-6 space-y-6" data-testid="page-qvd-registry">
      {/*
        Dialog is hoisted out of <TabsContent> so it stays mounted regardless
        of which tab is active. Edit & Accept from the Suggestions tab opens
        this same dialog; if it lived inside the mappings TabsContent, Radix
        would unmount it whenever Suggestions was the active tab and the
        click would silently fail to render the modal.
      */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit" : "Add"} QVD Mapping</DialogTitle>
            <DialogDescription>
              {showPrereqStep ? (
                "Pick the connection type first — this shows what to have ready, and who to ask, before you fill anything in."
              ) : (
                <>
                  Pattern is matched against the QVD basename. Use a single
                  <code className="px-1">*</code> at the start or end as a wildcard.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {showPrereqStep ? (
            <>
              <div className="space-y-4">
                <div>
                  <Label>Connection type</Label>
                  <Select
                    value={form.upstreamKind}
                    onValueChange={(v) => onKindChange(v as QvdUpstreamKind)}
                  >
                    <SelectTrigger data-testid="select-kind"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {KIND_OPTIONS.map((k) => (
                        <SelectItem key={k} value={k}>{KIND_LABELS[k] ?? k}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground mt-1">
                    {kindGatewayLine(form.upstreamKind)}
                  </p>
                </div>
                <div className="rounded-md border bg-muted/30 p-3" data-testid="panel-prereqs">
                  <p className="text-sm font-medium mb-2">Before you start — have these ready</p>
                  <ul className="space-y-2">
                    {kindSetupPrereqs(form.upstreamKind).map((p, i) => (
                      <li key={i} className="flex gap-2 text-sm" data-testid={`prereq-item-${i}`}>
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span>
                          {p.have}{" "}
                          <span className="text-xs text-muted-foreground">
                            — ask: {p.from}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setOpen(false)}
                  data-testid="button-cancel"
                >
                  Cancel
                </Button>
                <Button onClick={() => setSetupStep("form")} data-testid="button-prereq-continue">
                  Continue
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Label>Filename pattern</Label>
              <Input
                data-testid="input-pattern"
                value={form.filenamePattern}
                onChange={(e) => setForm({ ...form, filenamePattern: e.target.value })}
                placeholder="Sales_*.qvd"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Exact filename, or one <span className="font-mono">*</span> wildcard —{" "}
                <span className="font-mono">Sales_*.qvd</span> covers every monthly drop.
              </p>
            </div>
            {/* Task #417 — origin pins: same-named files in different folders
                (or different uploads) get separate mappings by pinning each
                one to its origin. Optional — an unpinned mapping matches by
                name alone, exactly as before. */}
            <div className="col-span-2 rounded-md border p-3">
              <p className="text-sm font-medium">Origin pin (optional)</p>
              <p className="text-xs text-muted-foreground mt-0.5 mb-2">
                Use when two different files share this name. A pinned mapping only
                binds where the evidence matches its pin; conflicting origins stay
                honest placeholders instead of guessing.
              </p>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Directory pin</Label>
                  <Input
                    data-testid="input-dir-pin"
                    value={form.sourceDirPath}
                    onChange={(e) => setForm({ ...form, sourceDirPath: e.target.value })}
                    placeholder={"\\\\corp\\qlik\\finance\\data"}
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Folder the Qlik scripts load this file from. No wildcards.
                  </p>
                </div>
                <div>
                  <Label>File fingerprint pin</Label>
                  <Input
                    data-testid="input-sha-pin"
                    value={form.contentSha256}
                    onChange={(e) => setForm({ ...form, contentSha256: e.target.value })}
                    placeholder="64-char sha256 of the uploaded file"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    sha256 of a standalone-uploaded .qvd (shown on collision warnings).
                  </p>
                </div>
              </div>
            </div>
            <div>
              <Label>Upstream kind</Label>
              <Select
                value={form.upstreamKind}
                onValueChange={(v) => onKindChange(v as QvdUpstreamKind)}
              >
                <SelectTrigger data-testid="select-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {KIND_OPTIONS.map((k) => (
                    <SelectItem key={k} value={k}>{KIND_LABELS[k] ?? k}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                {kindGatewayLine(form.upstreamKind)}
              </p>
            </div>
            {vis.server && (
            <div>
              <Label>Server</Label>
              <Input data-testid="input-server" value={form.server} onChange={(e) => setForm({ ...form, server: e.target.value })} />
              {form.upstreamKind === "fabric_warehouse" ? (
                <p className="text-xs text-muted-foreground mt-1">
                  Workspace SQL endpoint, e.g.{" "}
                  <span className="font-mono">xxxx.datawarehouse.fabric.microsoft.com</span>.
                  Power BI signs in with Microsoft Entra ID at refresh time. The
                  registry probe can verify this endpoint with stored Entra
                  credentials — a <em>service principal</em> (client secret or
                  certificate) or the host&apos;s managed identity — add one
                  under Probe credentials.
                </p>
              ) : (
                SERVER_HINT_BY_KIND[form.upstreamKind] && (
                  <p className="text-xs text-muted-foreground mt-1">
                    {SERVER_HINT_BY_KIND[form.upstreamKind]}
                  </p>
                )
              )}
            </div>
            )}
            {vis.database && (
            <div>
              <Label>Database</Label>
              <Input data-testid="input-database" value={form.database} onChange={(e) => setForm({ ...form, database: e.target.value })} />
              <p className="text-xs text-muted-foreground mt-1">
                Stored probe sign-ins inherit this automatically — set it once here.
              </p>
            </div>
            )}
            {vis.schema && (
            <div>
              <Label>Schema</Label>
              <Input
                data-testid="input-schema"
                value={form.schema}
                onChange={(e) => {
                  setSchemaTouched(true);
                  setForm({ ...form, schema: e.target.value });
                }}
              />
              <p className="text-xs text-muted-foreground mt-1">
                {form.upstreamKind === "oracle"
                  ? "Owning user (schema) of the table."
                  : schemaDefault
                    ? `Defaults to ${schemaDefault} — change only if the table lives in another schema.`
                    : "Leave empty unless the source needs one."}
              </p>
            </div>
            )}
            {vis.table && (
            <div>
              <Label>Table</Label>
              <Input data-testid="input-table" value={form.table} onChange={(e) => setForm({ ...form, table: e.target.value })} />
              <p className="text-xs text-muted-foreground mt-1">
                {vis.schema
                  ? "Table or view name only — schema has its own field."
                  : "Table or view name."}
              </p>
            </div>
            )}
            {vis.dsn && (
            <div>
              <Label>DSN</Label>
              <Input data-testid="input-dsn" value={form.dsn} onChange={(e) => setForm({ ...form, dsn: e.target.value })} />
              <p className="text-xs text-muted-foreground mt-1">
                Must match a 64-bit system DSN with the SAME name on the gateway machine.
              </p>
            </div>
            )}
            {vis.tns && (
            <div>
              <Label>TNS name (Oracle)</Label>
              <Input
                data-testid="input-tns"
                value={form.tnsName}
                onChange={(e) => setForm({ ...form, tnsName: e.target.value })}
                placeholder="EDW_PROD or full descriptor"
              />
              {form.upstreamKind === "oracle" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Use <span className="font-mono">TNS name</span> for tnsnames.ora aliases /
                  full descriptors, OR fill <span className="font-mono">Server</span> +
                  <span className="font-mono"> Service name</span> below for Easy Connect.
                </p>
              )}
            </div>
            )}
            {vis.service && (
            <div>
              <Label>Service name (Oracle)</Label>
              <Input
                data-testid="input-service-name"
                value={form.serviceName}
                onChange={(e) => setForm({ ...form, serviceName: e.target.value })}
                placeholder="ORCLPDB1"
              />
              {form.upstreamKind === "oracle" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Easy Connect: probe builds <span className="font-mono">host:port/service</span>.
                  Required when no TNS name is set. SID-only legacy form is not supported.
                </p>
              )}
            </div>
            )}
            {vis.filePath && (
            <div className="col-span-2">
              <Label>File path (parquet/csv)</Label>
              <Input data-testid="input-filepath" value={form.filePath} onChange={(e) => setForm({ ...form, filePath: e.target.value })} />
              <p className="text-xs text-muted-foreground mt-1">
                UNC path (<span className="font-mono">\\server\share\…</span>) — mapped
                drive letters aren't visible to the gateway service.
              </p>
            </div>
            )}
            {vis.url && (
            <div className="col-span-2">
              <Label>Endpoint URL (REST)</Label>
              <Input
                data-testid="input-url"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="https://api.example.org/v1/sales"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Full http(s) URL the QVD's data is extracted from — GET only.
                The URL becomes one shared parameter, so re-pointing every
                bound table is a single edit in Power BI.
              </p>
            </div>
            )}
            {vis.headers && (
            <div className="col-span-2">
              <Label>Request header names (optional)</Label>
              <Input
                data-testid="input-header-names"
                value={form.headerNames}
                onChange={(e) => setForm({ ...form, headerNames: e.target.value })}
                placeholder="X-Api-Key, X-Env"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Comma-separated header NAMES the endpoint needs — values are
                re-entered in Power BI and never stored here. Naming them
                flags bound tables for manual credential setup instead of
                pretending an anonymous GET would work.
              </p>
            </div>
            )}
            {vis.query && (
            <div className="col-span-2">
              <Label>
                {form.upstreamKind === "odbc" ? "Query (required for ODBC)" : "Query (optional, overrides table)"}
              </Label>
              <Textarea data-testid="input-query" value={form.query} onChange={(e) => setForm({ ...form, query: e.target.value })} rows={3} />
              <p className="text-xs text-muted-foreground mt-1">
                {form.upstreamKind === "odbc"
                  ? "The exact SQL the DSN's driver runs — ODBC entries are query-based."
                  : "Optional — replaces Table when the extract is a SQL statement."}
              </p>
            </div>
            )}
            <div className="col-span-2">
              <Label>Notes</Label>
              <Textarea data-testid="input-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
            </div>
          </div>
          <DialogFooter>
            {!editingId && !acceptingSuggestionId && (
              <Button
                variant="ghost"
                className="mr-auto"
                onClick={() => setSetupStep("prereqs")}
                data-testid="button-prereq-back"
              >
                <ArrowLeft className="w-4 h-4 mr-1" /> Prerequisites
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => setOpen(false)}
              data-testid="button-cancel"
            >
              Cancel
            </Button>
            <Button
              onClick={onSubmit}
              data-testid="button-save"
              disabled={createMut.isPending || updateMut.isPending || acceptMut.isPending}
            >
              {editingId ? "Update" : acceptingSuggestionId ? "Accept" : "Create"}
            </Button>
          </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Task #64: re-queue affected past conversions */}
      <Dialog
        open={affectedDialog !== null}
        onOpenChange={(o) => { if (!o) setAffectedDialog(null); }}
      >
        <DialogContent data-testid="dialog-affected-jobs" className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Re-queue past conversions?</DialogTitle>
            <DialogDescription>
              The new mapping <code className="font-mono">{affectedDialog?.registryPattern}</code>{" "}
              covers QVDs referenced by past conversions that landed with placeholder
              partitions. Re-queue them at <strong>low priority</strong> so they re-run
              against the new upstream config.
            </DialogDescription>
          </DialogHeader>
          {affectedDialog && (
            <div className="space-y-3">
              <div className="flex items-baseline gap-4">
                <span
                  className="text-3xl font-semibold"
                  data-testid="text-affected-count"
                >
                  {affectedDialog.count}
                </span>
                <span className="text-sm text-muted-foreground">
                  affected conversion{affectedDialog.count === 1 ? "" : "s"} ·{" "}
                  cap remaining this hour:{" "}
                  <span data-testid="text-cap-remaining">
                    {affectedDialog.capRemaining}
                  </span>
                  {" / "}{affectedDialog.cap}
                </span>
              </div>
              {affectedDialog.capRemaining < affectedDialog.count && (
                <Alert variant="destructive">
                  <AlertDescription>
                    You can re-queue at most {affectedDialog.capRemaining} more
                    job(s) this hour. Submit will be rejected until the count
                    fits the cap — wait, or split across the next hour.
                  </AlertDescription>
                </Alert>
              )}
              <div className="max-h-64 overflow-auto rounded border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Job</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Matched QVDs</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {affectedDialog.preview.map((p) => (
                      <TableRow
                        key={p.jobId}
                        data-testid={`row-affected-${p.jobId}`}
                      >
                        <TableCell className="font-mono text-xs">
                          {p.jobName}
                          {p.inventoryUnconfirmed === true && (
                            <Badge
                              variant="outline"
                              className="ml-2 border-amber-500 text-amber-600 text-[10px] px-1 py-0"
                              data-testid={`badge-inventory-unconfirmed-${p.jobId}`}
                            >
                              QVD list unconfirmed
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{p.status}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {p.matchedQvds.slice(0, 3).join(", ")}
                          {p.matchedQvds.length > 3
                            ? ` (+${p.matchedQvds.length - 3} more)`
                            : ""}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {affectedDialog.count > affectedDialog.preview.length && (
                  <p className="p-2 text-xs text-muted-foreground">
                    Showing first {affectedDialog.preview.length} of{" "}
                    {affectedDialog.count}.
                  </p>
                )}
              </div>
              {(affectedDialog.unconfirmedInventories?.count ?? 0) > 0 && (
                <p
                  className="text-xs text-amber-700 dark:text-amber-500"
                  data-testid="text-unconfirmed-inventories-note"
                >
                  {affectedDialog.unconfirmedInventories!.count} other app
                  {affectedDialog.unconfirmedInventories!.count === 1 ? "" : "s"} build
                  {affectedDialog.unconfirmedInventories!.count === 1 ? "s" : ""} QVD paths
                  with variables or loops and ha
                  {affectedDialog.unconfirmedInventories!.count === 1 ? "s" : "ve"} no
                  confirmed QVD list — this mapping may affect them too:{" "}
                  {affectedDialog.unconfirmedInventories!.preview
                    .map((a) => a.name)
                    .join(", ")}
                  {affectedDialog.unconfirmedInventories!.count >
                  affectedDialog.unconfirmedInventories!.preview.length
                    ? ` +${
                        affectedDialog.unconfirmedInventories!.count -
                        affectedDialog.unconfirmedInventories!.preview.length
                      } more`
                    : ""}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAffectedDialog(null)}
              data-testid="button-requeue-cancel"
            >
              Skip
            </Button>
            <Button
              onClick={() => {
                if (affectedDialog) requeueAffectedMut.mutate(affectedDialog.registryId);
              }}
              disabled={
                !affectedDialog ||
                requeueAffectedMut.isPending ||
                affectedDialog.capRemaining < affectedDialog.count
              }
              data-testid="button-requeue-affected"
            >
              {requeueAffectedMut.isPending
                ? "Re-queuing..."
                : `Re-queue ${affectedDialog?.count ?? 0} at low priority`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Task #410: clicking a tab mirrors it into ?tab= (replace, not push) */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          setActiveTab(v);
          syncTabToUrl(v);
        }}
        className="w-full"
      >
        <TabsList>
          <TabsTrigger value="mappings" data-testid="tab-mappings">Mappings</TabsTrigger>
          <TabsTrigger value="suggestions" data-testid="tab-suggestions">
            Suggestions
            {pendingSuggestions.length > 0 && (
              <Badge variant="default" className="ml-2" data-testid="badge-suggestion-count">
                {pendingSuggestions.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="health" data-testid="tab-health-trend">Health trend</TabsTrigger>
          <TabsTrigger value="bulk" data-testid="tab-bulk-import">Bulk import</TabsTrigger>
          <TabsTrigger value="probe-creds" data-testid="tab-probe-creds">
            Probe credentials
            {probeCreds.length > 0 && (
              <Badge variant="secondary" className="ml-2" data-testid="badge-probe-cred-count">
                {probeCreds.length}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="mappings" className="mt-4">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>QVD Source Registry</CardTitle>
            <CardDescription>
              Map QVD filename patterns to real upstream sources. Matched QVDs
              get real Power Query M instead of placeholder bindings.
            </CardDescription>
          </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => validateMut.mutate()}
                  disabled={validateMut.isPending || entries.length === 0}
                  data-testid="button-validate-registry"
                >
                  <ShieldCheck className="w-4 h-4 mr-2" />
                  {validateMut.isPending ? "Validating…" : "Validate registry"}
                </Button>
                <Button data-testid="button-add-entry" onClick={() => openCreate()}>
                  <Plus className="w-4 h-4 mr-2" /> Add Mapping
                </Button>
              </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-muted-foreground">Loading...</p>
          ) : entries.length === 0 ? (
            <p className="text-muted-foreground">
              No registry entries yet. Add one to start binding QVDs to real upstreams.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>Pattern</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead className="w-44" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((e) => {
                  // Manual-run mutation result wins; otherwise fall
                  // back to the persisted nightly-scheduler result on
                  // the entry itself so analysts see "checked Xh ago"
                  // without clicking Validate again.
                  const persisted: ValidateRow | undefined = e.lastStatus
                    ? {
                        id: e.id,
                        status: e.lastStatus as ValidateRow["status"],
                        message: e.lastMessage ?? "",
                        durationMs: e.lastDurationMs ?? 0,
                        checkedAt: e.lastCheckedAt
                          ? new Date(e.lastCheckedAt).toISOString()
                          : "",
                        verification: e.lastVerification ?? undefined,
                        display: e.statusDisplay,
                      }
                    : undefined;
                  const v = validation?.get(e.id) ?? persisted;
                  // Task #413: the server-computed five-word display wins;
                  // the shared classifier is ONLY a fallback for cached
                  // responses that predate `display`. No probe result at
                  // all renders as an explicit "Not tested" badge — never
                  // an ambiguous dash.
                  const statusDisplay: ConnectionStatusDisplay = v
                    ? v.display ??
                      classifyConnectionStatus(v.status, v.verification ?? null)
                    : classifyConnectionStatus(null, null);
                  const isExpanded = expandedHistory.has(e.id);
                  // Task #409: transient ?entry= highlight — same fade +
                  // scroll affordance as the suggestions ?file= highlight.
                  const isEntryHighlighted = e.id === highlightEntry;
                  return (
                  <Fragment key={e.id}>
                  <TableRow
                    data-testid={`row-entry-${e.id}`}
                    data-highlighted={isEntryHighlighted ? "true" : undefined}
                    className={isEntryHighlighted ? "bg-amber-500/10" : undefined}
                    ref={isEntryHighlighted ? scrollHighlightIntoView : undefined}
                  >
                    <TableCell>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 w-6 p-0"
                        onClick={() => toggleHistory(e.id)}
                        data-testid={`button-toggle-history-${e.id}`}
                        aria-label={isExpanded ? "Collapse history" : "Expand history"}
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </Button>
                    </TableCell>
                    <TableCell className="font-mono">
                      {e.filenamePattern}
                      {/* Task #417 — origin pins: this mapping only binds where
                          the evidence matches (same-named files elsewhere keep
                          their own mapping or stay placeholders). */}
                      {(e.sourceDirPath || e.contentSha256) && (
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {e.sourceDirPath && (
                            <Badge
                              variant="outline"
                              className="max-w-[240px] font-sans text-[10px]"
                              title={`Directory pin — only binds references loaded from ${e.sourceDirPath}`}
                              data-testid={`badge-dir-pin-${e.id}`}
                            >
                              <span className="truncate">pin: {e.sourceDirPath}</span>
                            </Badge>
                          )}
                          {e.contentSha256 && (
                            <Badge
                              variant="outline"
                              className="font-sans text-[10px]"
                              title={`Fingerprint pin — only binds the upload whose sha256 is ${e.contentSha256}`}
                              data-testid={`badge-sha-pin-${e.id}`}
                            >
                              fingerprint: {e.contentSha256.slice(0, 12)}…
                            </Badge>
                          )}
                        </div>
                      )}
                      {/* Task #400 — jump to the supply-chain view filtered to the
                          files this mapping matches (consumers, unlock impact). */}
                      <div>
                        <Link
                          href={`/qvd-supply-chain?pattern=${encodeURIComponent(e.filenamePattern)}`}
                          className="whitespace-nowrap font-sans text-xs text-primary hover:underline"
                          data-testid={`link-matched-files-${e.id}`}
                        >
                          Matched files
                        </Link>
                      </div>
                      {(collisionsByEntry.get(e.id) ?? []).map((g) =>
                        g.dismissed ? (
                          <div
                            key={g.basenameLower}
                            className="mt-1 max-w-xs font-sans text-xs font-normal text-muted-foreground"
                            data-testid={`collision-dismissed-${e.id}-${g.basenameLower}`}
                          >
                            Collision warning for <span className="font-mono">{g.basename}</span> dismissed
                            {g.dismissalNote ? <> — “{g.dismissalNote}”</> : null}.{" "}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-auto p-0 text-xs hover:bg-transparent hover:underline"
                              onClick={() => undismissCollisionMut.mutate(g.basenameLower)}
                              disabled={undismissCollisionMut.isPending}
                              data-testid={`button-undismiss-collision-${e.id}-${g.basenameLower}`}
                            >
                              Restore warning
                            </Button>
                          </div>
                        ) : (
                          <div
                            key={g.basenameLower}
                            className="mt-1 max-w-xs rounded-md border border-amber-500/40 bg-amber-500/10 p-2 font-sans text-xs font-normal"
                            data-testid={`collision-warning-${e.id}-${g.basenameLower}`}
                          >
                            <p className="flex items-start gap-1 font-medium text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>
                                <span className="font-mono">{g.basename}</span> may be more than one file (
                                {collisionReasonPhrase(g)}).
                                {g.previouslyDismissed && " Dismissed earlier — new evidence appeared."}
                              </span>
                            </p>
                            <ul className="mt-1 space-y-0.5 pl-4 text-amber-700/90 dark:text-amber-400/90">
                              {g.dirs.map((d) => (
                                <li key={d.dirPath} className="font-mono">
                                  {d.dirPath}
                                  <span className="font-sans opacity-80">
                                    {" "}· {d.jobCount} job{d.jobCount === 1 ? "" : "s"}
                                  </span>
                                  {/* Task #417 — per-origin resolution: pin a
                                      mapping to THIS folder, or show which
                                      mapping already pins it. */}
                                  {d.pinnedEntryId ? (
                                    <span className="ml-2 font-sans opacity-90" data-testid={`text-pinned-dir-${g.basenameLower}-${d.dirPath}`}>
                                      pinned ✓
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="ml-2 font-sans underline underline-offset-2"
                                      onClick={() => openCreate(g.basename, { dir: d.dirPath })}
                                      data-testid={`button-map-dir-${g.basenameLower}-${d.dirPath}`}
                                    >
                                      Map this origin
                                    </button>
                                  )}
                                </li>
                              ))}
                              {g.dirsOmitted > 0 && (
                                <li className="opacity-80">+{g.dirsOmitted} more folder{g.dirsOmitted === 1 ? "" : "s"}</li>
                              )}
                              {g.uploads.map((u) => (
                                <li key={u.jobId}>
                                  upload “{u.jobName ?? u.jobId}”
                                  {u.tableName ? <> · <span className="font-mono">{u.tableName}</span></> : null}
                                  {u.sha256Prefix ? <> · <span className="font-mono">{u.sha256Prefix}…</span></> : null}
                                  {u.isSampleData ? " · sample data" : ""}
                                  {u.pinnedEntryId ? (
                                    <span className="ml-2 opacity-90" data-testid={`text-pinned-upload-${g.basenameLower}-${u.jobId}`}>
                                      pinned ✓
                                    </span>
                                  ) : u.sha256 ? (
                                    <button
                                      type="button"
                                      className="ml-2 underline underline-offset-2"
                                      onClick={() => openCreate(g.basename, { sha: u.sha256 })}
                                      data-testid={`button-map-upload-${g.basenameLower}-${u.jobId}`}
                                    >
                                      Map this origin
                                    </button>
                                  ) : null}
                                </li>
                              ))}
                              {g.uploadsOmitted > 0 && (
                                <li className="opacity-80">+{g.uploadsOmitted} more upload{g.uploadsOmitted === 1 ? "" : "s"}</li>
                              )}
                            </ul>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="mt-1 h-auto p-0 text-xs text-amber-700 hover:bg-transparent hover:underline dark:text-amber-400"
                              onClick={() => {
                                setDismissCollisionTarget(g);
                                setDismissCollisionNote("");
                              }}
                              data-testid={`button-dismiss-collision-${e.id}-${g.basenameLower}`}
                            >
                              Dismiss — confirmed same file
                            </Button>
                          </div>
                        ),
                      )}
                    </TableCell>
                    <TableCell><Badge variant="secondary">{e.upstreamKind}</Badge></TableCell>
                    <TableCell className="font-mono text-xs">
                      {e.upstreamConfig.server && <div>server: {e.upstreamConfig.server}</div>}
                      {e.upstreamConfig.database && <div>db: {e.upstreamConfig.database}</div>}
                      {e.upstreamConfig.table && <div>table: {e.upstreamConfig.schema ? `${e.upstreamConfig.schema}.` : ""}{e.upstreamConfig.table}</div>}
                      {e.upstreamConfig.dsn && <div>dsn: {e.upstreamConfig.dsn}</div>}
                      {e.upstreamConfig.tnsName && <div>tns: {e.upstreamConfig.tnsName}</div>}
                      {e.upstreamConfig.serviceName && <div>service: {e.upstreamConfig.serviceName}</div>}
                      {e.upstreamConfig.filePath && <div>path: {e.upstreamConfig.filePath}</div>}
                      {e.upstreamConfig.url && (
                        <div className="truncate max-w-xs">url: GET {e.upstreamConfig.url}</div>
                      )}
                      {e.upstreamConfig.headerNames && e.upstreamConfig.headerNames.length > 0 && (
                        <div>headers: {e.upstreamConfig.headerNames.join(", ")}</div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <ConnectionStatusBadge
                          display={statusDisplay}
                          title={
                            v
                              ? [
                                  v.message,
                                  v.checkedAt ? `checked ${formatChecked(v.checkedAt)}` : "",
                                ]
                                  .filter(Boolean)
                                  .join("\n")
                              : undefined
                          }
                          testId={`badge-status-${e.id}`}
                        />
                        {(() => {
                          // Offer "Add credentials" inline when the row
                          // fingerprints to a probeable DB host but has
                          // no stored login. Lets the validator graduate
                          // from amber "Reachable only" to a verified
                          // green "Signed in" on the next run.
                          const fp = fingerprintForEntry(e.upstreamKind, e.upstreamConfig);
                          if (!fp || credByFingerprint.has(fp)) return null;
                          return (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-auto p-0 text-xs hover:bg-transparent hover:underline"
                              onClick={() =>
                                openAddProbeCred(fp, e.upstreamConfig.database ?? "")
                              }
                              data-testid={`button-add-creds-${e.id}`}
                            >
                              <Lock className="w-3 h-3 mr-1" />
                              Add credentials
                            </Button>
                          );
                        })()}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xs truncate">{e.notes ?? ""}</TableCell>
                    <TableCell className="text-right space-x-2">
                      <RebindSuggestionsCell registryId={e.id} />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyTicket(e)}
                        title="Copy for IT ticket — gateway, driver and credential-matching text"
                        data-testid={`button-ticket-${e.id}`}
                      >
                        <ClipboardCopy className="w-4 h-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setPreflightEntry(e)}
                        title="Preflight — DNS → TCP → TLS → sign-in → query"
                        data-testid={`button-preflight-${e.id}`}
                      >
                        <ListChecks className="w-4 h-4" />
                      </Button>
                      {SQL_ENDPOINT_KINDS.includes(e.upstreamKind) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRetargetEntry(e)}
                          title="Retarget (on-prem ⇄ Fabric)"
                          data-testid={`button-retarget-${e.id}`}
                        >
                          <ArrowRightLeft className="w-4 h-4" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openEdit(e)}
                        data-testid={`button-edit-${e.id}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (confirm(`Delete mapping "${e.filenamePattern}"?`)) {
                            deleteMut.mutate(e.id);
                          }
                        }}
                        data-testid={`button-delete-${e.id}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                  {isExpanded && (
                    <TableRow data-testid={`row-history-${e.id}`}>
                      <TableCell />
                      <TableCell colSpan={6} className="bg-muted/30">
                        <ProbeHistoryTimeline registryId={e.id} />
                      </TableCell>
                    </TableRow>
                  )}
                  </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
        </TabsContent>

        <TabsContent value="suggestions" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Suggested Mappings</CardTitle>
              <CardDescription>
                The conversion worker mines completed jobs for STORE statements
                paired with their LOAD/SQL upstream and proposes registry rows
                here. Review and accept to skip the manual create form.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {suggestionsLoading ? (
                <p className="text-muted-foreground">Loading...</p>
              ) : pendingSuggestions.length === 0 ? (
                <Alert>
                  <Lightbulb className="w-4 h-4" />
                  <AlertDescription>
                    No pending suggestions. Convert a Qlik script that includes
                    a STORE statement and the worker will propose mappings
                    automatically.
                  </AlertDescription>
                </Alert>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pattern</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Inferred config</TableHead>
                      <TableHead>Confidence</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead className="w-48" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pendingSuggestions.map((s) => {
                      const isHighlighted = highlightedSuggestionIds.has(s.id);
                      return (
                      <TableRow
                        key={s.id}
                        data-testid={`row-suggestion-${s.id}`}
                        data-highlighted={isHighlighted ? "true" : undefined}
                        className={isHighlighted ? "bg-amber-500/10" : undefined}
                        ref={s.id === firstHighlightedSuggestionId ? scrollHighlightIntoView : undefined}
                      >
                        <TableCell className="font-mono">{s.filenamePattern}</TableCell>
                        <TableCell><Badge variant="secondary">{s.upstreamKind}</Badge></TableCell>
                        <TableCell>{renderConfigCell(s.upstreamConfig)}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              s.confidence === "high"
                                ? "default"
                                : s.confidence === "medium"
                                  ? "secondary"
                                  : "outline"
                            }
                            data-testid={`badge-confidence-${s.id}`}
                          >
                            {s.confidence}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {s.sourceJobId ? (
                            <span>job {s.sourceJobId.slice(0, 8)}…{s.sourceLine != null ? ` L${s.sourceLine}` : ""}</span>
                          ) : "—"}
                        </TableCell>
                        <TableCell className="text-right space-x-1">
                          <Button
                            size="sm"
                            onClick={() => acceptMut.mutate({ id: s.id })}
                            disabled={acceptMut.isPending}
                            data-testid={`button-accept-${s.id}`}
                          >
                            <Check className="w-4 h-4 mr-1" /> Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => editAndAccept(s)}
                            data-testid={`button-edit-suggestion-${s.id}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => dismissMut.mutate(s.id)}
                            disabled={dismissMut.isPending}
                            data-testid={`button-dismiss-${s.id}`}
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="health" className="mt-4">
          <HealthTrendChart />
        </TabsContent>

        <TabsContent value="bulk" className="mt-4">
          <BulkImportPanel onAddCredentials={openAddProbeCred} />
        </TabsContent>

        <TabsContent value="probe-creds" className="mt-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Probe credentials</CardTitle>
                <CardDescription>
                  Read-only DB logins scoped per <code className="px-1">kind:host:port</code>.
                  When stored, the registry validator runs a real{" "}
                  <code className="px-1">SELECT TOP 0</code> against each
                  registry row and reports <code className="px-1">table_missing</code>{" "}
                  accurately. One stored login covers every registry row
                  pointing at the same DB server. Passwords are encrypted
                  server-side and never returned.
                </CardDescription>
              </div>
              <Button onClick={() => openAddProbeCred()} data-testid="button-add-probe-cred">
                <Plus className="w-4 h-4 mr-2" /> Add credential
              </Button>
            </CardHeader>
            <CardContent>
              {probeCredsQuery.isLoading ? (
                <p className="text-muted-foreground">Loading...</p>
              ) : probeCreds.length === 0 ? (
                <Alert>
                  <KeyRound className="w-4 h-4" />
                  <AlertDescription>
                    No probe credentials stored. Add one to upgrade the
                    registry validator from "host reachable" to a real
                    table-existence check.
                  </AlertDescription>
                </Alert>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fingerprint</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Host</TableHead>
                      <TableHead>Port</TableHead>
                      <TableHead>User</TableHead>
                      <TableHead>Covers</TableHead>
                      <TableHead>Last probe</TableHead>
                      <TableHead>Updated</TableHead>
                      <TableHead className="w-32" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {probeCreds.map((c) => (
                      <TableRow
                        key={c.fingerprint}
                        data-testid={`row-probe-cred-${c.fingerprint}`}
                      >
                        <TableCell className="font-mono text-xs">{c.fingerprint}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">{c.kind}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{c.host}</TableCell>
                        <TableCell className="font-mono text-xs">{c.port}</TableCell>
                        <TableCell className="font-mono text-xs">
                          {c.user || (c.authMode === "default_azure" ? "(host identity)" : c.user)}
                          {c.kind === "fabric_warehouse" && c.authMode && c.authMode !== "client_secret" && (
                            <Badge variant="outline" className="ml-2">
                              {c.authMode === "certificate" ? "certificate" : "managed identity"}
                            </Badge>
                          )}
                          {c.hasCertificate && (
                            <CertificateExpiryIndicator
                              notAfter={c.certificateNotAfter}
                              fingerprint={c.fingerprint}
                            />
                          )}
                          {c.trustServerCertificate && (
                            <Badge variant="outline" className="ml-2">trust cert</Badge>
                          )}
                          {c.allowPlaintext && (
                            <Badge variant="outline" className="ml-2">plaintext allowed</Badge>
                          )}
                          {c.hasDatabase && (
                            <Badge variant="outline" className="ml-2">db override</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {/* Task #413: coverage is a COUNT, not a health
                              signal — always neutral outline, never green.
                              The verified state lives in the next column. */}
                          <Badge
                            variant="outline"
                            data-testid={`badge-covers-${c.fingerprint}`}
                          >
                            {c.coversRegistryEntries} row{c.coversRegistryEntries === 1 ? "" : "s"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-0.5">
                            <ConnectionStatusBadge
                              display={
                                c.lastProbe?.display ??
                                classifyConnectionStatus(null, null)
                              }
                              title={
                                c.lastProbe?.checkedAt
                                  ? `Most recent probe of a covered row (${formatChecked(
                                      new Date(c.lastProbe.checkedAt).toISOString(),
                                    )})`
                                  : "No covered row has been probed yet"
                              }
                              testId={`badge-cred-last-probe-${c.fingerprint}`}
                            />
                            {c.lastProbe?.checkedAt && (
                              <div className="text-[10px] text-muted-foreground">
                                {formatChecked(
                                  new Date(c.lastProbe.checkedAt).toISOString(),
                                )}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {c.updatedAt ? new Date(c.updatedAt).toLocaleString() : "—"}
                          {c.updatedBy ? ` · ${c.updatedBy}` : ""}
                        </TableCell>
                        <TableCell className="text-right space-x-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openEditProbeCred(c)}
                            data-testid={`button-edit-cred-${c.fingerprint}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (
                                confirm(
                                  `Delete probe credential for "${c.fingerprint}"? Registry rows pointing at this server will fall back to TCP-only probes.`,
                                )
                              ) {
                                deleteProbeCredMut.mutate(c.fingerprint);
                              }
                            }}
                            data-testid={`button-delete-cred-${c.fingerprint}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={probeOpen} onOpenChange={setProbeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {probeIsEdit ? "Update probe credential" : "Add probe credential"}
            </DialogTitle>
            <DialogDescription>
              Read-only DB login keyed by <code className="px-1">kind:host:port</code>.
              Stored encrypted server-side and never echoed back. One
              login covers every registry row pointing at the same server.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Fingerprint</Label>
              <Input
                value={probeForm.fingerprint}
                onChange={(e) => updateProbeForm({ fingerprint: e.target.value })}
                placeholder="sql_server:warehouse.corp:1433"
                disabled={probeIsEdit}
                data-testid="input-probe-fingerprint"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Opened from a row's <em>Add credentials</em>? This is already
                derived from the entry's kind + server + port — leave it as
                is. Format: <code>{"<kind>:<host>:<port>"}</code> — e.g.{" "}
                <code>postgres:db01.corp:5432</code>. Oracle TNS-only rows
                use <code>oracle:tns:&lt;tnsName&gt;:0</code> (auto-filled
                from the Oracle fields below when you pick the TNS shape).
                Fabric warehouses use{" "}
                <code>fabric_warehouse:&lt;workspace SQL endpoint&gt;:1433</code>{" "}
                with an Entra service principal.
              </p>
            </div>
            {probeForm.fingerprint.startsWith("oracle:") && (
              <div className="rounded-md border border-blue-500/30 bg-blue-500/5 p-3 space-y-3">
                <Label className="text-sm font-medium">Oracle connection shape (Task #63)</Label>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="oracle-shape"
                      checked={probeForm.oracleShape === "host"}
                      onChange={() => updateProbeForm({ oracleShape: "host" })}
                      data-testid="radio-oracle-shape-host"
                    />
                    Easy Connect (host:port + service name)
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="oracle-shape"
                      checked={probeForm.oracleShape === "tns"}
                      onChange={() => updateProbeForm({ oracleShape: "tns" })}
                      data-testid="radio-oracle-shape-tns"
                    />
                    TNS alias / descriptor
                  </label>
                </div>
                {probeForm.oracleShape === "host" ? (
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <Label className="text-xs">Host</Label>
                      <Input
                        value={probeForm.oracleHost}
                        onChange={(e) => updateProbeForm({ oracleHost: e.target.value })}
                        placeholder="edw.corp"
                        data-testid="input-probe-oracle-host"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Port</Label>
                      <Input
                        value={probeForm.oraclePort}
                        onChange={(e) => updateProbeForm({ oraclePort: e.target.value })}
                        placeholder="1521"
                        data-testid="input-probe-oracle-port"
                      />
                    </div>
                    <div className="col-span-3">
                      <Label className="text-xs">Service name (required)</Label>
                      <Input
                        value={probeForm.oracleServiceName}
                        onChange={(e) =>
                          updateProbeForm({ oracleServiceName: e.target.value })
                        }
                        placeholder="ORCLPDB1"
                        data-testid="input-probe-oracle-service"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <Label className="text-xs">TNS name (alias or descriptor)</Label>
                    <Input
                      value={probeForm.oracleTnsName}
                      onChange={(e) => updateProbeForm({ oracleTnsName: e.target.value })}
                      placeholder="EDW_PROD"
                      data-testid="input-probe-oracle-tns"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Alias from <code>tnsnames.ora</code> only
                      (chars <code>a-z 0-9 . _ -</code>). Inline
                      <code> (DESCRIPTION=...)</code> descriptors
                      work in registry rows but cannot key a
                      credential — see Oracle drift-probe runbook.
                    </p>
                  </div>
                )}
              </div>
            )}
            {probeIsFabric && (
              <div className="rounded-md border border-blue-500/30 bg-blue-500/5 p-3 space-y-2">
                <Label className="text-sm font-medium">Entra sign-in mode</Label>
                <div className="space-y-1.5">
                  {FABRIC_AUTH_MODES.map((m) => (
                    <label key={m} className="flex items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="fabric-auth-mode"
                        className="mt-1"
                        checked={probeForm.authMode === m}
                        onChange={() =>
                          updateProbeForm({
                            authMode: m,
                            // `user` means a DIFFERENT identity across this
                            // boundary (app-registration client ID vs
                            // user-assigned managed-identity client ID) —
                            // carrying it over would silently attempt
                            // sign-in as the wrong identity.
                            ...((m === "default_azure") !==
                            (probeForm.authMode === "default_azure")
                              ? { user: "" }
                              : {}),
                          })
                        }
                        data-testid={`radio-fabric-auth-${m}`}
                      />
                      <span>
                        <span className="font-medium">{FABRIC_AUTH_MODE_LABELS[m]}</span>{" "}
                        <span className="text-muted-foreground">
                          — {FABRIC_AUTH_MODE_HELP[m]}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div>
              <Label>
                {probeIsFabric
                  ? probeForm.authMode === "default_azure"
                    ? "Managed identity client ID (optional)"
                    : "Client ID (app registration)"
                  : "User"}
              </Label>
              <Input
                value={probeForm.user}
                onChange={(e) => updateProbeForm({ user: e.target.value })}
                placeholder={
                  probeIsFabric
                    ? probeForm.authMode === "default_azure"
                      ? "Leave blank unless using a user-assigned identity"
                      : "00000000-0000-0000-0000-000000000000"
                    : "vizshift_probe"
                }
                data-testid="input-probe-user"
              />
              {probeIsFabric && probeForm.authMode === "default_azure" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Leave blank for a system-assigned managed identity or
                  AZURE_* environment credentials.
                </p>
              )}
            </div>
            {(!probeIsFabric || probeForm.authMode === "client_secret") && (
              <div>
                <Label>{probeIsFabric ? "Client secret" : "Password"}</Label>
                <Input
                  type="password"
                  value={probeForm.password}
                  onChange={(e) => updateProbeForm({ password: e.target.value })}
                  data-testid="input-probe-password"
                />
                {probeIsEdit && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Re-enter the {probeIsFabric ? "client secret" : "password"} —
                    the existing one is not returned to the browser.
                  </p>
                )}
              </div>
            )}
            {probeIsFabric && probeForm.authMode !== "default_azure" && (
              <div>
                <Label>Tenant ID (Entra directory)</Label>
                <Input
                  value={probeForm.tenantId}
                  onChange={(e) => updateProbeForm({ tenantId: e.target.value })}
                  placeholder="00000000-0000-0000-0000-000000000000"
                  data-testid="input-probe-tenant-id"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  {probeForm.authMode === "certificate"
                    ? "Certificate sign-in needs all three: tenant ID + client ID + certificate."
                    : "Service-principal sign-in needs all three: tenant ID + client ID + client secret."}
                  {probeIsEdit ? " Re-enter the tenant ID when updating." : ""}
                </p>
              </div>
            )}
            {probeIsFabric && probeForm.authMode === "certificate" && (
              <div>
                <Label>Certificate (PEM, with private key)</Label>
                <Textarea
                  value={probeForm.certificatePem}
                  onChange={(e) => updateProbeForm({ certificatePem: e.target.value })}
                  placeholder={"-----BEGIN CERTIFICATE-----\n…\n-----BEGIN PRIVATE KEY-----\n…"}
                  rows={5}
                  className="font-mono text-xs"
                  data-testid="input-probe-certificate-pem"
                />
                {probeEditCertExpiryUnknown && (
                  // Task #438: the row hint promised "re-save to enable
                  // expiry warnings" — make clear that a blank field keeps
                  // the old certificate, whose expiry can't be read, so
                  // re-saving without pasting fixes nothing. Muted like the
                  // row hint: informational, not an alarm.
                  <p
                    className="text-xs text-muted-foreground mt-1"
                    data-testid="text-cert-expiry-unknown-repaste-nudge"
                  >
                    Expiry unknown for the stored certificate, so expiry
                    warnings are off. Paste the certificate again — leaving
                    this blank keeps the old one, whose expiry can&apos;t be
                    read.
                  </p>
                )}
                <p className="text-xs text-muted-foreground mt-1">
                  Paste the certificate and its unencrypted private key as one
                  PEM bundle. Stored encrypted server-side and never echoed
                  back{probeIsEdit ? " — re-paste it when updating" : ""}.
                  Upload the certificate&apos;s public part on the app
                  registration in Entra.
                </p>
              </div>
            )}
            <div>
              <Label>Database (optional)</Label>
              <Input
                value={probeForm.database}
                onChange={(e) => updateProbeForm({ database: e.target.value })}
                placeholder="Override when the registry row has none"
                data-testid="input-probe-database"
              />
              {!probeIsEdit && probeForm.database.trim() !== "" && (
                <p className="text-xs text-muted-foreground mt-1">
                  Inherited from the registry entry — change it only if the
                  probe should sign into a different database.
                </p>
              )}
            </div>
            {!probeIsFabric && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="probe-trust-cert"
                  checked={probeForm.trustServerCertificate}
                  onCheckedChange={(v) =>
                    updateProbeForm({ trustServerCertificate: v === true })
                  }
                  data-testid="checkbox-probe-trust-cert"
                />
                <Label htmlFor="probe-trust-cert" className="text-sm font-normal">
                  Trust server certificate (self-signed CAs — SQL Server, Postgres, MySQL)
                </Label>
              </div>
            )}
            {!probeIsFabric && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="probe-allow-plaintext"
                  checked={probeForm.allowPlaintext}
                  onCheckedChange={(v) =>
                    updateProbeForm({ allowPlaintext: v === true })
                  }
                  data-testid="checkbox-probe-allow-plaintext"
                />
                <Label htmlFor="probe-allow-plaintext" className="text-sm font-normal">
                  Allow unencrypted connection (Postgres/MySQL servers without TLS —
                  otherwise validation fails closed)
                </Label>
              </div>
            )}
          </div>
          {probeTestResult !== null &&
            (() => {
              // Task #413: render the server-computed five-word display —
              // a passing test is a verified sign-in ("Signed in", the only
              // green). Shared classifier only as fallback for cached
              // responses from an older server.
              const display =
                probeTestResult.display ??
                classifyConnectionStatus(
                  probeTestResult.ok ? "ok" : "error",
                  probeTestResult.ok ? "signed_in" : "none",
                );
              const boxClass =
                display.severity === "positive"
                  ? "border-green-500/40 bg-green-500/10"
                  : display.severity === "negative"
                    ? "border-destructive/40 bg-destructive/10"
                    : display.severity === "caution"
                      ? "border-amber-500/40 bg-amber-500/10"
                      : "border-border bg-muted/40";
              return (
                <div
                  className={"rounded-md border px-3 py-2 text-sm " + boxClass}
                  data-testid="probe-test-result"
                >
                  <div className="flex items-center gap-2">
                    <ConnectionStatusBadge display={display} />
                    <span className="text-xs font-normal opacity-70">
                      {probeTestResult.durationMs}ms
                    </span>
                  </div>
                  <div className="text-xs mt-0.5 break-words">
                    {probeTestResult.message}
                  </div>
                </div>
              );
            })()}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setProbeOpen(false)}
              data-testid="button-probe-cancel"
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              onClick={() => testProbeCredMut.mutate()}
              disabled={
                testProbeCredMut.isPending ||
                !probeForm.fingerprint.trim() ||
                !probeForm.user.trim() ||
                !probeForm.password ||
                (probeIsFabric && !probeForm.tenantId.trim())
              }
              data-testid="button-probe-test"
            >
              {testProbeCredMut.isPending ? "Testing…" : "Test"}
            </Button>
            <Button
              onClick={() => saveProbeCredMut.mutate()}
              disabled={
                saveProbeCredMut.isPending ||
                !probeForm.fingerprint.trim() ||
                !probeForm.user.trim() ||
                !probeForm.password ||
                (probeIsFabric && !probeForm.tenantId.trim())
              }
              data-testid="button-probe-save"
            >
              {probeIsEdit ? "Update" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RetargetDialog
        entry={retargetEntry}
        allEntries={entries}
        onClose={() => setRetargetEntry(null)}
        storedCredentialFingerprints={storedCredentialFingerprints}
        onAddCredentials={openAddProbeCred}
        onOpenPreflight={() => {
          // Hand off to the full ladder for the SAVED entry (Task #414).
          const e = retargetEntry;
          setRetargetEntry(null);
          setPreflightEntry(e);
        }}
      />

      {/* Task #414 — full preflight ladder + exportable report */}
      <PreflightDialog
        entry={preflightEntry}
        onClose={() => setPreflightEntry(null)}
      />

      {/* Task #412 — collision dismissal (admin attests same-file) */}
      <Dialog
        open={!!dismissCollisionTarget}
        onOpenChange={(o) => {
          if (!o) setDismissCollisionTarget(null);
        }}
      >
        <DialogContent data-testid="dialog-dismiss-collision">
          <DialogHeader>
            <DialogTitle>Dismiss name-collision warning</DialogTitle>
            <DialogDescription>
              This records that every appearance of{" "}
              <span className="font-mono">{dismissCollisionTarget?.basename}</span> refers to the
              same file. The warning disappears from the supply-chain and registry views, but
              comes back automatically if new conflicting evidence shows up. The dismissal is
              written to the audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="collision-dismiss-note">Note (optional)</Label>
            <Textarea
              id="collision-dismiss-note"
              value={dismissCollisionNote}
              onChange={(e) => setDismissCollisionNote(e.target.value)}
              placeholder="e.g. Both folders hold the same nightly extract"
              maxLength={1000}
              data-testid="input-collision-dismiss-note"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDismissCollisionTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => dismissCollisionTarget && dismissCollisionMut.mutate(dismissCollisionTarget)}
              disabled={dismissCollisionMut.isPending}
              data-testid="button-confirm-dismiss-collision"
            >
              Dismiss warning
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Bulk Import (Task #28) ─────────────────────────────────────────────
type ImportPreviewRow = {
  rowNumber: number;
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
  notes?: string | null;
  existingId?: string;
};
type ImportPreviewSkip = { rowNumber: number; pattern: string | null; reason: string };
/** Task #370 — a (previous → new) fingerprint move in the plan that
 *  strands a stored probe sign-in, with the imported rows that make it.
 *  Server only emits groups with `credentialLost: true`. */
type ImportProbeCredentialLoss = ProbeCredentialImpact & {
  entries: Array<{ rowNumber: number; filenamePattern: string }>;
};
type ImportPreview = {
  dryRun: boolean;
  source?: "qlik_catalog";
  create: ImportPreviewRow[];
  update: ImportPreviewRow[];
  skip: ImportPreviewSkip[];
  counts: { create: number; update: number; skip: number };
  applied?: { created: number; updated: number };
  probeCredentials?: ImportProbeCredentialLoss[];
};
/** Row-level error returned by the import endpoints when a single row
 *  trips a SQL Server constraint and rolls the whole batch back. */
type ImportRowError = {
  rowNumber: number | null;
  phase: "create" | "update";
  pattern: string | null;
  reason: string;
  sqlNumber: number | null;
  sqlMessage: string;
};
type CatalogCredsStatus = {
  configured: boolean;
  baseUrl?: string;
  path?: string;
  keyPreview?: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
  error?: string;
};

function BulkImportPanel({
  onAddCredentials,
}: {
  /** Opens the page-level Add-credentials dialog pre-filled with a
   *  fingerprint (Task #370 — stranded sign-ins after an import). */
  onAddCredentials: (fingerprint: string) => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [rowError, setRowError] = useState<ImportRowError | null>(null);
  const [credsOpen, setCredsOpen] = useState(false);
  const [credsForm, setCredsForm] = useState({
    baseUrl: "",
    apiKey: "",
    path: "/qrs/dataconnection/full",
    xrfKey: "",
  });

  const credsStatus = useQuery<CatalogCredsStatus>({
    queryKey: ["/api/admin/qvd-registry/catalog-credentials"],
  });

  const downloadTemplate = async () => {
    const res = await fetch("/api/admin/qvd-registry/template.csv", {
      credentials: "include",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    if (!res.ok) {
      toast({ title: "Template download failed", variant: "destructive" });
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qvd-registry-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Task #370: mirror the PUT-edit warning (#361) after a committed
   *  import — the inline alert in the result card carries the details
   *  and the Add-credentials buttons; the toast makes sure the downgrade
   *  is never missed. */
  const notifyStrandedSignIns = (json: ImportPreview) => {
    const stranded = json.probeCredentials ?? [];
    if (stranded.length === 0) return;
    const fingerprints = stranded
      .map((l) => l.newFingerprint)
      .filter((fp): fp is string => !!fp);
    toast({
      title: "Stored sign-ins no longer cover some imported entries",
      description: `Add credentials for ${fingerprints.join(", ")} to keep signed-in validation — see the import result for details.`,
      variant: "destructive",
    });
  };

  const uploadCsv = async (confirm: boolean) => {
    if (!csvFile) {
      toast({ title: "Choose a CSV file first", variant: "destructive" });
      return;
    }
    const fd = new FormData();
    fd.append("file", csvFile);
    const url = confirm
      ? "/api/admin/qvd-registry/import?confirm=true"
      : "/api/admin/qvd-registry/import";
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "X-Requested-With": "XMLHttpRequest" },
      body: fd,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (json?.code === "BULK_IMPORT_ROW_REJECTED" && json.rowError) {
        // The whole batch rolled back. Surface the offending row inline
        // (preview banner) and via a toast so the admin can fix that one
        // row in the CSV and retry — no guessing at which line failed.
        setRowError(json.rowError as ImportRowError);
        toast({
          title: "Import rolled back",
          description: `Row ${json.rowError.rowNumber ?? "?"}: ${json.rowError.reason}`,
          variant: "destructive",
        });
        return;
      }
      toast({
        title: confirm ? "Import failed" : "Dry-run failed",
        description: json?.error ?? `HTTP ${res.status}`,
        variant: "destructive",
      });
      return;
    }
    setRowError(null);
    setPreview(json);
    if (confirm) {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      toast({
        title: "Import applied",
        description: `${json.applied?.created ?? 0} created, ${json.applied?.updated ?? 0} updated`,
      });
      notifyStrandedSignIns(json);
      setCsvFile(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const pullCatalog = async (confirm: boolean) => {
    const url = confirm
      ? "/api/admin/qvd-registry/import-from-catalog?confirm=true"
      : "/api/admin/qvd-registry/import-from-catalog";
    // Use raw fetch (not apiRequest) so we can read the structured JSON
    // body on a non-2xx response — `apiRequest` throws a flat
    // `Error("<status>: <text>")` which would strip the row attribution.
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: "{}",
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (json?.code === "BULK_IMPORT_ROW_REJECTED" && json.rowError) {
        setRowError(json.rowError as ImportRowError);
        toast({
          title: "Catalog import rolled back",
          description: `Row ${json.rowError.rowNumber ?? "?"}: ${json.rowError.reason}`,
          variant: "destructive",
        });
        return;
      }
      toast({
        title: confirm ? "Catalog import failed" : "Catalog dry-run failed",
        description: json?.error ?? `HTTP ${res.status}`,
        variant: "destructive",
      });
      return;
    }
    setRowError(null);
    setPreview(json);
    if (confirm) {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
      // Registry writes change the movement-health estate (totals, "not
      // moved yet"); the summary key is not prefix-covered by any registry
      // or snapshot key, so refresh it explicitly.
      queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
      toast({
        title: "Catalog import applied",
        description: `${json.applied?.created ?? 0} created, ${json.applied?.updated ?? 0} updated`,
      });
      notifyStrandedSignIns(json);
    }
  };

  const saveCredsMut = useMutation({
    mutationFn: () =>
      apiRequest("PUT", "/api/admin/qvd-registry/catalog-credentials", {
        baseUrl: credsForm.baseUrl.trim(),
        apiKey: credsForm.apiKey.trim(),
        path: credsForm.path.trim() || undefined,
        xrfKey: credsForm.xrfKey.trim() || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/catalog-credentials"],
      });
      setCredsOpen(false);
      setCredsForm({ ...credsForm, apiKey: "" });
      toast({ title: "Catalog credentials saved" });
    },
    onError: (e: any) =>
      toast({ title: "Save failed", description: e?.message ?? "Error", variant: "destructive" }),
  });

  const clearCredsMut = useMutation({
    mutationFn: () =>
      apiRequest("DELETE", "/api/admin/qvd-registry/catalog-credentials"),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["/api/admin/qvd-registry/catalog-credentials"],
      });
      toast({ title: "Catalog credentials cleared" });
    },
  });

  const renderPreviewRow = (r: ImportPreviewRow, action: "create" | "update") => (
    <TableRow key={`${action}-${r.rowNumber}`} data-testid={`row-preview-${action}-${r.rowNumber}`}>
      <TableCell className="font-mono">{r.filenamePattern}</TableCell>
      <TableCell>
        <Badge variant={action === "create" ? "default" : "secondary"}>{action}</Badge>
      </TableCell>
      <TableCell><Badge variant="outline">{r.upstreamKind}</Badge></TableCell>
      <TableCell className="font-mono text-xs">
        {r.upstreamConfig.server && <div>server: {r.upstreamConfig.server}</div>}
        {r.upstreamConfig.database && <div>db: {r.upstreamConfig.database}</div>}
        {r.upstreamConfig.table && <div>table: {r.upstreamConfig.schema ? `${r.upstreamConfig.schema}.` : ""}{r.upstreamConfig.table}</div>}
        {r.upstreamConfig.dsn && <div>dsn: {r.upstreamConfig.dsn}</div>}
        {r.upstreamConfig.tnsName && <div>tns: {r.upstreamConfig.tnsName}</div>}
        {r.upstreamConfig.serviceName && <div>service: {r.upstreamConfig.serviceName}</div>}
        {r.upstreamConfig.filePath && <div>path: {r.upstreamConfig.filePath}</div>}
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">row {r.rowNumber}</TableCell>
    </TableRow>
  );

  return (
    <div className="space-y-6" data-testid="panel-bulk-import">
      <Card>
        <CardHeader>
          <CardTitle>Bulk import from CSV</CardTitle>
          <CardDescription>
            Upload a CSV with one row per QVD pattern. The system runs a
            dry-run first so you can review what will be created/updated/skipped
            before committing. All-or-nothing inside one transaction on confirm.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center">
            <Button
              variant="outline"
              onClick={downloadTemplate}
              data-testid="button-download-template"
            >
              <Download className="w-4 h-4 mr-2" /> Download template
            </Button>
            <Input
              type="file"
              accept=".csv,text/csv"
              ref={fileRef}
              onChange={(e) => {
                setCsvFile(e.target.files?.[0] ?? null);
                setPreview(null);
              }}
              className="max-w-xs"
              data-testid="input-csv-file"
            />
            <Button
              onClick={() => uploadCsv(false)}
              disabled={!csvFile}
              data-testid="button-csv-dryrun"
            >
              <Upload className="w-4 h-4 mr-2" /> Dry-run
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Pull from Qlik catalog</CardTitle>
            <CardDescription>
              {credsStatus.data?.configured
                ? `Connected to ${credsStatus.data.baseUrl} (key ${credsStatus.data.keyPreview})`
                : "Not configured. Save catalog credentials to enable."}
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setCredsForm({
                  baseUrl: credsStatus.data?.baseUrl ?? "",
                  apiKey: "",
                  path: credsStatus.data?.path ?? "/qrs/dataconnection/full",
                  xrfKey: "",
                });
                setCredsOpen(true);
              }}
              data-testid="button-edit-catalog-creds"
            >
              <KeyRound className="w-4 h-4 mr-2" />
              {credsStatus.data?.configured ? "Update credentials" : "Add credentials"}
            </Button>
            {credsStatus.data?.configured && (
              <Button
                variant="ghost"
                onClick={() => clearCredsMut.mutate()}
                data-testid="button-clear-catalog-creds"
              >
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <Button
            onClick={() => pullCatalog(false)}
            disabled={!credsStatus.data?.configured}
            data-testid="button-catalog-dryrun"
          >
            <Cloud className="w-4 h-4 mr-2" /> Pull from catalog (dry-run)
          </Button>
        </CardContent>
      </Card>

      {rowError && (
        <Alert variant="destructive" data-testid="alert-bulk-row-error">
          <AlertDescription>
            <div className="font-semibold mb-1">
              Import rolled back on row {rowError.rowNumber ?? "?"}
              {rowError.pattern ? ` (${rowError.pattern})` : ""}
            </div>
            <div className="text-sm">
              {rowError.reason}
              {rowError.sqlNumber ? ` — SQL Server error ${rowError.sqlNumber}` : ""}
            </div>
            <div className="mt-2 text-xs opacity-80">
              No rows were written. Fix the row above and retry.
            </div>
          </AlertDescription>
        </Alert>
      )}

      {preview && (
        <Card data-testid="card-import-preview">
          <CardHeader>
            <CardTitle>
              {preview.dryRun ? "Dry-run preview" : "Import applied"}
              {preview.source === "qlik_catalog" && (
                <Badge variant="outline" className="ml-2">from Qlik catalog</Badge>
              )}
            </CardTitle>
            <CardDescription>
              {preview.counts.create} to create · {preview.counts.update} to update ·{" "}
              {preview.counts.skip} skipped
              {preview.applied && (
                <span className="ml-2">
                  · applied: {preview.applied.created} created, {preview.applied.updated} updated
                </span>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(preview.probeCredentials?.length ?? 0) > 0 && (
              <Alert variant="destructive" data-testid="alert-import-cred-loss">
                <KeyRound className="w-4 h-4" />
                <AlertDescription className="space-y-3">
                  <div className="font-semibold">
                    {preview.dryRun
                      ? "This import will strand stored sign-ins"
                      : "Stored sign-ins no longer cover some imported entries"}
                  </div>
                  {(preview.probeCredentials ?? []).map((loss, i) => (
                    <div
                      key={`${loss.previousFingerprint}-${loss.newFingerprint}`}
                      className="space-y-1"
                      data-testid={`cred-loss-${i}`}
                    >
                      <div className="text-sm">
                        {loss.entries.length} entr{loss.entries.length === 1 ? "y" : "ies"}{" "}
                        {preview.dryRun ? "move" : "moved"} off{" "}
                        <code className="px-1">{loss.previousFingerprint}</code> (stored
                        sign-in) to <code className="px-1">{loss.newFingerprint}</code>,
                        which has none — validation{" "}
                        {preview.dryRun ? "will drop" : "drops"} to reachability-only
                        (&quot;sign-in not verified&quot;) until credentials are added.
                      </div>
                      <div className="text-xs opacity-80 font-mono">
                        {loss.entries.slice(0, 6).map((e) => e.filenamePattern).join(", ")}
                        {loss.entries.length > 6 ? ` … +${loss.entries.length - 6} more` : ""}
                      </div>
                      {loss.newFingerprint && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onAddCredentials(loss.newFingerprint!)}
                          data-testid={`button-import-add-creds-${i}`}
                        >
                          <Lock className="w-3 h-3 mr-1" />
                          Add credentials for {loss.newFingerprint}
                        </Button>
                      )}
                    </div>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            {(preview.create.length > 0 || preview.update.length > 0) && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pattern</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Source</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.create.map((r) => renderPreviewRow(r, "create"))}
                  {preview.update.map((r) => renderPreviewRow(r, "update"))}
                </TableBody>
              </Table>
            )}
            {preview.skip.length > 0 && (
              <Alert variant="destructive">
                <AlertDescription>
                  <div className="font-semibold mb-2">Skipped rows:</div>
                  <ul className="list-disc pl-5 space-y-1 text-sm">
                    {preview.skip.map((s, i) => (
                      <li key={i} data-testid={`skip-${s.rowNumber}-${i}`}>
                        row {s.rowNumber}
                        {s.pattern ? ` (${s.pattern})` : ""}: {s.reason}
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            {preview.dryRun && (preview.create.length > 0 || preview.update.length > 0) && (
              <div className="flex gap-2">
                <Button
                  onClick={() =>
                    preview.source === "qlik_catalog" ? pullCatalog(true) : uploadCsv(true)
                  }
                  data-testid="button-confirm-import"
                >
                  <Check className="w-4 h-4 mr-2" />
                  Confirm and apply
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setPreview(null)}
                  data-testid="button-cancel-import"
                >
                  Cancel
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={credsOpen} onOpenChange={setCredsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Qlik catalog credentials</DialogTitle>
            <DialogDescription>
              Stored encrypted server-side. The key is never returned to the
              browser; updating overwrites the stored value.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Base URL</Label>
              <Input
                value={credsForm.baseUrl}
                onChange={(e) => setCredsForm({ ...credsForm, baseUrl: e.target.value })}
                placeholder="https://qlik.example.com"
                data-testid="input-catalog-baseurl"
              />
            </div>
            <div>
              <Label>API key (bearer token)</Label>
              <Input
                type="password"
                value={credsForm.apiKey}
                onChange={(e) => setCredsForm({ ...credsForm, apiKey: e.target.value })}
                data-testid="input-catalog-apikey"
              />
            </div>
            <div>
              <Label>Path (optional)</Label>
              <Input
                value={credsForm.path}
                onChange={(e) => setCredsForm({ ...credsForm, path: e.target.value })}
                data-testid="input-catalog-path"
              />
            </div>
            <div>
              <Label>X-Qlik-Xrfkey (optional)</Label>
              <Input
                value={credsForm.xrfKey}
                onChange={(e) => setCredsForm({ ...credsForm, xrfKey: e.target.value })}
                data-testid="input-catalog-xrfkey"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCredsOpen(false)}>Cancel</Button>
            <Button
              onClick={() => saveCredsMut.mutate()}
              disabled={!credsForm.baseUrl || !credsForm.apiKey || saveCredsMut.isPending}
              data-testid="button-save-catalog-creds"
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
