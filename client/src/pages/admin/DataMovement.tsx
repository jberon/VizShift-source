/**
 * Task #469 — Fabric data movement (admin).
 *
 * Two tiers, matching the server surface:
 *  - Floor (always available): download the per-mapping movement-definition
 *    bundle — the artifact a data engineer drives Fabric Copy jobs from.
 *  - Live mode (optional): once an admin saves a workspace + an Entra
 *    service principal, VizShift creates/runs/monitors the Copy job items
 *    via Microsoft's own API.
 *
 * Honesty rules the UI enforces in wording:
 *  - Movement status is Microsoft's run status, never a local claim.
 *    Nothing reads "moved" without a run id + Completed from the API.
 *  - The one-time source binding happens in the Fabric UI; VizShift shows
 *    the verified tri-state (bound / unbound / unknown), never assumes.
 *  - Source credentials live in customer-owned Fabric connections.
 *  - Run duration derives ONLY from Microsoft's startTimeUtc/endTimeUtc,
 *    never from local clocks (Task #491).
 *  - Arrival verification is presented as exactly what it is: a row-count
 *    parity check of the landing spec's SUGGESTED table against the
 *    converted QVD copy's header count, keyed to one job instance. A
 *    verdict for an older run is labeled as such, never shown as current.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Download, Save, Trash2, Play, RefreshCw, PlusCircle, AlertTriangle, ShieldCheck, ListChecks } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  FABRIC_AUTH_MODES,
  FABRIC_AUTH_MODE_LABELS,
  FABRIC_AUTH_MODE_HELP,
  type FabricAuthMode,
} from "@shared/fabricProbeAuth";
import {
  MOVEMENT_UNVERIFIABLE_REASON_LABELS,
  MOVEMENT_PHI_SURFACE_LABELS,
  MOVEMENT_RERUN_APPEND_CAUTION,
  describeColumnCheck,
  countMultipleOf,
  describeCountMultiple,
  type MovementVerificationRecord,
  type MovementPhiGateInfo,
  type MovementPhiPolicy,
} from "@shared/fabricMovement";
import {
  MOVEMENT_FRESHNESS_LABELS,
  MOVEMENT_FRESHNESS_FILTERS,
  MOVEMENT_NO_STALE_MESSAGE,
  type MovementFreshnessAssessment,
  type MovementFreshnessFilter,
} from "@shared/movementFreshness";
import {
  computeMovementSummary,
  MOVEMENT_SUMMARY_COUNT_LABELS,
  MOVEMENT_VERIFIED_COUNT_HELP,
  MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT,
  MOVEMENT_SUMMARY_API_PATH,
} from "@shared/movementSummary";

interface SupportVerdict {
  status: "supported" | "not_applicable" | "unsupported";
  fabricConnector?: string;
  notes: string[];
}

interface RunState {
  jobInstanceId: string;
  status: string;
  startedAt: string;
  refreshedAt?: string;
  failureReason?: string;
  /** Microsoft-reported timestamps — the ONLY source of the duration shown. */
  startTimeUtc?: string;
  endTimeUtc?: string;
  /** Microsoft's correlation id for this run (support-ticket reference). */
  rootActivityId?: string;
  /** Task #492 — set when the SERVER-side follower gave up on this run
   * after repeated poll failures (cleared by the next successful poll). */
  followerStalledAt?: string;
  followerStalledReason?: string;
}

interface ItemState {
  itemId: string;
  displayName: string;
  workspaceId: string;
  createdAt: string;
  sourceBinding: "bound" | "unbound" | "unknown";
  bindingBasis?: "definition_minimal" | "definition_modified" | "definition_unreadable";
  bindingCheckedAt?: string;
  lastRun?: RunState;
  /** Arrival-verification verdict, keyed to the run it checked (Task #491). */
  verification?: MovementVerificationRecord;
}

interface MappingRow {
  id: string;
  filenamePattern: string;
  kind: string;
  kindLabel: string;
  support: SupportVerdict;
  state: ItemState | null;
  /** Task #493 — server-evaluated PHI gate; the client renders it verbatim. */
  phi?: MovementPhiGateInfo;
  /** Task #500 — server-assessed landing freshness; rendered verbatim,
   * never re-derived client-side. null/absent = not assessed. */
  freshness?: MovementFreshnessAssessment | null;
}

interface CredentialSummary {
  authMode: FabricAuthMode;
  modeLabel: string;
  tenantId?: string;
  clientId?: string;
  hasClientSecret: boolean;
  hasCertificate: boolean;
  certificateNotAfter?: string;
  undecryptable?: boolean;
}

interface StatusResponse {
  config: { workspaceId: string; lakehouseId: string | null; enabled: boolean } | null;
  credential: CredentialSummary | null;
  liveModeReady: boolean;
  mappings: MappingRow[];
  /** Task #508 — server-stated: the landing-facts read failed for THIS
   * response, so freshness is "not assessed" on every row and zero stale
   * findings must not read as all-clear. */
  landingFactsUnavailable?: boolean;
  /** Task #493 — current movement-gate consequence policy (display only). */
  phiMovementPolicy?: MovementPhiPolicy;
}

const QK = ["/api/admin/fabric-movement"] as const;
/** Task #508 — the estate summary the Command Center card, sidebar, and
 * bell consume; movement actions must refresh it alongside the snapshot. */
const SUMMARY_QK = [MOVEMENT_SUMMARY_API_PATH] as const;

// ─── Task #492 — bulk actions across the whole estate ───────────────────

interface BulkCreateResponse {
  ok: boolean;
  results: Array<{
    mappingId: string;
    filenamePattern: string;
    outcome: "created" | "adopted" | "refused" | "failed" | "throttled";
    reason?: string;
    itemId?: string;
  }>;
  totals: {
    candidates: number;
    processed: number;
    created: number;
    adopted: number;
    refused: number;
    failed: number;
    throttled: number;
    remaining: number;
  };
  auditWarning?: string;
}

interface BulkRunResponse {
  ok: boolean;
  results: Array<{
    mappingId: string;
    filenamePattern: string;
    outcome: "started" | "refused" | "failed" | "throttled";
    reason?: string;
    jobInstanceId?: string;
  }>;
  totals: {
    candidates: number;
    processed: number;
    started: number;
    refused: number;
    failed: number;
    throttled: number;
    remaining: number;
  };
  auditWarning?: string;
}

type BulkReport =
  | { kind: "create"; body: BulkCreateResponse }
  | { kind: "run"; scope?: "stale"; body: BulkRunResponse };

function bulkOutcomeBadge(outcome: string) {
  const tone =
    outcome === "created" || outcome === "adopted" || outcome === "started"
      ? "border-green-600 text-green-700 dark:text-green-400"
      : outcome === "refused"
        ? "border-amber-600 text-amber-700 dark:text-amber-400"
        : outcome === "throttled"
          ? // Task #507 — informational, not the item's fault: Microsoft
            // asked us to slow down and the item stays eligible.
            "border-blue-600 text-blue-700 dark:text-blue-400"
          : "border-red-600 text-red-700 dark:text-red-400";
  return (
    <Badge variant="outline" className={tone}>
      {outcome}
    </Badge>
  );
}

function bulkTotalsLine(report: BulkReport): string {
  const t = report.body.totals;
  const head = `${t.processed} of ${t.candidates} processed`;
  // Task #507 — throttled is counted apart from failed: Microsoft asked
  // us to slow down; those mappings stay eligible and Continue retries them.
  const throttledNote = t.throttled > 0 ? `, ${t.throttled} throttled by Microsoft` : "";
  const tail = t.remaining > 0 ? ` — ${t.remaining} not attempted yet (use Continue)` : "";
  if (report.kind === "create") {
    const c = report.body.totals;
    return `${head}: ${c.created} created, ${c.adopted} adopted, ${c.refused} refused, ${c.failed} failed${throttledNote}${tail}`;
  }
  const r = report.body.totals;
  return `${head}: ${r.started} started, ${r.refused} refused, ${r.failed} failed${throttledNote}${tail}`;
}

/**
 * A Continue pass ACCUMULATES into the open report — earlier rows are
 * facts and must not vanish ("nothing summarized away"). First outcome
 * per mapping wins: a run started in pass 1 must not be rewritten by a
 * later pass's "refused — already in progress" for the same mapping.
 *
 * ONE exception (Task #507): "throttled" is explicitly non-terminal —
 * nothing happened for that mapping and it stays eligible — so a later
 * pass's outcome for the same mapping supersedes the throttled row.
 */
function mergeBulkReport(prev: BulkReport | null, next: BulkReport): BulkReport {
  if (!prev || prev.kind !== next.kind) return next;
  if (prev.kind === "create" && next.kind === "create") {
    const retried = new Set(next.body.results.map((r) => r.mappingId));
    const kept = prev.body.results.filter(
      (r) => r.outcome !== "throttled" || !retried.has(r.mappingId),
    );
    const seen = new Set(kept.map((r) => r.mappingId));
    const results = [...kept, ...next.body.results.filter((r) => !seen.has(r.mappingId))];
    const n = (o: string) => results.filter((r) => r.outcome === o).length;
    return {
      kind: "create",
      body: {
        ok: prev.body.ok && next.body.ok,
        results,
        totals: {
          candidates: Math.max(
            prev.body.totals.candidates,
            results.length + next.body.totals.remaining,
          ),
          processed: results.length,
          created: n("created"),
          adopted: n("adopted"),
          refused: n("refused"),
          failed: n("failed"),
          throttled: n("throttled"),
          remaining: next.body.totals.remaining,
        },
      },
    };
  }
  if (prev.kind === "run" && next.kind === "run") {
    const retried = new Set(next.body.results.map((r) => r.mappingId));
    const kept = prev.body.results.filter(
      (r) => r.outcome !== "throttled" || !retried.has(r.mappingId),
    );
    const seen = new Set(kept.map((r) => r.mappingId));
    const results = [...kept, ...next.body.results.filter((r) => !seen.has(r.mappingId))];
    const n = (o: string) => results.filter((r) => r.outcome === o).length;
    const scope = next.scope ?? prev.scope;
    return {
      kind: "run",
      // A stale-scoped report stays labeled as such across Continue
      // batches — the scope never silently widens in the dialog.
      ...(scope ? { scope } : {}),
      body: {
        ok: prev.body.ok && next.body.ok,
        results,
        totals: {
          candidates: Math.max(
            prev.body.totals.candidates,
            results.length + next.body.totals.remaining,
          ),
          processed: results.length,
          started: n("started"),
          refused: n("refused"),
          failed: n("failed"),
          throttled: n("throttled"),
          remaining: next.body.totals.remaining,
        },
      },
    };
  }
  return next;
}

// ─── Task #484 — pre-create workspace-access check ──────────────────────

type AccessClassification = "auth" | "tenant_setting" | "permissions" | "unreachable" | "unknown";

interface AccessCheckResult {
  status: "ok" | "failed";
  workspaceId: string;
  checkedAt: string;
  /** Present on ok — states exactly what the pass proves (and can't). */
  note?: string;
  classification?: AccessClassification;
  /** The specific fix, single-sourced on the server. */
  guidance?: string;
  /** Verbatim Fabric/Entra error (PEM-scrubbed server-side). */
  detail?: string;
}

interface AccessCheckResponse {
  ok: boolean;
  result: AccessCheckResult;
  auditWarning?: string;
}

const ACCESS_CLASSIFICATION_LABELS: Record<AccessClassification, string> = {
  auth: "Entra sign-in failed",
  tenant_setting: "Blocked by tenant setting",
  permissions: "Workspace permissions",
  unreachable: "Fabric API unreachable",
  unknown: "Unclassified Fabric error",
};

function supportBadge(s: SupportVerdict) {
  if (s.status === "supported") {
    return <Badge variant="outline" className="border-green-600 text-green-700 dark:text-green-400">Copy job: {s.fabricConnector}</Badge>;
  }
  if (s.status === "not_applicable") {
    return <Badge variant="outline">Already in Fabric</Badge>;
  }
  return <Badge variant="outline" className="border-amber-600 text-amber-700 dark:text-amber-400">Manual — no verified connector</Badge>;
}

// ─── Task #493 — PHI-aware movement gate ────────────────────────────────
//
// The server is the only decision-maker: every create/run path re-evaluates
// the gate server-side no matter what this UI shows. The badge, the disabled
// buttons, and the acknowledgment dialog only mirror the server's verdict
// (`m.phi`) — trigger labels, surface labels, and the limits note all arrive
// server-sent; the client never classifies anything itself.

function phiGateBlocks(m: MappingRow): boolean {
  return !!m.phi && m.phi.gate !== "allow";
}

function phiGateReason(m: MappingRow): string | undefined {
  if (!phiGateBlocks(m)) return undefined;
  return m.phi?.reason ?? "The PHI check refused movement for this mapping.";
}

function phiBadge(m: MappingRow) {
  const phi = m.phi;
  if (!phi) {
    return (
      <Badge variant="outline" data-testid={`badge-phi-${m.id}`}>
        PHI check unavailable
      </Badge>
    );
  }
  const c = phi.classification;
  if (c.status === "error") {
    return (
      <Badge
        variant="outline"
        className="border-red-600 text-red-700 dark:text-red-400"
        data-testid={`badge-phi-${m.id}`}
        title={phi.reason}
      >
        PHI check failed — movement refused
      </Badge>
    );
  }
  if (c.status === "flagged") {
    const hits = c.triggers.reduce((n, t) => n + t.count, 0);
    if (phi.gate === "block") {
      return (
        <Badge
          variant="outline"
          className="border-red-600 text-red-700 dark:text-red-400"
          data-testid={`badge-phi-${m.id}`}
          title={phi.reason}
        >
          PHI indicators ({hits}) — blocked by policy
        </Badge>
      );
    }
    if (phi.gate === "require_ack") {
      return (
        <Badge
          variant="outline"
          className="border-amber-600 text-amber-700 dark:text-amber-400"
          data-testid={`badge-phi-${m.id}`}
          title={phi.reason}
        >
          PHI indicators ({hits}) — acknowledgment needed
        </Badge>
      );
    }
    return (
      <Badge
        variant="outline"
        className="border-amber-600 text-amber-700 dark:text-amber-400"
        data-testid={`badge-phi-${m.id}`}
        title={
          phi.acknowledgment
            ? `Acknowledged by ${phi.acknowledgment.acknowledgedBy ?? "an authorized user"}`
            : undefined
        }
      >
        PHI indicators ({hits}) — acknowledged
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="border-green-600 text-green-700 dark:text-green-400"
      data-testid={`badge-phi-${m.id}`}
      title={phi.limitsNote}
    >
      No PHI indicators found
    </Badge>
  );
}

function bindingBadge(item: ItemState) {
  // A definition read-back can only prove "still empty" or "changed" —
  // never that a SOURCE specifically is bound (schemas are undocumented),
  // so "bound" is unreachable today and the Completed run is the proof.
  if (item.sourceBinding === "bound") {
    return <Badge variant="outline" className="border-green-600 text-green-700 dark:text-green-400">Source bound</Badge>;
  }
  if (item.sourceBinding === "unbound") {
    return <Badge variant="outline" className="border-amber-600 text-amber-700 dark:text-amber-400">Not bound yet — definition still empty</Badge>;
  }
  if (item.bindingBasis === "definition_modified") {
    return <Badge variant="outline" className="border-blue-600 text-blue-700 dark:text-blue-400">Changed in Fabric — confirm binding there</Badge>;
  }
  return <Badge variant="outline">Binding unknown</Badge>;
}

// ─── Auto-follow: client-side polling of an in-flight run (Task #479) ───
//
// While a mapping's last run is NotStarted/InProgress (and live mode is
// ready), the page follows it by calling the same per-mapping status
// endpoint the Refresh button uses, so the run badge flips to
// Completed/Failed the moment Microsoft reports it. The honesty contract
// is untouched: status still comes only from Microsoft's job API via the
// server, which CAS-writes state and audits each transition exactly once
// no matter who polls.
//
// The polling loop is deliberately conservative:
//  - first check a few seconds after an active run appears, then every 20s;
//  - exponential backoff on consecutive failures (40s, then the 60s cap),
//    tracked explicitly in the loop — TanStack's failureCount resets per
//    fetch so it cannot count consecutive poll failures (see
//    .agents/memory/tanstack-failurecount-reset.md) — and this loop is a
//    plain timer chain, not a query, precisely so the POST never fires at
//    times we don't control;
//  - gives up after 3 consecutive failures with one destructive toast
//    (no per-poll toast spam); manual Refresh keeps working and, when it
//    succeeds, restarts the follower with a fresh failure budget;
//  - fully pauses while the tab is hidden and resumes on visibility.
const AUTO_FOLLOW_ACTIVE_STATUSES = new Set(["NotStarted", "InProgress"]);
const RUN_TERMINAL_TOAST_STATUSES = new Set(["Completed", "Failed", "Cancelled", "Deduped"]);
const AUTO_FOLLOW_FIRST_DELAY_MS = 5_000;
const AUTO_FOLLOW_BASE_MS = 20_000;
const AUTO_FOLLOW_MAX_MS = 60_000;
const AUTO_FOLLOW_RESUME_MS = 1_000;
const AUTO_FOLLOW_GIVE_UP_AFTER = 3;

function AutoFollowRun({
  mappingId,
  jobInstanceId,
  filenamePattern,
  manualRefreshPending,
  onRunCompleted,
}: {
  mappingId: string;
  jobInstanceId: string;
  filenamePattern: string;
  manualRefreshPending: boolean;
  /** Fired at most once, when THIS followed run reaches Completed —
   * the parent uses it to kick off arrival verification automatically. */
  onRunCompleted?: () => void;
}) {
  const { toast } = useToast();
  const [paused, setPaused] = useState(false);
  // Latest-value ref so the timer loop sees the current manual-refresh
  // state without restarting the effect (and its timers) on every render.
  const manualPendingRef = useRef(manualRefreshPending);
  manualPendingRef.current = manualRefreshPending;
  const onCompletedRef = useRef(onRunCompleted);
  onCompletedRef.current = onRunCompleted;

  useEffect(() => {
    let stopped = false;
    let inFlight = false;
    let failures = 0; // consecutive poll failures — reset on every success
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = (delayMs: number) => {
      if (stopped || document.hidden) return; // visibility handler resumes
      clearTimer();
      timer = window.setTimeout(() => {
        timer = null;
        void poll();
      }, delayMs);
    };

    const poll = async () => {
      if (stopped || document.hidden) return;
      if (inFlight || manualPendingRef.current) {
        // A manual Refresh (or a straggling tick) is already asking
        // Fabric — don't double up, just try again next interval.
        schedule(AUTO_FOLLOW_BASE_MS);
        return;
      }
      inFlight = true;
      try {
        // statusOnly: the 20-second cadence only needs the run status —
        // skipping the definition read halves the Fabric calls per poll
        // (manual Refresh stays a full read, binding check included).
        const r = await apiRequest(
          "POST",
          `/api/admin/fabric-movement/items/${encodeURIComponent(mappingId)}/status`,
          { statusOnly: true },
        );
        const body = (await r.json()) as {
          state?: {
            lastRun?: { jobInstanceId?: string; status?: string } | null;
            verification?: { jobInstanceId?: string } | null;
          } | null;
        };
        if (stopped) return;
        failures = 0;
        void queryClient.invalidateQueries({ queryKey: QK });
        void queryClient.invalidateQueries({ queryKey: SUMMARY_QK });
        const run = body.state?.lastRun ?? null;
        if (run && run.jobInstanceId !== jobInstanceId) {
          // A newer run raced in — this follower is stale; the re-keyed
          // replacement takes over once the snapshot refetch lands.
          stopped = true;
          return;
        }
        if (run?.status && !AUTO_FOLLOW_ACTIVE_STATUSES.has(run.status)) {
          stopped = true; // terminal — the refetched snapshot unmounts us
          if (RUN_TERMINAL_TOAST_STATUSES.has(run.status)) {
            toast({
              title: `Run ${run.status}`,
              description: `${filenamePattern} — status reported by Fabric.`,
              ...(run.status === "Failed" || run.status === "Cancelled"
                ? { variant: "destructive" as const }
                : {}),
            });
          }
          // Completed (not Deduped/Failed/Cancelled) → hand off to the
          // parent exactly once so arrival verification starts by itself.
          // UNLESS the response already carries a verdict for this exact
          // run — the server-side follower (Task #492) may have caught
          // the completion first and verified; re-verifying would just
          // re-count the same table.
          if (run.status === "Completed") {
            const alreadyVerified =
              body.state?.verification?.jobInstanceId === jobInstanceId;
            if (!alreadyVerified) onCompletedRef.current?.();
          }
          return;
        }
        schedule(AUTO_FOLLOW_BASE_MS);
      } catch (e) {
        if (stopped) return;
        failures += 1;
        if (failures >= AUTO_FOLLOW_GIVE_UP_AFTER) {
          stopped = true;
          setPaused(true);
          toast({
            title: "Auto-refresh paused",
            description: `${filenamePattern}: ${e instanceof Error ? e.message : String(e)} — use Refresh to retry.`,
            variant: "destructive",
          });
          return;
        }
        schedule(Math.min(AUTO_FOLLOW_BASE_MS * 2 ** failures, AUTO_FOLLOW_MAX_MS));
      } finally {
        inFlight = false;
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        clearTimer();
        return;
      }
      if (!stopped && timer === null && !inFlight) schedule(AUTO_FOLLOW_RESUME_MS);
    };
    document.addEventListener("visibilitychange", onVisibility);
    schedule(AUTO_FOLLOW_FIRST_DELAY_MS);

    return () => {
      stopped = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mappingId, jobInstanceId, filenamePattern, toast]);

  if (paused) {
    return (
      <div
        className="text-xs text-amber-700 dark:text-amber-400"
        data-testid={`text-autofollow-paused-${mappingId}`}
      >
        Auto-refresh paused — use Refresh to retry
      </div>
    );
  }
  return (
    <div className="text-xs text-muted-foreground" data-testid={`text-autofollow-${mappingId}`}>
      Following run — auto-refreshing from Fabric
    </div>
  );
}

/** Duration from Microsoft's two timestamps ONLY — null when either is missing. */
function formatRunDuration(run: RunState): string | null {
  if (!run.startTimeUtc || !run.endTimeUtc) return null;
  const ms = Date.parse(run.endTimeUtc) - Date.parse(run.startTimeUtc);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 1) return "under 1s";
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function runBadge(run: RunState | undefined) {
  if (!run) return <span className="text-muted-foreground text-sm">Never run</span>;
  const tone =
    run.status === "Completed"
      ? "border-green-600 text-green-700 dark:text-green-400"
      : run.status === "Failed" || run.status === "Cancelled"
        ? "border-red-600 text-red-700 dark:text-red-400"
        : "border-blue-600 text-blue-700 dark:text-blue-400";
  const duration = formatRunDuration(run);
  return (
    <div className="space-y-1">
      <Badge variant="outline" className={tone}>Run {run.status}</Badge>
      <div className="text-xs text-muted-foreground font-mono" data-testid={`text-run-id`}>{run.jobInstanceId}</div>
      {duration ? (
        <div className="text-xs text-muted-foreground" data-testid="text-run-duration">
          Ran {duration} (Microsoft's timestamps)
        </div>
      ) : null}
      {run.failureReason ? (
        <div className="text-xs text-red-700 dark:text-red-400 max-w-[320px] break-words">{run.failureReason}</div>
      ) : null}
      {run.followerStalledAt && AUTO_FOLLOW_ACTIVE_STATUSES.has(run.status) ? (
        <div
          className="text-xs text-amber-700 dark:text-amber-400 max-w-[320px] break-words"
          data-testid="text-follower-stalled"
        >
          Server-side follow-up paused after repeated poll failures
          {run.followerStalledReason ? ` — ${run.followerStalledReason}` : ""}. Refresh retries.
        </div>
      ) : null}
    </div>
  );
}

/**
 * Verdict display rules (honesty): a verdict is shown as CURRENT only
 * when its jobInstanceId equals the last run's; anything else is labeled
 * as belonging to an earlier run. Wording always names the two things
 * compared — the suggested destination table and the converted QVD
 * copy's header count — because that is all the check proves.
 */
function VerificationSummary({ m }: { m: MappingRow }) {
  const run = m.state?.lastRun;
  const v = m.state?.verification;
  if (!run) return null;
  const current = v && v.jobInstanceId === run.jobInstanceId ? v : null;
  if (current) {
    // Task #506 — column-check and append-hypothesis sentences come from
    // the shared module verbatim; the client never re-words a verdict.
    const columnsSentence = current.columnCheck ? describeColumnCheck(current.columnCheck) : null;
    const multiple = countMultipleOf(current);
    if (current.verdict === "verified") {
      return (
        <div className="space-y-1">
          <Badge
            variant="outline"
            className="border-green-600 text-green-700 dark:text-green-400"
            data-testid={`badge-verification-${m.id}`}
          >
            Rows verified: {current.countedRows?.toLocaleString()}
          </Badge>
          <div className="text-xs text-muted-foreground max-w-[320px]" data-testid={`text-verification-note-${m.id}`}>
            {current.destinationTable} matches the converted QVD copy's header count. Parity
            check only — the estate may have refreshed since that copy.
          </div>
          {columnsSentence ? (
            <div className="text-xs text-muted-foreground max-w-[320px]" data-testid={`text-verification-columns-${m.id}`}>
              {columnsSentence}
            </div>
          ) : null}
          {current.columnCheck?.reasonDetail ? (
            <div
              className="text-xs text-muted-foreground font-mono max-w-[320px] break-words"
              data-testid={`text-verification-columns-detail-${m.id}`}
            >
              {current.columnCheck.reasonDetail}
            </div>
          ) : null}
        </div>
      );
    }
    if (current.verdict === "mismatch") {
      const countsEqual =
        typeof current.countedRows === "number" && current.countedRows === current.expectedRows;
      return (
        <div className="space-y-1">
          <Badge
            variant="outline"
            className="border-red-600 text-red-700 dark:text-red-400"
            data-testid={`badge-verification-${m.id}`}
          >
            {countsEqual ? (
              <>Columns differ — rows matched: {current.countedRows?.toLocaleString()}</>
            ) : (
              <>Row mismatch: {current.countedRows?.toLocaleString()} counted, {current.expectedRows?.toLocaleString()} expected</>
            )}
          </Badge>
          <div className="text-xs text-muted-foreground max-w-[320px]" data-testid={`text-verification-note-${m.id}`}>
            {countsEqual ? (
              <>
                Row count matched the converted QVD copy's header, but the landed columns differ
                from that header — details below.
              </>
            ) : (
              <>
                {current.destinationTable} vs the converted QVD copy's header. That copy may predate
                estate refreshes, and the counted table is the suggested name — the Copy job's bound
                destination may differ.
              </>
            )}
          </div>
          {multiple !== null ? (
            <div className="text-xs text-muted-foreground max-w-[320px]" data-testid={`text-verification-multiple-${m.id}`}>
              {describeCountMultiple(multiple)}
            </div>
          ) : null}
          {columnsSentence ? (
            <div className="text-xs text-muted-foreground max-w-[320px]" data-testid={`text-verification-columns-${m.id}`}>
              {columnsSentence}
            </div>
          ) : null}
          {current.columnCheck?.reasonDetail ? (
            <div
              className="text-xs text-muted-foreground font-mono max-w-[320px] break-words"
              data-testid={`text-verification-columns-detail-${m.id}`}
            >
              {current.columnCheck.reasonDetail}
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <div className="space-y-1">
        <Badge
          variant="outline"
          className="border-amber-600 text-amber-700 dark:text-amber-400"
          data-testid={`badge-verification-${m.id}`}
        >
          Not verifiable
        </Badge>
        <div className="text-xs text-muted-foreground max-w-[320px]" data-testid={`text-verification-note-${m.id}`}>
          {current.reason ? MOVEMENT_UNVERIFIABLE_REASON_LABELS[current.reason] : "No reason recorded."}
        </div>
        {current.reasonDetail ? (
          <div
            className="text-xs text-muted-foreground font-mono max-w-[320px] break-words"
            data-testid={`text-verification-detail-${m.id}`}
          >
            {current.reasonDetail}
          </div>
        ) : null}
      </div>
    );
  }
  if (run.status === "Completed") {
    return (
      <div className="text-xs text-muted-foreground" data-testid={`text-verification-pending-${m.id}`}>
        Arrival not verified yet{v ? " (a verdict exists for an earlier run)" : ""}
      </div>
    );
  }
  return v ? (
    <div className="text-xs text-muted-foreground" data-testid={`text-verification-stale-${m.id}`}>
      Earlier run's verdict: {v.verdict} — does not describe this run
    </div>
  ) : null;
}

/**
 * Task #500 — landing freshness. The verdict, basis, and sentence are all
 * server-assessed from persisted facts and rendered verbatim here; the
 * client never composes its own freshness claim. No assessment → nothing.
 */
function FreshnessSummary({ m }: { m: MappingRow }) {
  const f = m.freshness;
  if (!f) return null;
  const tone =
    f.verdict === "stale"
      ? "border-amber-600 text-amber-700 dark:text-amber-400"
      : f.verdict === "fresh"
        ? "border-green-600 text-green-700 dark:text-green-400"
        : "text-muted-foreground";
  return (
    <div className="space-y-1">
      <Badge variant="outline" className={tone} data-testid={`badge-freshness-${m.id}`}>
        {MOVEMENT_FRESHNESS_LABELS[f.verdict]}
      </Badge>
      <div
        className="text-xs text-muted-foreground max-w-[320px]"
        data-testid={`text-freshness-note-${m.id}`}
      >
        {f.note}
      </div>
    </div>
  );
}

export default function DataMovementAdmin() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<StatusResponse>({ queryKey: QK });

  const config = data?.config ?? null;
  const credential = data?.credential ?? null;
  const mappings = data?.mappings ?? [];

  const [workspaceId, setWorkspaceId] = useState("");
  const [lakehouseId, setLakehouseId] = useState("");
  const [enabled, setEnabled] = useState(false);

  // Bumped per mapping on a successful manual Refresh — re-keys that
  // mapping's AutoFollowRun so a paused follower restarts with a fresh
  // failure budget (the manual success just proved the endpoint works).
  const [followResets, setFollowResets] = useState<Record<string, number>>({});

  // Task #484 — ephemeral access-check verdict. Deliberately NOT persisted:
  // a stored badge could silently go stale against live Fabric, so it lasts
  // only until the page unmounts or the config/credential changes.
  const [accessCheck, setAccessCheck] = useState<AccessCheckResult | null>(null);

  const [authMode, setAuthMode] = useState<FabricAuthMode>("client_secret");
  const [tenantId, setTenantId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [certificatePem, setCertificatePem] = useState("");

  useEffect(() => {
    if (!config) return;
    setWorkspaceId(config.workspaceId);
    setLakehouseId(config.lakehouseId ?? "");
    setEnabled(config.enabled);
  }, [config]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: QK });
    void queryClient.invalidateQueries({ queryKey: SUMMARY_QK });
  };
  const fail = (title: string) => (e: Error) =>
    toast({ title, description: e.message, variant: "destructive" });
  // The server discloses two kinds of degradation in otherwise-successful
  // responses; both are operator-actionable, so neither may be dropped:
  //  - stateWarning: the Fabric-side action happened but recording it
  //    locally lost a concurrent-update race (refresh reconciles);
  //  - auditWarning: the tamper-evident audit append failed.
  const surfaceWarnings = (body: { stateWarning?: string; auditWarning?: string }) => {
    if (body.stateWarning) {
      toast({ title: "Recorded with a warning", description: body.stateWarning, variant: "destructive" });
    }
    if (body.auditWarning) {
      toast({ title: "Audit warning", description: body.auditWarning, variant: "destructive" });
    }
  };

  const saveConfig = useMutation({
    mutationFn: async () => {
      const r = await apiRequest("PUT", "/api/admin/fabric-movement/config", {
        workspaceId: workspaceId.trim(),
        lakehouseId: lakehouseId.trim() ? lakehouseId.trim() : null,
        enabled,
      });
      return r.json();
    },
    onSuccess: () => {
      invalidate();
      setAccessCheck(null); // verdict was for the old config
      toast({ title: "Movement configuration saved" });
    },
    onError: fail("Could not save configuration"),
  });

  const saveCredential = useMutation({
    mutationFn: async () => {
      const r = await apiRequest("PUT", "/api/admin/fabric-movement/credential", {
        authMode,
        tenantId: tenantId.trim() || undefined,
        clientId: clientId.trim() || undefined,
        clientSecret: clientSecret || undefined,
        certificatePem: certificatePem || undefined,
      });
      return r.json();
    },
    onSuccess: () => {
      setClientSecret("");
      setCertificatePem("");
      invalidate();
      setAccessCheck(null); // verdict was for the old credential
      toast({ title: "Credential stored (encrypted)" });
    },
    onError: fail("Could not store credential"),
  });

  const deleteCredential = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", "/api/admin/fabric-movement/credential")).json(),
    onSuccess: () => {
      invalidate();
      setAccessCheck(null);
      toast({ title: "Credential removed" });
    },
    onError: fail("Could not remove credential"),
  });

  // Task #484 — read-only pre-flight with the STORED credential: lists the
  // workspace's items so a wrong role / disabled tenant setting / broken
  // sign-in is caught and explained BEFORE any Copy job create.
  const checkAccess = useMutation({
    mutationFn: async (): Promise<AccessCheckResponse> =>
      (await apiRequest("POST", "/api/admin/fabric-movement/check-access")).json(),
    onSuccess: (body) => {
      setAccessCheck(body.result);
      if (body.auditWarning) {
        toast({ title: "Audit warning", description: body.auditWarning, variant: "destructive" });
      }
      if (body.result.status === "ok") {
        toast({
          title: "Workspace reachable",
          description: "The stored service principal listed the workspace's items.",
        });
      } else {
        toast({
          title: "Fabric access check failed",
          description: body.result.guidance,
          variant: "destructive",
        });
      }
    },
    onError: fail("Could not run the access check"),
  });

  const createItem = useMutation({
    mutationFn: async (mappingId: string) =>
      (await apiRequest("POST", "/api/admin/fabric-movement/items", { mappingId })).json(),
    onSuccess: (body: { note?: string; auditWarning?: string }) => {
      invalidate();
      toast({ title: "Copy job created in Fabric", description: body.note });
      surfaceWarnings(body);
    },
    onError: fail("Fabric did not create the item"),
  });

  const runItem = useMutation({
    mutationFn: async (mappingId: string) =>
      (await apiRequest("POST", `/api/admin/fabric-movement/items/${encodeURIComponent(mappingId)}/run`)).json(),
    onSuccess: (body: { note?: string; stateWarning?: string; auditWarning?: string }) => {
      invalidate();
      toast({ title: "Run accepted by Fabric", description: body.note });
      surfaceWarnings(body);
    },
    onError: fail("Fabric did not accept the run"),
  });

  const refreshStatus = useMutation({
    mutationFn: async (mappingId: string) =>
      (await apiRequest("POST", `/api/admin/fabric-movement/items/${encodeURIComponent(mappingId)}/status`)).json(),
    onSuccess: (body: { bindingCheckError?: string; auditWarning?: string }, mappingId: string) => {
      invalidate();
      setFollowResets((s) => ({ ...s, [mappingId]: (s[mappingId] ?? 0) + 1 }));
      if (body.bindingCheckError) {
        toast({
          title: "Run status refreshed; binding check failed",
          description: body.bindingCheckError,
          variant: "destructive",
        });
      } else {
        toast({ title: "Status refreshed from Fabric" });
      }
      surfaceWarnings(body);
    },
    onError: fail("Could not refresh from Fabric"),
  });

  // Task #491 — arrival verification. The server does the honest work
  // (count over the lakehouse SQL endpoint, compare to the converted QVD
  // copy's header count, persist keyed to the exact run); the client only
  // relays the verdict. Fired manually via the button, and automatically
  // once when a followed run reaches Completed.
  const verifyItem = useMutation({
    mutationFn: async (mappingId: string) =>
      (await apiRequest(
        "POST",
        `/api/admin/fabric-movement/items/${encodeURIComponent(mappingId)}/verify`,
      )).json() as Promise<{
        ok: boolean;
        verification: MovementVerificationRecord;
        stateWarning?: string;
        auditWarning?: string;
      }>,
    onSuccess: (body) => {
      invalidate();
      const v = body.verification;
      if (v.verdict === "verified") {
        toast({
          title: "Row count verified",
          description: `${v.destinationTable}: ${v.countedRows?.toLocaleString()} rows — matches the converted QVD copy's header count.`,
        });
      } else if (v.verdict === "mismatch") {
        // Task #506 — a mismatch can now be column-driven with EQUAL
        // counts; calling that a row-count mismatch would be false. The
        // column evidence sentence comes from the shared module verbatim.
        const countsEqual =
          typeof v.countedRows === "number" && v.countedRows === v.expectedRows;
        toast({
          title: countsEqual ? "Columns differ — row count matched" : "Row-count mismatch",
          description:
            countsEqual && v.columnCheck
              ? describeColumnCheck(v.columnCheck)
              : `${v.destinationTable}: counted ${v.countedRows?.toLocaleString()}, expected ${v.expectedRows?.toLocaleString()} from the converted QVD copy's header.`,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Arrival could not be verified",
          description: v.reason ? MOVEMENT_UNVERIFIABLE_REASON_LABELS[v.reason] : undefined,
        });
      }
      surfaceWarnings(body);
    },
    onError: fail("Verification did not run"),
  });

  // Task #493 — PHI acknowledgment dialog. The dialog re-reads the LIVE
  // row from the latest snapshot (not the click-time copy) so a policy
  // change or re-evaluation between opening and submitting is visible.
  const [ackTargetId, setAckTargetId] = useState<string | null>(null);
  const [ackNote, setAckNote] = useState("");

  const acknowledgePhi = useMutation({
    mutationFn: async (vars: { mappingId: string; signature: string; note?: string }) =>
      (
        await apiRequest(
          "POST",
          `/api/admin/fabric-movement/phi/${encodeURIComponent(vars.mappingId)}/acknowledge`,
          { signature: vars.signature, note: vars.note },
        )
      ).json(),
    onSuccess: (body: { auditWarning?: string }) => {
      invalidate();
      setAckTargetId(null);
      setAckNote("");
      toast({
        title: "PHI findings acknowledged",
        description:
          "Recorded in the audit chain. Movement for this mapping stays unlocked until its fields, script, or metadata change.",
      });
      surfaceWarnings(body);
    },
    onError: fail("Could not record the acknowledgment"),
  });

  // Task #492 — bulk actions. Same server-side rules as the single
  // buttons, applied to the whole estate; per-mapping outcomes come back
  // itemized and are shown in a results dialog.
  const [bulkReport, setBulkReport] = useState<BulkReport | null>(null);
  /** Which bulk-run button was pressed last — label state only; the
   * request body, not this flag, is what scopes the server action. */
  const [staleRunRequested, setStaleRunRequested] = useState(false);
  // Task #506/#512 — ANY re-move of already-landed data fires only after
  // the shared append caution is confirmed: the stale bulk re-run, an
  // unscoped bulk run that includes landed mappings, and the single Run
  // button on a mapping whose last run completed. First-time moves (no
  // completed run) never see the dialog.
  const [rerunConfirm, setRerunConfirm] = useState<
    | { scope: "stale" }
    | { scope: "bulk" }
    | { scope: "single"; mappingId: string; filenamePattern: string }
    | null
  >(null);

  const bulkCreate = useMutation({
    mutationFn: async (): Promise<BulkCreateResponse> =>
      (await apiRequest("POST", "/api/admin/fabric-movement/items/bulk-create")).json(),
    onSuccess: (body) => {
      invalidate();
      setBulkReport((prev) => mergeBulkReport(prev, { kind: "create", body }));
      surfaceWarnings(body);
    },
    onError: fail("Bulk create did not run"),
  });

  const bulkRun = useMutation({
    mutationFn: async (opts: { staleOnly?: boolean } | void): Promise<BulkRunResponse> =>
      (
        await apiRequest(
          "POST",
          "/api/admin/fabric-movement/items/bulk-run",
          opts?.staleOnly ? { staleOnly: true } : undefined,
        )
      ).json(),
    onSuccess: (body, opts) => {
      invalidate();
      setBulkReport((prev) =>
        mergeBulkReport(prev, {
          kind: "run",
          ...(opts?.staleOnly ? { scope: "stale" as const } : {}),
          body,
        }),
      );
      surfaceWarnings(body);
    },
    onError: fail("Bulk run did not run"),
  });

  // Client-side counts label the buttons honestly: how many mappings the
  // action would actually attempt right now.
  const bulkCreateCandidates = mappings.filter(
    (m) => m.support.status === "supported" && !m.state,
  ).length;
  const bulkRunCandidateMappings = mappings.filter(
    (m) =>
      // Support is re-checked against the CURRENT mapping, not just at
      // create time — a mapping edited to an unsupported source keeps its
      // item but stops being runnable (server applies the same rule).
      m.support.status === "supported" &&
      m.state?.itemId &&
      !(m.state.lastRun && AUTO_FOLLOW_ACTIVE_STATUSES.has(m.state.lastRun.status)) &&
      m.state.sourceBinding !== "unbound",
  );
  const bulkRunCandidates = bulkRunCandidateMappings.length;
  // Task #512 — of those candidates, how many already landed data (last
  // run Completed — the Completed run is the landing proof)? If any, the
  // unscoped "Run all" is a re-move for them and must show the append
  // caution before the POST fires.
  const bulkRunLandedCount = bulkRunCandidateMappings.filter(
    (m) => m.state?.lastRun?.status === "Completed",
  ).length;
  const bulkPending = bulkCreate.isPending || bulkRun.isPending;

  // Task #500 — stale re-move. The count is arithmetic over SERVER-sent
  // verdicts (display only); the server independently re-derives the
  // stale set when the scoped action runs.
  const staleCount = mappings.filter((m) => m.freshness?.verdict === "stale").length;
  const anyAssessed = mappings.some((m) => m.freshness);
  // Task #508 — headline strip: the SAME shared bucketing the server
  // summary endpoint uses, computed over exactly the rows this page
  // renders — the strip and the table can never disagree.
  const healthSummary = computeMovementSummary(
    mappings.map((m) => ({
      id: m.id,
      filenamePattern: m.filenamePattern,
      lastRunStatus: m.state?.lastRun?.status ?? null,
      freshness: m.freshness ?? null,
    })),
    data?.landingFactsUnavailable === true,
  );
  // Task #508 — deep link: /admin/data-movement?freshness=stale opens
  // pre-filtered. Only values from the existing filter vocabulary are
  // honored; anything else falls back to "all".
  const [freshnessFilter, setFreshnessFilter] = useState<MovementFreshnessFilter>(() => {
    if (typeof window === "undefined") return "all";
    const v = new URLSearchParams(window.location.search).get("freshness");
    return MOVEMENT_FRESHNESS_FILTERS.some((f) => f.value === v)
      ? (v as MovementFreshnessFilter)
      : "all";
  });
  const visibleMappings =
    freshnessFilter === "all"
      ? mappings
      : mappings.filter((m) =>
          freshnessFilter === "unassessed"
            ? !m.freshness
            : m.freshness?.verdict === freshnessFilter,
        );

  const needsSecret = authMode === "client_secret";
  const needsCert = authMode === "certificate";

  return (
    <div className="container mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold" data-testid="text-page-title">Data Movement</h1>
          <p className="text-muted-foreground mt-1 max-w-3xl">
            Move the data behind each QVD mapping into Fabric using Microsoft's own Copy jobs.
            The definition export always works; the optional live mode lets VizShift create and
            run the Copy jobs via Microsoft's API. Nothing is ever reported as moved unless
            Microsoft's API returns a run id with status <span className="font-medium">Completed</span> —
            and after that, VizShift can prove the data landed by counting rows over the
            lakehouse's own SQL endpoint and comparing against the converted QVD copy's
            header count.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/data-movement-guide" data-testid="link-data-movement-guide">How it works</Link>
        </Button>
      </div>

      {/* Task #508 — the honest headline: same rows, same server verdicts,
          just counted (shared bucketing, no client re-derivation). The
          stale chip filters the table below — its number equals the rows
          the click reveals, by construction. Hidden while loading or when
          the registry is empty (the empty state below says the honest
          thing instead of a row of fabricated zeros). */}
      {!isLoading && mappings.length > 0 && (
        <Card data-testid="movement-summary-strip">
          <CardContent className="space-y-2 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground"
                title={MOVEMENT_VERIFIED_COUNT_HELP}
                data-testid="chip-summary-verified"
              >
                <span className="font-semibold text-green-600 dark:text-green-500">
                  {healthSummary.counts.verified}
                </span>
                {MOVEMENT_SUMMARY_COUNT_LABELS.verified}
              </span>
              <Button
                variant={freshnessFilter === "stale" ? "secondary" : "outline"}
                size="sm"
                className="h-[26px] gap-1.5 px-2.5 text-xs"
                onClick={() =>
                  setFreshnessFilter(freshnessFilter === "stale" ? "all" : "stale")
                }
                data-testid="chip-summary-stale"
              >
                <span
                  className={`font-semibold ${
                    healthSummary.filterCounts.stale > 0
                      ? "text-amber-600 dark:text-amber-500"
                      : ""
                  }`}
                >
                  {healthSummary.filterCounts.stale}
                </span>
                {MOVEMENT_SUMMARY_COUNT_LABELS.stale}
              </Button>
              <span
                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground"
                data-testid="chip-summary-unverified"
              >
                <span className="font-semibold text-foreground">
                  {healthSummary.counts.landedUnverified}
                </span>
                {MOVEMENT_SUMMARY_COUNT_LABELS.landedUnverified}
              </span>
              <span
                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground"
                data-testid="chip-summary-not-moved"
              >
                <span className="font-semibold text-foreground">
                  {healthSummary.counts.notMoved}
                </span>
                {MOVEMENT_SUMMARY_COUNT_LABELS.notMoved}
              </span>
              {healthSummary.counts.runFailed > 0 && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 px-2.5 py-1 text-xs text-muted-foreground"
                  data-testid="chip-summary-failed"
                >
                  <span className="font-semibold text-destructive">
                    {healthSummary.counts.runFailed}
                  </span>
                  {MOVEMENT_SUMMARY_COUNT_LABELS.runFailed}
                </span>
              )}
              {healthSummary.counts.inFlight > 0 && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground"
                  data-testid="chip-summary-in-flight"
                >
                  <span className="font-semibold text-foreground">
                    {healthSummary.counts.inFlight}
                  </span>
                  {MOVEMENT_SUMMARY_COUNT_LABELS.inFlight}
                </span>
              )}
              {healthSummary.counts.otherOutcome > 0 && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground"
                  data-testid="chip-summary-other"
                >
                  <span className="font-semibold text-foreground">
                    {healthSummary.counts.otherOutcome}
                  </span>
                  {MOVEMENT_SUMMARY_COUNT_LABELS.otherOutcome}
                </span>
              )}
              {healthSummary.counts.notAssessed > 0 && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground"
                  data-testid="chip-summary-not-assessed"
                >
                  <span className="font-semibold text-foreground">
                    {healthSummary.counts.notAssessed}
                  </span>
                  {MOVEMENT_SUMMARY_COUNT_LABELS.notAssessed}
                </span>
              )}
            </div>
            {healthSummary.landingFactsUnavailable && (
              <p className="text-xs text-muted-foreground" data-testid="text-summary-caveat">
                {MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Movement definitions (always available)</CardTitle>
          <CardDescription>
            One JSON artifact per mapping: source identity, support verdict against Microsoft's
            published Copy-job connector list, suggested Lakehouse table (when the landing spec
            has an honest naming basis), and the exact manual steps — including the one-time
            source binding in the Fabric UI. Mappings without a verified connector are listed
            as unsupported, not glossed over.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild variant="outline" data-testid="button-export-definitions">
            <a href="/api/admin/fabric-movement/export" download>
              <Download className="mr-2 h-4 w-4" /> Download movement definitions
            </a>
          </Button>
        </CardFooter>
      </Card>

      {/* Task #493 — one-click compliance evidence pack. */}
      <Card>
        <CardHeader>
          <CardTitle>Compliance evidence pack</CardTitle>
          <CardDescription>
            One download with what a compliance review asks for: each mapping's PHI check
            result (a pattern-based review of stored field names, load scripts, and source
            metadata — VizShift does not read the data itself), acknowledgments with who and
            when, movement outcomes exactly as Microsoft reported them, arrival
            verifications, and audit-chain references. If nothing has moved through VizShift
            yet, the pack says so plainly — that's a statement of fact, not an error.
          </CardDescription>
        </CardHeader>
        <CardFooter className="flex-wrap gap-2">
          <Button asChild variant="outline" data-testid="button-evidence-pdf">
            <a href="/api/admin/fabric-movement/evidence-pack?format=pdf" download>
              <Download className="mr-2 h-4 w-4" /> Evidence pack (PDF)
            </a>
          </Button>
          <Button asChild variant="outline" data-testid="button-evidence-csv">
            <a href="/api/admin/fabric-movement/evidence-pack?format=csv" download>
              <Download className="mr-2 h-4 w-4" /> Evidence pack (CSV)
            </a>
          </Button>
        </CardFooter>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Live mode — workspace</CardTitle>
            <CardDescription>
              The Fabric workspace (on Fabric capacity) where Copy job items are created. The
              service principal below must be a workspace Contributor. Saving this does not
              move anything by itself.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="workspace-id">Workspace ID (GUID)</Label>
              <Input
                id="workspace-id"
                value={workspaceId}
                onChange={(e) => setWorkspaceId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                data-testid="input-workspace-id"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lakehouse-id">Destination Lakehouse ID (optional)</Label>
              <Input
                id="lakehouse-id"
                value={lakehouseId}
                onChange={(e) => setLakehouseId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                data-testid="input-lakehouse-id"
              />
              <p className="text-xs text-muted-foreground">
                The destination is still bound inside each Copy job in Fabric — but arrival
                verification needs this ID to resolve the lakehouse's SQL endpoint for row
                counts. Without it, verification reports "not verifiable" honestly.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Switch id="movement-enabled" checked={enabled} onCheckedChange={setEnabled} data-testid="switch-enabled" />
              <Label htmlFor="movement-enabled">Enable live movement actions</Label>
            </div>
          </CardContent>
          <CardFooter>
            <Button
              onClick={() => saveConfig.mutate()}
              disabled={saveConfig.isPending || !workspaceId.trim()}
              data-testid="button-save-config"
            >
              <Save className="mr-2 h-4 w-4" /> Save configuration
            </Button>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Live mode — Fabric API sign-in</CardTitle>
            <CardDescription>
              Entra identity VizShift uses to call the Fabric REST API. Stored encrypted;
              never shown again. This signs API calls only — the credentials for the data
              sources themselves live in Fabric connections your team owns.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {credential ? (
              <div className="rounded-md border p-3 text-sm space-y-1" data-testid="text-credential-summary">
                {credential.undecryptable ? (
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-400">
                    <AlertTriangle className="h-4 w-4" />
                    A credential row exists but cannot be decrypted — re-save it.
                  </div>
                ) : (
                  <>
                    <div><span className="text-muted-foreground">Mode:</span> {credential.modeLabel}</div>
                    {credential.tenantId ? <div><span className="text-muted-foreground">Tenant:</span> {credential.tenantId}</div> : null}
                    {credential.clientId ? <div><span className="text-muted-foreground">Client:</span> {credential.clientId}</div> : null}
                    <div>
                      <span className="text-muted-foreground">Material:</span>{" "}
                      {credential.hasClientSecret ? "client secret stored" : credential.hasCertificate ? "certificate stored" : "none (ambient credentials)"}
                      {credential.certificateNotAfter ? ` — cert expires ${new Date(credential.certificateNotAfter).toLocaleDateString()}` : ""}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No credential stored.</p>
            )}
            <div className="space-y-2">
              <Label>Sign-in mode</Label>
              <Select value={authMode} onValueChange={(v) => setAuthMode(v as FabricAuthMode)}>
                <SelectTrigger data-testid="select-auth-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FABRIC_AUTH_MODES.map((m) => (
                    <SelectItem key={m} value={m}>
                      {FABRIC_AUTH_MODE_LABELS[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{FABRIC_AUTH_MODE_HELP[authMode]}</p>
            </div>
            {(needsSecret || needsCert) && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="tenant-id">Tenant ID</Label>
                    <Input id="tenant-id" value={tenantId} onChange={(e) => setTenantId(e.target.value)} data-testid="input-tenant-id" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="client-id">Client ID</Label>
                    <Input id="client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} data-testid="input-client-id" />
                  </div>
                </div>
                {needsSecret ? (
                  <div className="space-y-2">
                    <Label htmlFor="client-secret">Client secret</Label>
                    <Input
                      id="client-secret"
                      type="password"
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      autoComplete="off"
                      data-testid="input-client-secret"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="certificate-pem">Certificate (PEM, with private key)</Label>
                    <Textarea
                      id="certificate-pem"
                      value={certificatePem}
                      onChange={(e) => setCertificatePem(e.target.value)}
                      rows={4}
                      className="font-mono text-xs"
                      data-testid="input-certificate-pem"
                    />
                  </div>
                )}
              </>
            )}
          </CardContent>
          <CardFooter className="gap-2">
            <Button
              onClick={() => saveCredential.mutate()}
              disabled={
                saveCredential.isPending ||
                (needsSecret && (!tenantId.trim() || !clientId.trim() || !clientSecret)) ||
                (needsCert && (!tenantId.trim() || !clientId.trim() || !certificatePem.trim()))
              }
              data-testid="button-save-credential"
            >
              <Save className="mr-2 h-4 w-4" /> Store credential
            </Button>
            {credential ? (
              <Button
                variant="outline"
                onClick={() => deleteCredential.mutate()}
                disabled={deleteCredential.isPending}
                data-testid="button-delete-credential"
              >
                <Trash2 className="mr-2 h-4 w-4" /> Remove
              </Button>
            ) : null}
          </CardFooter>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Workspace access check</CardTitle>
          <CardDescription>
            Read-only pre-flight for the create actions below: VizShift lists the workspace's
            items with the stored service principal — nothing is created or changed. A pass
            proves the Entra sign-in works, the tenant lets service principals use the Fabric
            API, and the principal holds at least the Viewer role. Listing cannot prove the
            Contributor role that creating Copy jobs needs — a Viewer-only grant passes here
            and still fails at Create (that failure then names the exact fix).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {accessCheck === null ? (
            <p className="text-sm text-muted-foreground" data-testid="text-access-unchecked">
              Not checked yet. The verdict is cleared whenever the workspace configuration or
              credential changes.
            </p>
          ) : accessCheck.status === "ok" ? (
            <div className="space-y-2" data-testid="text-access-ok">
              <Badge
                variant="outline"
                className="border-green-600 text-green-700 dark:text-green-400"
                data-testid="badge-access-ok"
              >
                Workspace reachable
              </Badge>
              <p className="text-xs text-muted-foreground">
                Checked {new Date(accessCheck.checkedAt).toLocaleString()} — {accessCheck.note}
              </p>
            </div>
          ) : (
            <div className="space-y-2 rounded-md border border-red-600/50 p-3" data-testid="text-access-failed">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-400" />
                <Badge
                  variant="outline"
                  className="border-red-600 text-red-700 dark:text-red-400"
                  data-testid="badge-access-failed"
                >
                  {ACCESS_CLASSIFICATION_LABELS[accessCheck.classification ?? "unknown"]}
                </Badge>
              </div>
              <p className="text-sm" data-testid="text-access-guidance">{accessCheck.guidance}</p>
              {accessCheck.detail ? (
                <p className="text-xs text-muted-foreground font-mono break-words" data-testid="text-access-detail">
                  {accessCheck.detail}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                No Copy job create was attempted. "Create in Fabric" stays disabled until a
                re-check passes or the configuration changes.
              </p>
            </div>
          )}
        </CardContent>
        <CardFooter>
          <Button
            variant="outline"
            onClick={() => checkAccess.mutate()}
            disabled={checkAccess.isPending || !config?.workspaceId || !credential}
            title={
              !config?.workspaceId || !credential
                ? "Save a workspace ID and store a credential first"
                : undefined
            }
            data-testid="button-check-access"
          >
            <ShieldCheck className="mr-2 h-4 w-4" />
            {checkAccess.isPending ? "Checking…" : "Check Fabric access"}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Mappings</CardTitle>
          <CardDescription>
            One row per QVD registry mapping. "Create in Fabric" makes the Copy job item with
            Microsoft's minimal documented definition; the source is then bound once in the
            Fabric UI. VizShift reads the definition back and reports only what that read
            proves — "still empty" or "changed in Fabric" (Microsoft doesn't document
            per-connector payloads, so a source binding is never claimed from a read). Run
            status comes straight from Microsoft's job API — the Completed run is the proof.
            While a run is in progress this page re-checks Microsoft automatically (about
            every 20 seconds, paused while the tab is hidden); Refresh still works any time.
            After a Completed run, "Verify arrival" counts rows in the suggested destination
            table over the lakehouse SQL endpoint and compares them with the converted QVD
            copy's header count — a parity check keyed to that exact run, recorded with the
            mapping, audited, and included in the definition export. It runs automatically
            when a followed run completes. The two bulk buttons apply the same per-mapping
            rules to the whole estate at once, with every refusal itemized — and the server
            keeps following in-flight runs on its own (about every 30 seconds), so outcomes
            and arrival checks are recorded even with this page closed.
          </CardDescription>
          <div className="flex gap-2 pt-2 flex-wrap">
            <Button
              size="sm"
              variant="outline"
              onClick={() => bulkCreate.mutate()}
              disabled={
                bulkPending ||
                !data?.liveModeReady ||
                accessCheck?.status === "failed" ||
                bulkCreateCandidates === 0
              }
              title={
                !data?.liveModeReady
                  ? "Configure live mode first — the export works without it"
                  : accessCheck?.status === "failed"
                    ? "The last Fabric access check failed — fix the workspace access above, then re-check"
                    : bulkCreateCandidates === 0
                      ? "Every supported mapping already has a Copy job item"
                      : undefined
              }
              data-testid="button-bulk-create"
            >
              <PlusCircle className="mr-1 h-4 w-4" />
              {bulkCreate.isPending
                ? "Creating…"
                : `Create all ready (${bulkCreateCandidates})`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (bulkRunLandedCount > 0) {
                  // Task #512 — this run would re-move already-landed
                  // mappings: caution first, POST only on confirm.
                  setRerunConfirm({ scope: "bulk" });
                  return;
                }
                setStaleRunRequested(false);
                bulkRun.mutate();
              }}
              disabled={bulkPending || !data?.liveModeReady || bulkRunCandidates === 0}
              title={
                !data?.liveModeReady
                  ? "Configure live mode first"
                  : bulkRunCandidates === 0
                    ? "No created, idle, runnable Copy jobs right now"
                    : undefined
              }
              data-testid="button-bulk-run"
            >
              <Play className="mr-1 h-4 w-4" />
              {bulkRun.isPending && !staleRunRequested
                ? "Starting…"
                : `Run all created (${bulkRunCandidates})`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRerunConfirm({ scope: "stale" })}
              disabled={bulkPending || !data?.liveModeReady || staleCount === 0}
              title={
                !data?.liveModeReady
                  ? "Configure live mode first"
                  : staleCount === 0
                    ? MOVEMENT_NO_STALE_MESSAGE
                    : undefined
              }
              data-testid="button-bulk-rerun-stale"
            >
              <Play className="mr-1 h-4 w-4" />
              {bulkRun.isPending && staleRunRequested
                ? "Starting…"
                : `Re-move stale (${staleCount})`}
            </Button>
          </div>
          {anyAssessed && staleCount === 0 ? (
            <p className="text-xs text-muted-foreground pt-1" data-testid="text-no-stale">
              {MOVEMENT_NO_STALE_MESSAGE}
            </p>
          ) : null}
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : mappings.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-no-mappings">
              No QVD registry mappings yet — movement starts from the registry (Admin → QVD Registry).
            </p>
          ) : (
            <>
              <div className="flex items-center gap-2 pb-3">
                <Label htmlFor="freshness-filter" className="text-xs text-muted-foreground">
                  Landing freshness
                </Label>
                <Select
                  value={freshnessFilter}
                  onValueChange={(v) => setFreshnessFilter(v as MovementFreshnessFilter)}
                >
                  <SelectTrigger
                    id="freshness-filter"
                    className="h-8 w-[190px]"
                    data-testid="select-freshness-filter"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MOVEMENT_FRESHNESS_FILTERS.map((f) => (
                      <SelectItem key={f.value} value={f.value} data-testid={`option-freshness-${f.value}`}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {visibleMappings.length === 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="text-no-freshness-match">
                  {freshnessFilter === "stale"
                    ? MOVEMENT_NO_STALE_MESSAGE
                    : "No mappings match this freshness filter."}
                </p>
              ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mapping</TableHead>
                  <TableHead>Source kind</TableHead>
                  <TableHead>Movement support</TableHead>
                  <TableHead>PHI check</TableHead>
                  <TableHead>Copy job</TableHead>
                  <TableHead>Last run</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleMappings.map((m) => (
                  <TableRow key={m.id} data-testid={`row-mapping-${m.id}`}>
                    <TableCell className="font-mono text-sm">{m.filenamePattern}</TableCell>
                    <TableCell>{m.kindLabel}</TableCell>
                    <TableCell>{supportBadge(m.support)}</TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        {phiBadge(m)}
                        {m.phi &&
                        (m.phi.classification.status === "flagged" ||
                          m.phi.classification.status === "error") ? (
                          <div>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-xs"
                              onClick={() => {
                                setAckTargetId(m.id);
                                setAckNote("");
                              }}
                              data-testid={`button-phi-details-${m.id}`}
                            >
                              {m.phi.gate === "require_ack" ? "Review & acknowledge" : "Details"}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      {m.state ? (
                        <div className="space-y-1">
                          {bindingBadge(m.state)}
                          <div className="text-xs text-muted-foreground font-mono">{m.state.itemId}</div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-sm">Not created</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        {runBadge(m.state?.lastRun)}
                        {data?.liveModeReady &&
                        m.state?.lastRun &&
                        AUTO_FOLLOW_ACTIVE_STATUSES.has(m.state.lastRun.status) ? (
                          <AutoFollowRun
                            key={`${m.id}:${m.state.lastRun.jobInstanceId}:${followResets[m.id] ?? 0}`}
                            mappingId={m.id}
                            jobInstanceId={m.state.lastRun.jobInstanceId}
                            filenamePattern={m.filenamePattern}
                            manualRefreshPending={
                              refreshStatus.isPending && refreshStatus.variables === m.id
                            }
                            onRunCompleted={() => verifyItem.mutate(m.id)}
                          />
                        ) : null}
                        <VerificationSummary m={m} />
                        <FreshnessSummary m={m} />
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {!m.state && m.support.status === "supported" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => createItem.mutate(m.id)}
                            disabled={
                              createItem.isPending ||
                              !data?.liveModeReady ||
                              accessCheck?.status === "failed" ||
                              phiGateBlocks(m)
                            }
                            title={
                              phiGateBlocks(m)
                                ? phiGateReason(m)
                                : !data?.liveModeReady
                                  ? "Configure live mode first — the export works without it"
                                  : accessCheck?.status === "failed"
                                    ? "The last Fabric access check failed — fix the workspace access above, then re-check"
                                    : undefined
                            }
                            data-testid={`button-create-${m.id}`}
                          >
                            <PlusCircle className="mr-1 h-4 w-4" /> Create in Fabric
                          </Button>
                        ) : null}
                        {m.state ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                // Task #512 — a Completed last run means this
                                // mapping's data already landed: re-running is
                                // a re-move, so the append caution comes first.
                                m.state?.lastRun?.status === "Completed"
                                  ? setRerunConfirm({
                                      scope: "single",
                                      mappingId: m.id,
                                      filenamePattern: m.filenamePattern,
                                    })
                                  : runItem.mutate(m.id)
                              }
                              disabled={
                                runItem.isPending || !data?.liveModeReady || phiGateBlocks(m)
                              }
                              title={phiGateReason(m)}
                              data-testid={`button-run-${m.id}`}
                            >
                              <Play className="mr-1 h-4 w-4" /> Run
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => refreshStatus.mutate(m.id)}
                              disabled={refreshStatus.isPending}
                              data-testid={`button-refresh-${m.id}`}
                            >
                              <RefreshCw className="mr-1 h-4 w-4" /> Refresh
                            </Button>
                            {m.state.lastRun?.status === "Completed" ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => verifyItem.mutate(m.id)}
                                disabled={
                                  verifyItem.isPending || !credential || !config?.workspaceId
                                }
                                title={
                                  !credential || !config?.workspaceId
                                    ? "Verification needs the stored sign-in and a workspace ID — configure live mode above"
                                    : undefined
                                }
                                data-testid={`button-verify-${m.id}`}
                              >
                                <ListChecks className="mr-1 h-4 w-4" /> Verify arrival
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Task #506/#512 — pre-run append caution: the write mode is bound
          in Fabric where VizShift cannot read it, so the caution (shared
          module, verbatim) is shown BEFORE any re-move of already-landed
          data fires — the stale bulk re-run, an unscoped bulk run that
          includes landed mappings, or a single Run on a mapping whose
          last run completed. First-time moves never see this dialog. */}
      <Dialog
        open={rerunConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setRerunConfirm(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle data-testid="text-rerun-caution-title">
              {rerunConfirm?.scope === "single"
                ? `Re-run ${rerunConfirm.filenamePattern}?`
                : rerunConfirm?.scope === "bulk"
                  ? `Run all created (${bulkRunCandidates})?`
                  : `Re-move ${staleCount} stale landing${staleCount === 1 ? "" : "s"}?`}
            </DialogTitle>
            {rerunConfirm && rerunConfirm.scope !== "stale" ? (
              <p
                className="text-sm text-muted-foreground"
                data-testid="text-rerun-caution-context"
              >
                {rerunConfirm.scope === "single"
                  ? "Its last run completed, so this mapping's data already landed — running again is a re-move."
                  : `${bulkRunLandedCount} of the ${bulkRunCandidates} mapping${bulkRunCandidates === 1 ? "" : "s"} this would run already landed data (last run completed) — for those, this is a re-move.`}
              </p>
            ) : null}
            <DialogDescription data-testid="text-rerun-caution">
              {MOVEMENT_RERUN_APPEND_CAUTION}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRerunConfirm(null)}
              data-testid="button-cancel-rerun"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!rerunConfirm) return;
                if (rerunConfirm.scope === "single") {
                  runItem.mutate(rerunConfirm.mappingId);
                } else {
                  setStaleRunRequested(rerunConfirm.scope === "stale");
                  bulkRun.mutate(
                    rerunConfirm.scope === "stale" ? { staleOnly: true } : undefined,
                  );
                }
                setRerunConfirm(null);
              }}
              data-testid="button-confirm-rerun"
            >
              <Play className="mr-1 h-4 w-4" />
              {rerunConfirm?.scope === "single"
                ? "Run again"
                : rerunConfirm?.scope === "bulk"
                  ? `Run all created (${bulkRunCandidates})`
                  : `Re-move stale (${staleCount})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Task #492 — bulk results: per-mapping outcomes, nothing summarized away. */}
      <Dialog
        open={bulkReport !== null}
        onOpenChange={(open) => {
          if (!open) setBulkReport(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle data-testid="text-bulk-title">
              {bulkReport?.kind === "create"
                ? "Create all ready — results"
                : bulkReport?.scope === "stale"
                  ? "Re-move stale — results"
                  : "Run all created — results"}
            </DialogTitle>
            <DialogDescription data-testid="text-bulk-totals">
              {bulkReport ? bulkTotalsLine(bulkReport) : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] overflow-y-auto space-y-2">
            {bulkReport?.body.results.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="text-bulk-empty">
                Nothing to do — no eligible mappings.
              </p>
            ) : (
              bulkReport?.body.results.map((r) => (
                <div
                  key={r.mappingId}
                  className="flex items-start justify-between gap-3 rounded-md border p-2"
                  data-testid={`row-bulk-result-${r.mappingId}`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-sm truncate">{r.filenamePattern}</div>
                    {r.reason ? (
                      <div className="text-xs text-muted-foreground break-words">{r.reason}</div>
                    ) : null}
                  </div>
                  {bulkOutcomeBadge(r.outcome)}
                </div>
              ))
            )}
          </div>
          <DialogFooter>
            {bulkReport &&
            (bulkReport.body.totals.remaining > 0 || bulkReport.body.totals.throttled > 0) ? (
              <Button
                onClick={() =>
                  bulkReport.kind === "create"
                    ? bulkCreate.mutate()
                    : // Continue keeps the original scope: a stale-scoped
                      // run never silently widens to the whole estate.
                      bulkRun.mutate(bulkReport.scope === "stale" ? { staleOnly: true } : undefined)
                }
                disabled={bulkPending}
                data-testid="button-bulk-continue"
              >
                {bulkPending
                  ? "Working…"
                  : bulkReport.body.totals.remaining > 0
                    ? // Throttled mappings are still eligible, so they count
                      // toward what's left for the next pass.
                      `Continue (${bulkReport.body.totals.remaining + bulkReport.body.totals.throttled} left)`
                    : `Retry throttled (${bulkReport.body.totals.throttled})`}
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => setBulkReport(null)} data-testid="button-bulk-close">
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Task #493 — PHI findings / acknowledgment dialog. Everything shown
          here is server-sent: trigger labels, surface notes, the limits
          note, and the signature the acknowledgment binds to. */}
      <Dialog
        open={ackTargetId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAckTargetId(null);
            setAckNote("");
          }
        }}
      >
        <DialogContent className="max-w-xl">
          {(() => {
            const row = ackTargetId ? mappings.find((x) => x.id === ackTargetId) : null;
            const phi = row?.phi;
            if (!row || !phi) return null;
            const c = phi.classification;
            const staleAck = phi.acknowledgment && !phi.acknowledgment.current;
            const unexamined = c.surfaces.filter((s) => !s.examined && s.note);
            return (
              <>
                <DialogHeader>
                  <DialogTitle data-testid="text-phi-dialog-title">
                    PHI check — {row.filenamePattern}
                  </DialogTitle>
                  <DialogDescription data-testid="text-phi-limits-note">
                    {phi.limitsNote}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 text-sm">
                  {c.status === "error" ? (
                    <div className="rounded-md border border-red-600/40 p-3" data-testid="text-phi-error">
                      <p className="font-medium text-red-700 dark:text-red-400">
                        The PHI check itself failed — movement is refused until it succeeds.
                      </p>
                      {c.error ? <p className="text-muted-foreground mt-1">{c.error}</p> : null}
                      <p className="text-muted-foreground mt-1">
                        Acknowledgment cannot override a failed check (it fails closed).
                      </p>
                    </div>
                  ) : null}
                  {c.triggers.length > 0 ? (
                    <div className="space-y-1">
                      <p className="font-medium">What the check found</p>
                      <ul className="space-y-1">
                        {c.triggers.map((t, i) => (
                          <li
                            key={`${t.surface}:${t.class}:${i}`}
                            className="flex items-baseline justify-between gap-3 rounded-md border p-2"
                            data-testid={`row-phi-trigger-${row.id}-${i}`}
                          >
                            <span>{t.classLabel}</span>
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                              {MOVEMENT_PHI_SURFACE_LABELS[t.surface]} · {t.count}{" "}
                              {t.count === 1 ? "hit" : "hits"}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="text-xs text-muted-foreground">
                        Counts only — the matched text itself is never stored or shown.
                      </p>
                    </div>
                  ) : null}
                  {unexamined.length > 0 ? (
                    <div className="space-y-1">
                      <p className="font-medium">Not examined</p>
                      {unexamined.map((s) => (
                        <p key={s.surface} className="text-xs text-muted-foreground">
                          {s.surfaceLabel}: {s.note}
                        </p>
                      ))}
                    </div>
                  ) : null}
                  {staleAck ? (
                    <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="text-phi-stale-ack">
                      An earlier acknowledgment exists but no longer applies — the mapping's
                      fields, script, or metadata changed since it was recorded.
                    </p>
                  ) : null}
                  {phi.gate === "allow" && phi.acknowledgment?.current ? (
                    <p className="text-xs text-muted-foreground" data-testid="text-phi-acked">
                      Acknowledged by {phi.acknowledgment.acknowledgedBy ?? "an authorized user"} on{" "}
                      {new Date(phi.acknowledgment.acknowledgedAt).toLocaleString()}. Movement is
                      unlocked until the mapping's inputs change.
                    </p>
                  ) : null}
                  {phi.gate === "block" ? (
                    <p className="text-xs text-muted-foreground" data-testid="text-phi-block-note">
                      Policy is set to <span className="font-medium">block</span> — acknowledgment
                      is disabled. An admin can change the movement gate under Admin → PHI Policy.
                    </p>
                  ) : null}
                  {phi.gate === "require_ack" ? (
                    <div className="space-y-2">
                      <Label htmlFor="phi-ack-note">Note (optional, recorded in the audit chain)</Label>
                      <Textarea
                        id="phi-ack-note"
                        value={ackNote}
                        onChange={(e) => setAckNote(e.target.value)}
                        maxLength={500}
                        placeholder="Why moving this data is acceptable (e.g. approved by compliance on …)"
                        data-testid="input-phi-ack-note"
                      />
                    </div>
                  ) : null}
                </div>
                <DialogFooter>
                  {phi.gate === "require_ack" ? (
                    <Button
                      onClick={() =>
                        acknowledgePhi.mutate({
                          mappingId: row.id,
                          signature: c.signature,
                          note: ackNote.trim() ? ackNote.trim() : undefined,
                        })
                      }
                      disabled={acknowledgePhi.isPending}
                      data-testid="button-phi-acknowledge"
                    >
                      {acknowledgePhi.isPending ? "Recording…" : "Acknowledge and unlock movement"}
                    </Button>
                  ) : null}
                  <Button
                    variant="outline"
                    onClick={() => setAckTargetId(null)}
                    data-testid="button-phi-close"
                  >
                    Close
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
