import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ApprovalTimeline } from "./ApprovalTimeline";
import { DataLocationSection } from "./DataLocationSection";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useSessionCapabilities } from "@/hooks/use-session-capabilities";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ArrowRight,
  Download,
  FileText,
  Database,
  Code2,
  ClipboardList,
  ShieldCheck,
  Clock,
  Layers,
  BarChart3,
  Sparkles,
  Send,
  Eye,
  ShieldCheck as ShieldCheckIcon,
  X as XIcon,
  ListChecks,
} from "lucide-react";
import { MFidelityPanel } from "./MFidelityPanel";
import { DeploymentChecklistPanel } from "./DeploymentChecklistPanel";
import { SidecarStatusBanner } from "./SidecarStatusBanner";
import { RelationshipsPanel } from "./RelationshipsPanel";
import { VisualFidelityPanel } from "./VisualFidelityPanel";
import { VisualDiffPanel } from "./VisualDiffPanel";
import { AiSuggestionsPanel } from "./AiSuggestionsPanel";
import { MeasureNamingPanel } from "./MeasureNamingPanel";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { ConversionJob, ConversionReport as ConversionReportType } from "@shared/schema";
import { EXPRESSION_REASON_LABELS, plainReason } from "@shared/reasonLabels";

interface ConversionReportDialogProps {
  job: ConversionJob | null;
  open: boolean;
  onClose: () => void;
  onDownload: () => void;
}

/**
 * Task #54 — Expressions tab summary tiles + per-reason breakdown.
 * Reads `report.expressionFidelity` (stamped by the worker) so we don't
 * re-walk `expressionConversions` client-side. Reason keys are humanized
 * via `EXPRESSION_REASON_LABELS` — the single source of truth in
 * `shared/reasonLabels.ts` that the server label map
 * (`SET_ANALYSIS_REASON_LABELS`) also re-exports, so client and server can
 * never drift (Task #189). The shared module is dependency-free, so importing
 * it does not pull any server-only code into the client bundle.
 */

function ExpressionFidelitySummary({
  fidelity,
}: {
  fidelity: NonNullable<ConversionReportType["expressionFidelity"]>;
}) {
  const pct = fidelity.total > 0
    ? Math.round((fidelity.autoTranslated / fidelity.total) * 100)
    : 0;
  const reasons = Object.entries(fidelity.flaggedReasons).sort((a, b) => b[1] - a[1]);
  return (
    <div className="mb-4 space-y-3" data-testid="expression-fidelity-summary">
      <div className="grid grid-cols-3 gap-3">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Expressions analyzed</div>
            <div className="text-2xl font-semibold" data-testid="text-fidelity-total">{fidelity.total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Auto-translated</div>
            <div className="text-2xl font-semibold text-accent" data-testid="text-fidelity-auto">
              {fidelity.autoTranslated}
              <span className="ml-1 text-sm text-muted-foreground">({pct}%)</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Flagged for review</div>
            <div className="text-2xl font-semibold text-destructive" data-testid="text-fidelity-flagged">{fidelity.flagged}</div>
          </CardContent>
        </Card>
      </div>
      {reasons.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Why expressions were flagged</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <ul className="space-y-1.5" data-testid="list-fidelity-reasons">
              {reasons.map(([key, count]) => (
                <li key={key} className="flex items-start justify-between gap-4 text-sm" data-testid={`reason-${key}`}>
                  <div className="min-w-0">
                    <div>{EXPRESSION_REASON_LABELS[key] || key}</div>
                    <div className="text-xs text-muted-foreground" data-testid={`reason-plain-${key}`}>
                      {plainReason(key)}
                    </div>
                  </div>
                  <Badge variant="outline" className="shrink-0">{count}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

/**
 * The moment of truth: one honest, human verdict at the top of the report so a
 * user knows in three seconds whether a conversion is ready, needs their eyes,
 * or failed — plus the single next action for each case.
 */
function ReviewVerdict({
  job,
  report,
  onDownload,
  onReview,
}: {
  job: ConversionJob;
  report: ConversionReportType | null;
  onDownload: () => void;
  /** Called with the tab that actually holds the review-relevant content. */
  onReview: (tab: string) => void;
}) {
  const { canExport } = useSessionCapabilities();
  const failed =
    job.status !== "completed" && job.status !== "completed_unverified";
  const flagged = report?.expressionFidelity?.flagged ?? 0;
  const warnings = report?.summary?.warningsCount ?? 0;
  // Source-type evidence is authoritative even when a stale/hand-built report
  // forgot to increment summary.warningsCount.
  const unknownSourceTypes = report?.sourceTypeDiagnostics
    ? report.sourceTypeDiagnostics.unknownCount
    : report?.dataTypeMapping?.filter(
        (mapping) => mapping.sourceTypeMapping?.status === "unknown",
      ).length ?? 0;
  const unverified = job.status === "completed_unverified";
  // #311 — placeholder-bound tables (e.g. a bare QVD with no registry
  // mapping) ship structure without data rows; a "Ready to use" verdict
  // over an empty-data PBIX is exactly the misleading moment the honesty
  // policy exists to prevent.
  const mPlaceholders = report?.mFidelity?.counts?.placeholder ?? 0;
  const mParserDiagnostics = report?.mFidelity?.parserDiagnostics?.length ?? 0;
  const mManualReview =
    report?.mFidelity?.counts?.manualReview ??
    report?.mFidelity?.tables?.filter((table) => table.fidelity === "manual_review").length ??
    0;
  // Independent of summary.warningsCount: old/stale summaries must never
  // override explicit parser/fidelity review evidence.
  const mParserReview =
    report?.mFidelity?.requiresManualReview === true ||
    report?.mFidelity?.truncated === true ||
    mParserDiagnostics > 0 ||
    mManualReview > 0;
  const relationshipReview =
    (report?.relationships?.counts?.requiresManualReview ?? 0) > 0 ||
    report?.relationships?.truncated === true ||
    (report?.relationships?.diagnostics?.length ?? 0) > 0;
  const needsReview =
    !failed && (
      flagged > 0 ||
      warnings > 0 ||
      unknownSourceTypes > 0 ||
      unverified ||
      mPlaceholders > 0 ||
      mParserReview ||
      relationshipReview
    );

  const convertedFields = report?.summary?.convertedFields ?? job.fieldCount ?? 0;
  const autoExpr = report?.expressionFidelity?.autoTranslated ?? 0;

  const tone: "clean" | "review" | "failed" = failed
    ? "failed"
    : needsReview
      ? "review"
      : "clean";

  const toneClass = {
    clean:
      "border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950/40 dark:text-green-100",
    review:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100",
    failed:
      "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100",
  }[tone];

  const Icon =
    tone === "clean" ? CheckCircle2 : tone === "review" ? AlertTriangle : XCircle;

  const title =
    tone === "clean"
      ? "Ready to use"
      : tone === "review"
        ? "Needs your review"
        : "This conversion didn't finish";

  const reviewBits: string[] = [];
  if (flagged > 0)
    reviewBits.push(`${flagged} expression${flagged === 1 ? "" : "s"} flagged`);
  if (warnings > 0)
    reviewBits.push(`${warnings} warning${warnings === 1 ? "" : "s"}`);
  if (unknownSourceTypes > 0)
    reviewBits.push(
      `${unknownSourceTypes} source type${unknownSourceTypes === 1 ? "" : "s"} need review`,
    );
  if (mPlaceholders > 0)
    reviewBits.push(
      `${mPlaceholders} table${mPlaceholders === 1 ? "" : "s"} carry structure but no data rows until re-pointed at the source`,
    );
  if (mParserReview)
    reviewBits.push(
      mParserDiagnostics > 0
        ? `${mParserDiagnostics} load-script parser finding${mParserDiagnostics === 1 ? "" : "s"} require manual review`
        : "load-script fidelity requires manual review",
    );
  if (relationshipReview)
    reviewBits.push("relationship inference requires manual review");
  if (unverified) reviewBits.push("output not yet verified");

  const detail =
    tone === "clean"
      ? `${convertedFields} field${convertedFields === 1 ? "" : "s"}${
          autoExpr > 0
            ? ` and ${autoExpr} expression${autoExpr === 1 ? "" : "s"}`
            : ""
        } converted cleanly. Hand it straight to Power BI.`
      : tone === "review"
        ? `Most of it converted — ${reviewBits.join(
            ", ",
          )}. A quick human check and it's ready.`
        : // Show the REAL persisted failure reason — "open the details below"
          // used to promise details the Summary tab never showed.
          job.errorMessage ||
          "The conversion failed before a reason could be recorded. Run it again, and check the queue entry for details.";

  // Send the reviewer to the tab that actually holds what was flagged:
  // flagged/warned expressions live on the Expressions tab, but
  // placeholder-bound tables (structure without data rows) are shown by the
  // M-fidelity panel on Data Sources — jumping to Expressions there lands on
  // an empty flag list and looks like the button did nothing.
  const reviewTarget =
    flagged > 0
      ? "expressions"
      : unknownSourceTypes > 0
        ? "mappings"
        : warnings > 0
          ? "expressions"
          : mPlaceholders > 0 || mParserReview || relationshipReview
            ? "datasources"
            : "finish-powerbi";
  const reviewLabel =
    flagged > 0
      ? "Review flagged items"
      : unknownSourceTypes > 0
        ? "Review source types"
        : warnings > 0
          ? "Review flagged items"
          : mPlaceholders > 0 || mParserReview || relationshipReview
            ? "Review affected tables"
            : "See finish checklist";

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3",
        toneClass,
      )}
      data-testid="review-verdict"
    >
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-semibold" data-testid="text-verdict-title">
          {title}
        </p>
        <p className="text-sm opacity-90 break-words" data-testid="text-verdict-detail">
          {detail}
        </p>
      </div>
      {tone === "clean" && canExport && (
        <Button
          size="sm"
          className="shrink-0 gap-2"
          onClick={onDownload}
          data-testid="button-verdict-download"
        >
          <Download className="h-4 w-4" />
          Download Power BI file
        </Button>
      )}
      {tone === "review" && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 gap-2"
          onClick={() => onReview(reviewTarget)}
          data-testid="button-verdict-review"
        >
          <Eye className="h-4 w-4" />
          {reviewLabel}
        </Button>
      )}
    </div>
  );
}

/**
 * Task #77 — Approval workflow panel for the conversion report dialog.
 * Renders the timeline + action buttons; each button gates on the
 * caller's role and the current `approval_state`. Mutations invalidate
 * both the job query (to refresh the state column) and the approvals
 * timeline so the new history row appears immediately.
 */
function ApprovalPanel({ job }: { job: ConversionJob }) {
  const { toast } = useToast();
  const { canEdit: isAnalystPlus, isAdmin } = useSessionCapabilities();
  const [reason, setReason] = useState("");
  const state = job.approvalState;

  const transition = useMutation({
    mutationFn: async (to: "submit" | "review" | "approve" | "reject") => {
      return apiRequest(
        "POST",
        `/api/conversions/${job.id}/${to}`,
        { reason: reason.trim() || undefined },
      );
    },
    onSuccess: (_d, to) => {
      setReason("");
      queryClient.invalidateQueries({ queryKey: ["/api/conversions", job.id, "approvals"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs", job.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: `Conversion ${to}ted`, description: `Job is now in the next state.` });
    },
    onError: (err: unknown) => {
      toast({
        title: "Transition failed",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    },
  });

  return (
    <div className="space-y-4">
      <ApprovalTimeline jobId={job.id} currentState={state} />
      {isAnalystPlus && state !== "approved" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Take action</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea
              data-testid="textarea-approval-reason"
              placeholder="Optional reason (recorded in the audit log)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
            />
            <div className="flex flex-wrap gap-2">
              {(state === "draft" || state === "rejected") && (
                <Button
                  data-testid="button-approval-submit"
                  onClick={() => transition.mutate("submit")}
                  disabled={transition.isPending}
                >
                  <Send className="mr-2 h-4 w-4" />
                  Submit for review
                </Button>
              )}
              {state === "submitted" && (
                <Button
                  data-testid="button-approval-review"
                  onClick={() => transition.mutate("review")}
                  disabled={transition.isPending}
                >
                  <Eye className="mr-2 h-4 w-4" />
                  Mark reviewed
                </Button>
              )}
              {state === "reviewed" && isAdmin && (
                <Button
                  data-testid="button-approval-approve"
                  onClick={() => transition.mutate("approve")}
                  disabled={transition.isPending}
                >
                  <ShieldCheckIcon className="mr-2 h-4 w-4" />
                  Approve
                </Button>
              )}
              {(state === "submitted" || state === "reviewed") && (
                <Button
                  variant="destructive"
                  data-testid="button-approval-reject"
                  onClick={() => transition.mutate("reject")}
                  disabled={transition.isPending}
                >
                  <XIcon className="mr-2 h-4 w-4" />
                  Reject
                </Button>
              )}
            </div>
            {state === "reviewed" && !isAdmin && (
              <p className="text-xs text-muted-foreground">
                Final approval requires the admin role (separation of duties).
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/**
 * Task #180 — "Finish in Power BI" guided punch list. Reads the honest,
 * server-computed checklist (`GET /api/jobs/:id/punch-list`) — every item is
 * derived from a real engine flag, so the list self-empties as coverage grows.
 * All guidance text is computed server-side so the on-screen list, the .md/.csv
 * exports, and the README section are byte-identical.
 */
interface PunchListItemT {
  order: number;
  category: string;
  categoryLabel: string;
  object: string;
  why: string;
  action: string;
  tool: string;
  reasons: string[];
  detail?: string;
}
interface PunchListT {
  jobId: string;
  jobName: string;
  totalItems: number;
  countsByCategory: Record<string, number>;
  items: PunchListItemT[];
  note: string;
}

const PUNCHLIST_CATEGORY_ORDER = [
  "expression_rewrite",
  "visual_measure_rewrite",
  "object_level_security",
  "unsupported_visual",
  "workspace_admin",
] as const;

function PunchListPanel({ jobId }: { jobId: string }) {
  const { canExport } = useSessionCapabilities();
  const { data, isLoading } = useQuery<PunchListT>({
    queryKey: ["/api/jobs", jobId, "punch-list"],
  });

  if (isLoading) {
    return (
      <div className="space-y-3" data-testid="punchlist-loading">
        <div className="h-16 animate-pulse rounded-lg bg-muted" />
        <div className="h-16 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  if (!data) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="text-punchlist-empty">
        No punch list available for this job yet.
      </p>
    );
  }

  if (data.totalItems === 0) {
    return (
      <div
        className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4"
        data-testid="punchlist-clean"
      >
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
        <div>
          <p className="font-medium">Nothing left to finish by hand.</p>
          <p className="text-sm text-muted-foreground">{data.note}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="punchlist-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
        <div className="flex items-center gap-2 text-sm">
          <ListChecks className="h-4 w-4 text-amber-600" />
          <span className="font-medium" data-testid="text-punchlist-count">
            {data.totalItems} manual step{data.totalItems === 1 ? "" : "s"} to finish in Power BI
          </span>
          <span className="text-muted-foreground">— derived only from the engine's real flags</span>
        </div>
        {canExport && (
          <div className="flex gap-2">
          <Button asChild size="sm" variant="outline" data-testid="link-punchlist-md">
            <a href={`/api/jobs/${jobId}/punch-list?format=md`} download>
              <Download className="mr-2 h-4 w-4" />
              Checklist (.md)
            </a>
          </Button>
          <Button asChild size="sm" variant="outline" data-testid="link-punchlist-csv">
            <a href={`/api/jobs/${jobId}/punch-list?format=csv`} download>
              <Download className="mr-2 h-4 w-4" />
              CSV
            </a>
          </Button>
          </div>
        )}
      </div>

      {PUNCHLIST_CATEGORY_ORDER.map((cat) => {
        const items = data.items.filter((i) => i.category === cat);
        if (items.length === 0) return null;
        return (
          <div key={cat} data-testid={`punchlist-group-${cat}`}>
            <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              {items[0].categoryLabel}
              <Badge variant="secondary" data-testid={`badge-punchlist-count-${cat}`}>
                {items.length}
              </Badge>
            </h4>
            <div className="space-y-2">
              {items.map((it) => (
                <Card key={it.order} data-testid={`card-punchlist-${it.order}`}>
                  <CardContent className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-sm font-medium" data-testid={`text-punchlist-object-${it.order}`}>
                        {it.order}. {it.object}
                      </span>
                      <Badge variant="outline" className="shrink-0" data-testid={`badge-punchlist-tool-${it.order}`}>
                        {it.tool}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      <span className="font-medium text-foreground">Why: </span>
                      {it.why}
                    </p>
                    <p className="text-sm">
                      <span className="font-medium">Do: </span>
                      {it.action}
                    </p>
                    {it.detail && (
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer select-none" data-testid={`toggle-punchlist-detail-${it.order}`}>
                          Show source &amp; emitted placeholder
                        </summary>
                        <pre className="mt-1 whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono">{it.detail}</pre>
                      </details>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        );
      })}

      <p className="text-xs text-muted-foreground" data-testid="text-punchlist-note">
        {data.note}
      </p>
    </div>
  );
}

/**
 * Task #449 — QVD-inventory confidence banner + review dialog.
 *
 * Shown only when the load script builds QVD paths through indirection the
 * static scan cannot evaluate (variables, loops, include files). The scanned
 * QVD list is real but possibly INCOMPLETE, so the app is flagged until an
 * analyst reviews the script and confirms the list — optionally adding refs
 * the scan missed. The confirmation is bound to the script's sha256: any
 * re-conversion invalidates it automatically (server-side derivation).
 */
type QvdInventoryData = {
  jobId: string;
  status: "auto" | "unconfirmed" | "confirmed";
  staleConfirmation: boolean;
  caveats: Array<{ code: string; count: number; message: string }>;
  scriptSha256: string | null;
  scanRefs: Array<{ basename: string; dirPaths: string[] }>;
  manualRefs: Array<{ basename: string; dirPaths: string[] }>;
  confirmation: {
    scriptSha256: string;
    confirmedBy: string | null;
    confirmedByUsername: string | null;
    confirmedAt: string;
    note: string | null;
  } | null;
};

const QVD_INV_CAVEAT_LABELS: Record<string, string> = {
  includes_not_expanded: "include files that were not fetched",
  dollar_expansion_not_evaluated: "variable ($) expansions",
  control_flow_not_evaluated: "loops or conditionals",
};

function QvdInventorySection({ jobId, open }: { jobId: string; open: boolean }) {
  const { toast } = useToast();
  const { canEdit: isAnalystPlus } = useSessionCapabilities();

  const invQuery = useQuery<QvdInventoryData>({
    queryKey: ["/api/jobs", jobId, "qvd-inventory"],
    enabled: open && !!jobId,
  });
  const inv = invQuery.data;

  const [reviewOpen, setReviewOpen] = useState(false);
  const [addedPaths, setAddedPaths] = useState("");
  const [note, setNote] = useState("");

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "qvd-inventory"] });
    queryClient.invalidateQueries({ queryKey: ["/api/landing-requirements"] });
  };

  const confirmMut = useMutation({
    mutationFn: async () => {
      const addedRefs = addedPaths
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((path) => ({ path }));
      const res = await apiRequest("POST", `/api/jobs/${jobId}/qvd-inventory/confirm`, {
        scriptSha256: inv?.scriptSha256,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(addedRefs.length > 0 ? { addedRefs } : {}),
      });
      return res.json();
    },
    onSuccess: () => {
      invalidate();
      setReviewOpen(false);
      toast({
        title: "QVD inventory confirmed",
        description: "This app's QVD list is now treated as reviewer-confirmed.",
      });
    },
    onError: (e: any) => {
      // A 409 means the script changed under the reviewer (re-conversion):
      // refetch so the dialog shows the CURRENT script's facts.
      invalidate();
      toast({
        title: "Confirmation failed",
        description: e?.message ?? "Error",
        variant: "destructive",
      });
    },
  });

  const revokeMut = useMutation({
    mutationFn: async () =>
      apiRequest("DELETE", `/api/jobs/${jobId}/qvd-inventory/confirm`),
    onSuccess: () => {
      invalidate();
      setReviewOpen(false);
      toast({
        title: "Confirmation revoked",
        description: "The app is flagged as unconfirmed again.",
      });
    },
    onError: (e: any) => {
      toast({
        title: "Revoke failed",
        description: e?.message ?? "Error",
        variant: "destructive",
      });
    },
  });

  if (!inv || inv.status === "auto") return null;

  const caveatLabels = inv.caveats
    .map((c) => QVD_INV_CAVEAT_LABELS[c.code] ?? c.code)
    .join(", ");

  const openReview = () => {
    setAddedPaths(
      (inv.manualRefs ?? [])
        .map((r) => (r.dirPaths.length > 0 ? `${r.dirPaths[0]}/${r.basename}` : r.basename))
        .join("\n"),
    );
    setNote(inv.confirmation?.note ?? "");
    setReviewOpen(true);
  };

  return (
    <>
      {inv.status === "unconfirmed" ? (
        <div
          className="flex items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3"
          data-testid="banner-qvd-inventory-unconfirmed"
        >
          <div className="flex items-start gap-2 text-sm">
            <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
            <div>
              <span className="font-medium">QVD inventory unconfirmed</span>
              <span className="text-muted-foreground">
                {" "}— this script builds QVD paths with {caveatLabels}, so the{" "}
                {inv.scanRefs.length} statically found QVD reference
                {inv.scanRefs.length === 1 ? "" : "s"} may not be the whole list.
                {inv.staleConfirmation
                  ? " A previous confirmation was invalidated by a re-conversion."
                  : ""}
              </span>
            </div>
          </div>
          {isAnalystPlus && (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              onClick={openReview}
              data-testid="button-review-qvd-inventory"
            >
              Review & confirm
            </Button>
          )}
        </div>
      ) : (
        <div
          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2"
          data-testid="banner-qvd-inventory-confirmed"
        >
          <div className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="font-medium">QVD inventory confirmed</span>
            <span className="text-muted-foreground truncate">
              by {inv.confirmation?.confirmedByUsername ?? "unknown"}
              {inv.confirmation?.confirmedAt
                ? ` on ${new Date(inv.confirmation.confirmedAt).toLocaleDateString()}`
                : ""}
              {inv.manualRefs.length > 0
                ? ` · ${inv.manualRefs.length} hand-added ref${inv.manualRefs.length === 1 ? "" : "s"}`
                : ""}
            </span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0"
            onClick={openReview}
            data-testid="button-view-qvd-inventory"
          >
            View
          </Button>
        </div>
      )}

      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent aria-describedby={undefined} className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>QVD inventory review</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">
                Why this app is flagged
              </p>
              <ul className="space-y-1">
                {inv.caveats.map((c) => (
                  <li key={c.code} className="text-sm flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 mt-0.5 shrink-0" />
                    <span>{c.message}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">
                Statically found QVD references ({inv.scanRefs.length})
              </p>
              {inv.scanRefs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  None — every QVD path in this script is built dynamically.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto rounded border p-2 space-y-0.5">
                  {inv.scanRefs.map((r) => (
                    <p key={r.basename} className="text-xs font-mono truncate">
                      {r.basename}
                      {r.dirPaths.length > 0 && (
                        <span className="text-muted-foreground"> — {r.dirPaths.join("; ")}</span>
                      )}
                    </p>
                  ))}
                </div>
              )}
            </div>
            {isAnalystPlus && (
              <>
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">
                    QVDs the scan missed (one path or file name per line, optional)
                  </p>
                  <Textarea
                    value={addedPaths}
                    onChange={(e) => setAddedPaths(e.target.value)}
                    placeholder={"lib://Extracts/Sales_2024.qvd\nCustomerDim.qvd"}
                    rows={4}
                    className="font-mono text-xs"
                    data-testid="input-qvd-inventory-added"
                  />
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">
                    Note (optional)
                  </p>
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={2000}
                    placeholder="e.g. Verified against the production QVD folder on …"
                    data-testid="input-qvd-inventory-note"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Confirming records that you reviewed the load script and the QVD list
                  above (plus any you added) is complete for the current script. A
                  re-conversion automatically returns the app to "unconfirmed".
                </p>
              </>
            )}
          </div>
          <div className="flex justify-between gap-2 pt-2 border-t">
            <div>
              {isAnalystPlus && inv.confirmation && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => revokeMut.mutate()}
                  disabled={revokeMut.isPending}
                  data-testid="button-revoke-qvd-inventory"
                >
                  Revoke confirmation
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setReviewOpen(false)}>
                Close
              </Button>
              {isAnalystPlus && (
                <Button
                  size="sm"
                  onClick={() => confirmMut.mutate()}
                  disabled={confirmMut.isPending || !inv.scriptSha256}
                  data-testid="button-confirm-qvd-inventory"
                >
                  {inv.status === "confirmed" ? "Re-confirm" : "Confirm QVD list"}
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ConversionReportDialog({
  job,
  open,
  onClose,
  onDownload,
}: ConversionReportDialogProps) {
  const { canExport } = useSessionCapabilities();
  const [postprocessLogOpen, setPostprocessLogOpen] = useState(false);
  // Lazy-load the postprocess log only when the analyst opens the
  // dialog. Falls back to 404/empty silently — log retrieval is
  // best-effort UX, not a blocker for the rest of the report.
  const postprocessLogQuery = useQuery<{
    status: string;
    completedAt: string | null;
    errorMessage: string | null;
    postprocessLog: string | null;
    validatedPbixPath: string | null;
  }>({
    queryKey: ["/api/postprocess/jobs/by-conversion", job?.id],
    enabled: postprocessLogOpen && !!job?.id,
  });
  // Fallback path: if the conversion-report stamp is missing (e.g.
  // sidecar wrote `/result` but the report-stamp best-effort try/
  // catch swallowed an error), still surface the postprocess card
  // by querying the row directly. Lazy — only fires when the stamp
  // is absent, so happy-path renders stay one query lighter.
  const reportFromJob = job?.conversionReport as ConversionReportType | null;
  const stampPresent = !!reportFromJob?.pbixPostprocess;
  type PostprocessFallback = {
    status: string;
    completedAt: string | null;
    errorMessage: string | null;
    postprocessLog: string | null;
    validatedPbixPath: string | null;
    details: Record<string, unknown> | null;
  };
  const postprocessFallbackQuery = useQuery<PostprocessFallback | null>({
    // Distinct cache key from the dialog-loader above so the two
    // queries don't share a cache entry (same endpoint, different
    // enabled condition / lifetime). The default queryFn joins
    // key segments into the URL path, which would 404 on the
    // "fallback" suffix — so we provide an explicit queryFn that
    // hits the real endpoint and treat the discriminator as a
    // cache-key-only value.
    queryKey: ["/api/postprocess/jobs/by-conversion", job?.id, "fallback"],
    queryFn: async () => {
      const res = await fetch(
        `/api/postprocess/jobs/by-conversion/${job?.id}`,
        { credentials: "include" },
      );
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return (await res.json()) as PostprocessFallback;
    },
    enabled: !stampPresent && !!job?.id,
    retry: false,
  });

  const [activeTab, setActiveTab] = useState("summary");

  useEffect(() => {
    if (open) setActiveTab("summary");
  }, [job?.id, open]);

  if (!job) return null;

  const report = job.conversionReport as ConversionReportType | null;

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent
        aria-describedby={undefined}
        // Tour-card clicks no longer dismiss this dialog: the exemption is
        // applied centrally in ui/dialog.tsx via guardTourInteractOutside.
        className="max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
              <FileText className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-lg">{job.name}</p>
              <p className="text-sm font-normal text-muted-foreground">
                Conversion Report
              </p>
            </div>
          </DialogTitle>
        </DialogHeader>

        <SidecarStatusBanner />

        <ReviewVerdict
          job={job}
          report={report}
          onDownload={onDownload}
          onReview={setActiveTab}
        />

        <QvdInventorySection jobId={job.id} open={open} />

        <DataLocationSection jobId={job.id} open={open} />

        <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 overflow-hidden flex flex-col">
          <TabsList className="w-full justify-start">
            <TabsTrigger value="summary" className="gap-2" data-testid="tab-summary">
              <ClipboardList className="h-4 w-4" />
              Summary
            </TabsTrigger>
            <TabsTrigger value="mappings" className="gap-2" data-testid="tab-mappings">
              <Database className="h-4 w-4" />
              Field Mappings
            </TabsTrigger>
            <TabsTrigger value="expressions" className="gap-2" data-testid="tab-expressions">
              <Code2 className="h-4 w-4" />
              Expressions
            </TabsTrigger>
            <TabsTrigger value="datasources" className="gap-2" data-testid="tab-datasources">
              <Layers className="h-4 w-4" />
              Data Sources
            </TabsTrigger>
            <TabsTrigger value="visuals" className="gap-2" data-testid="tab-visuals">
              <BarChart3 className="h-4 w-4" />
              Visuals
            </TabsTrigger>
            <TabsTrigger value="ai-suggestions" className="gap-2" data-testid="tab-ai-suggestions">
              <Sparkles className="h-4 w-4" />
              AI suggestions
            </TabsTrigger>
            <TabsTrigger value="visual-fidelity" className="gap-2" data-testid="tab-visual-fidelity">
              <BarChart3 className="h-4 w-4" />
              Visual fidelity
            </TabsTrigger>
            <TabsTrigger value="finish-powerbi" className="gap-2" data-testid="tab-finish-powerbi">
              <ListChecks className="h-4 w-4" />
              Finish in Power BI
            </TabsTrigger>
            <TabsTrigger value="approval" className="gap-2" data-testid="tab-approval">
              <ShieldCheckIcon className="h-4 w-4" />
              Approval
            </TabsTrigger>
          </TabsList>

          <ScrollArea className="flex-1 mt-4">
            <TabsContent value="summary" className="mt-0">
              <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
                <div className="flex items-center gap-2 text-sm">
                  <ShieldCheckIcon className="h-4 w-4 text-primary" />
                  <span className="font-medium">Conversion Fidelity Report</span>
                  <span className="text-muted-foreground">— printable, honest FAITHFUL / NEEDS-REVIEW / REFUSED breakdown</span>
                </div>
                <Button asChild size="sm" variant="outline" data-testid="link-open-fidelity-report">
                  <Link href={`/fidelity/${job.id}`}>Open full report</Link>
                </Button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">
                      Source File
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-sm text-muted-foreground">File Name</span>
                      <span className="text-sm font-medium">{job.sourceFileName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-sm text-muted-foreground">File Size</span>
                      <span className="text-sm font-medium">
                        {formatFileSize(job.sourceFileSize)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-sm text-muted-foreground">File Type</span>
                      <Badge variant="outline">{job.sourceFileType.toUpperCase()}</Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">
                      Conversion Results
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-sm text-muted-foreground">Records Processed</span>
                      <span className="text-sm font-medium">
                        {job.recordCount?.toLocaleString() || "N/A"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-sm text-muted-foreground">Fields Converted</span>
                      <span className="text-sm font-medium">{job.fieldCount || "N/A"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-sm text-muted-foreground">Status</span>
                      <Badge
                        variant={
                          job.status === "completed"
                            ? "default"
                            : job.status === "completed_unverified"
                            ? "outline"
                            : "destructive"
                        }
                        className={job.status === "completed_unverified" ? "border-amber-500 text-amber-600" : undefined}
                        data-testid="badge-job-status"
                      >
                        {job.status === "completed" ? (
                          <>
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Success
                          </>
                        ) : job.status === "completed_unverified" ? (
                          <>
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Completed (Unverified)
                          </>
                        ) : (
                          <>
                            <XCircle className="mr-1 h-3 w-3" />
                            Failed
                          </>
                        )}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                {report?.storageModeRecommendations && report.storageModeRecommendations.length > 0 && (
                  <Card className="md:col-span-2" data-testid="card-storage-mode">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                        <Layers className="h-4 w-4 text-primary" />
                        Storage mode (Import / DirectQuery / Composite)
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <StorageModeDecisionList
                        jobId={job?.id ?? ""}
                        recommendations={report.storageModeRecommendations}
                        decisions={report.storageModeDecisions ?? {}}
                      />
                    </CardContent>
                  </Card>
                )}

                {report?.modelExtensions && (
                  (report.modelExtensions.counts.incrementalRefresh +
                    report.modelExtensions.counts.cyclicGroups +
                    report.modelExtensions.counts.calendarIslands >
                    0) && (
                  <Card className="md:col-span-2" data-testid="card-model-extensions">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                        <Layers className="h-4 w-4 text-primary" />
                        Power BI model rebuild guidance
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {report.modelExtensions.incrementalRefresh.length > 0 && (
                        <div data-testid="section-model-incremental">
                          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                            Incremental refresh candidates ({report.modelExtensions.incrementalRefresh.length})
                          </p>
                          <IncrementalRefreshConfirmList
                            jobId={job?.id ?? ""}
                            candidates={report.modelExtensions.incrementalRefresh}
                            decisions={report.incrementalRefreshDecisions ?? {}}
                          />
                        </div>
                      )}
                      {report.modelExtensions.cyclicGroups.length > 0 && (
                        <div data-testid="section-model-cyclic">
                          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                            Cyclic groups → Field Parameters ({report.modelExtensions.cyclicGroups.length})
                          </p>
                          <ul className="space-y-1.5 text-sm">
                            {report.modelExtensions.cyclicGroups.map((c, i) => (
                              <li
                                key={`cg-${c.qlikObjectId}-${i}`}
                                className="rounded-md border p-2"
                                data-testid={`row-cyclic-${c.qlikObjectId}`}
                              >
                                <div className="flex items-center gap-2">
                                  <code className="text-xs font-medium">{c.sheetName}</code>
                                  {c.inferredChoices.length > 0 && (
                                    <Badge variant="outline" className="text-xs">
                                      {c.inferredChoices.join(" / ")}
                                    </Badge>
                                  )}
                                </div>
                                <p className="mt-1 text-xs text-muted-foreground">{c.rationale}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {report.modelExtensions.calendarIslands.length > 0 && (
                        <div data-testid="section-model-calendar">
                          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                            Calendar islands → USERELATIONSHIP ({report.modelExtensions.calendarIslands.length})
                          </p>
                          <ul className="space-y-1.5 text-sm">
                            {report.modelExtensions.calendarIslands.map((c) => (
                              <li
                                key={`ci-${c.factTable}`}
                                className="rounded-md border p-2"
                                data-testid={`row-calendar-${c.factTable}`}
                              >
                                <div className="flex items-center gap-2">
                                  <code className="text-xs font-medium">{c.factTable}</code>
                                  {c.dateColumns.map((d) => (
                                    <Badge key={d} variant="outline" className="text-xs">{d}</Badge>
                                  ))}
                                </div>
                                <p className="mt-1 text-xs text-muted-foreground">{c.rationale}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                  )
                )}

                {report?.summary && (
                  <>
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">
                          Conversion Statistics
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="text-center p-3 rounded-md bg-accent/10">
                            <p className="text-2xl font-bold text-accent">
                              {report.summary.convertedFields}
                            </p>
                            <p className="text-xs text-muted-foreground">Fields Converted</p>
                          </div>
                          <div className="text-center p-3 rounded-md bg-chart-4/10">
                            <p className="text-2xl font-bold text-chart-4">
                              {report.summary.warningsCount}
                            </p>
                            <p className="text-xs text-muted-foreground">Warnings</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="md:col-span-2">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-accent" />
                          Validation Summary
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                          <div className="space-y-2">
                            <p className="text-xs text-muted-foreground">Source Records</p>
                            <p className="text-xl font-bold">
                              {report.qvdMetadata?.recordCount?.toLocaleString() || job.recordCount?.toLocaleString() || "N/A"}
                            </p>
                          </div>
                          <div className="space-y-2">
                            <p className="text-xs text-muted-foreground">Output Records</p>
                            <p className="text-xl font-bold">
                              {job.recordCount?.toLocaleString() || "N/A"}
                            </p>
                          </div>
                          <div className="space-y-2">
                            <p className="text-xs text-muted-foreground">Field Mapping Accuracy</p>
                            <div className="flex items-center gap-2">
                              <p className="text-xl font-bold text-accent">
                                {report.summary.totalFields > 0 
                                  ? Math.round((report.summary.convertedFields / report.summary.totalFields) * 100)
                                  : 100}%
                              </p>
                            </div>
                            <Progress 
                              value={report.summary.totalFields > 0 
                                ? Math.round((report.summary.convertedFields / report.summary.totalFields) * 100)
                                : 100} 
                              className="h-1.5" 
                            />
                          </div>
                          <div className="space-y-2">
                            <p className="text-xs text-muted-foreground">Data Integrity</p>
                            {job.status === "completed" && report.summary.errorsCount === 0 ? (
                              <div className="flex items-center gap-2">
                                <CheckCircle2 className="h-5 w-5 text-accent" />
                                <span className="text-sm font-medium">Verified</span>
                              </div>
                            ) : job.status === "completed" && report.summary.errorsCount > 0 ? (
                              <div className="flex items-center gap-2">
                                <AlertTriangle className="h-5 w-5 text-chart-4" />
                                <span className="text-sm font-medium">{report.summary.errorsCount} Issues</span>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2">
                                <Clock className="h-5 w-5 text-muted-foreground" />
                                <span className="text-sm font-medium">Pending</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    {/* Postprocess card lives outside this summary
                        fragment (rendered after `</>`) so partial
                        reports without a summary block still surface
                        sidecar status to the analyst. */}

                    {report.sectionAccessTranslation && (
                      <Card className="md:col-span-2" data-testid="card-section-access-translation">
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                            <ShieldCheck className="h-4 w-4 text-accent" />
                            Security · Section Access → RLS
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Roles</p>
                              <p className="text-xl font-bold" data-testid="text-rls-total">
                                {report.sectionAccessTranslation.counts.total}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Translated</p>
                              <p className="text-xl font-bold text-accent" data-testid="text-rls-converted">
                                {report.sectionAccessTranslation.counts.converted}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Needs Review</p>
                              <p className="text-xl font-bold text-chart-4" data-testid="text-rls-needs-review">
                                {report.sectionAccessTranslation.counts.needsReview}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Manual</p>
                              <p className="text-xl font-bold text-chart-4" data-testid="text-rls-manual">
                                {report.sectionAccessTranslation.counts.manualRequired}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Incompatible</p>
                              <p className="text-xl font-bold text-destructive" data-testid="text-rls-incompatible">
                                {report.sectionAccessTranslation.counts.incompatible ?? 0}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">AD Domain</p>
                              <p className="text-sm font-mono font-medium" data-testid="text-rls-ad-domain">
                                {report.sectionAccessTranslation.adDomain.defaultDomain}\
                                {report.sectionAccessTranslation.adDomain.upnSuffix
                                  ? ` · @${report.sectionAccessTranslation.adDomain.upnSuffix}`
                                  : ""}
                              </p>
                            </div>
                          </div>
                          {report.sectionAccessTranslation.perRole.length > 0 && (
                            <div className="mt-4 space-y-2">
                              {report.sectionAccessTranslation.perRole.map((role) => (
                                <div
                                  key={role.roleName}
                                  className="flex items-start justify-between gap-3 rounded-md border p-2 text-sm"
                                  data-testid={`row-rls-role-${role.roleName}`}
                                >
                                  <div className="flex-1">
                                    <div className="flex items-center gap-2">
                                      <code className="text-xs font-medium">{role.roleName}</code>
                                      <Badge variant="outline" className="text-xs" data-testid={`badge-rls-branch-${role.roleName}`}>
                                        {role.branch}
                                      </Badge>
                                      <Badge
                                        variant={
                                          role.conversionStatus === "converted"
                                            ? "default"
                                            : role.conversionStatus === "incompatible"
                                              ? "destructive"
                                              : "secondary"
                                        }
                                        className="text-xs"
                                        data-testid={`badge-rls-status-${role.roleName}`}
                                      >
                                        {role.conversionStatus}
                                      </Badge>
                                    </div>
                                    {role.warnings.length > 0 && (
                                      <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">
                                        {role.warnings.map((w, i) => (
                                          <li key={i}>{w}</li>
                                        ))}
                                      </ul>
                                    )}
                                    {role.omittedColumns.length > 0 && (
                                      <p className="mt-1 text-xs text-muted-foreground">
                                        OLS hide:{" "}
                                        {role.omittedColumns
                                          .map((c) => `${c.table}[${c.column}]`)
                                          .join(", ")}
                                      </p>
                                    )}
                                  </div>
                                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                                    {Math.round(role.confidenceScore * 100)}%
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    )}

                    {report.timeIntelligence && (
                      <Card className="md:col-span-2" data-testid="card-time-intelligence">
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                            <Clock className="h-4 w-4 text-chart-4" />
                            Time Intelligence · Date table
                            {report.timeIntelligence.needsReview && (
                              <Badge
                                variant="secondary"
                                className="text-xs"
                                data-testid="badge-time-intel-review"
                              >
                                Verify after refresh
                              </Badge>
                            )}
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Date table</p>
                              <p className="text-sm font-mono font-medium" data-testid="text-time-intel-date-table">
                                {report.timeIntelligence.dateTable.name}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Range source</p>
                              <p className="text-sm font-mono font-medium" data-testid="text-time-intel-range-source">
                                {report.timeIntelligence.dateTable.factTable}[
                                {report.timeIntelligence.dateTable.dateColumn}]
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Fixed fallback window</p>
                              <p className="text-sm font-mono font-medium" data-testid="text-time-intel-window">
                                {report.timeIntelligence.dateTable.fixedWindow.startYear}–
                                {report.timeIntelligence.dateTable.fixedWindow.endYear}
                              </p>
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Derivation</p>
                              <p className="text-sm font-mono font-medium" data-testid="text-time-intel-derivation">
                                fact min/max
                              </p>
                            </div>
                          </div>
                          {report.timeIntelligence.warnings.length > 0 && (
                            <ul
                              className="mt-4 list-disc pl-4 text-xs text-muted-foreground space-y-1"
                              data-testid="list-time-intel-warnings"
                            >
                              {report.timeIntelligence.warnings.map((w, i) => (
                                <li key={i} data-testid={`text-time-intel-warning-${i}`}>
                                  {w}
                                </li>
                              ))}
                            </ul>
                          )}
                        </CardContent>
                      </Card>
                    )}

                    {report.qvdMetadata && (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm font-medium text-muted-foreground">
                            QVD Metadata
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-2">
                          <div className="flex justify-between">
                            <span className="text-sm text-muted-foreground">Table Name</span>
                            <span className="text-sm font-medium font-mono">
                              {report.qvdMetadata.tableName}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-sm text-muted-foreground">Creator</span>
                            <span className="text-sm font-medium">
                              {report.qvdMetadata.creator}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-sm text-muted-foreground">Created</span>
                            <span className="text-sm font-medium">
                              {report.qvdMetadata.creationTime}
                            </span>
                          </div>
                        </CardContent>
                      </Card>
                    )}
                  </>
                )}

                {/* Task #129 — sidecar fail-closed banner. Renders
                    above the postprocess card whenever the worker
                    stamped `sidecarValidation.skipped` because at
                    least one configured sidecar fleet was DOWN at
                    completion time. The status badge on the page
                    header should also read `completed_unverified`. */}
                {report?.sidecarValidation?.skipped && (
                  <Card
                    className="md:col-span-2 mt-4 border-amber-500/60 bg-amber-50/40 dark:bg-amber-950/20"
                    data-testid="card-sidecar-fail-closed"
                  >
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-amber-500" />
                        PBIX validation: SKIPPED — sidecar fleet down
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p
                        className="text-sm text-amber-800 dark:text-amber-200"
                        data-testid="text-sidecar-fail-closed-detail"
                      >
                        This conversion finished while the following sidecar
                        fleet(s) were unreachable:{" "}
                        <span className="font-semibold">
                          {report.sidecarValidation.downFleets.join(", ")}
                        </span>
                        . The PBIX is downloadable, but it has not been opened
                        in Power BI Desktop and visual fidelity has not been
                        measured. The job status is{" "}
                        <code className="font-mono text-xs">
                          completed_unverified
                        </code>{" "}
                        until the sidecar(s) recover and the queued check
                        passes — at which point it is promoted automatically
                        to <code className="font-mono text-xs">completed</code>.
                      </p>
                    </CardContent>
                  </Card>
                )}

                {/* Postprocess card — independent of report.summary
                    so partial reports still surface sidecar status. */}
                {(() => {
                  type PpCardView = {
                    status: string;
                    completedAt: string | Date | null;
                    durationMs: number | null;
                    errorMessage: string | null;
                  };
                  const ppStamp = report?.pbixPostprocess;
                  const ppFallback = postprocessFallbackQuery.data;
                  const pp: PpCardView | null = ppStamp
                    ? {
                        status: ppStamp.status,
                        completedAt: ppStamp.completedAt ?? null,
                        durationMs: ppStamp.durationMs ?? null,
                        errorMessage: ppStamp.errorMessage ?? null,
                      }
                    : ppFallback
                    ? {
                        status: ppFallback.status,
                        completedAt: ppFallback.completedAt,
                        durationMs: null,
                        errorMessage: ppFallback.errorMessage,
                      }
                    : null;
                  // Task #79: per-job "not yet opened" badge. When the
                  // conversion is complete but neither the stamp nor
                  // the fallback query returned a postprocess row, the
                  // PBIX has NOT been opened in Power BI Desktop and
                  // analysts must not interpret a green "validated"
                  // overall status as proof the file works.
                  if (!pp) {
                    if (job?.status !== "completed") return null;
                    return (
                      <Card
                        className="md:col-span-2 mt-4 border-amber-500/40"
                        data-testid="card-pbix-postprocess-pending"
                      >
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                            <ShieldCheck className="h-4 w-4 text-amber-500" />
                            Power BI Desktop · Postprocess
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <p
                            className="text-sm text-amber-700 dark:text-amber-400"
                            data-testid="text-pbix-postprocess-not-opened"
                          >
                            This PBIX has not yet been opened in Power BI Desktop.
                            The conversion succeeded, but compile/refresh validation
                            is still pending in the sidecar queue.
                          </p>
                        </CardContent>
                      </Card>
                    );
                  }
                  return (
                    <Card
                      className="md:col-span-2 mt-4"
                      data-testid="card-pbix-postprocess"
                    >
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-accent" />
                          Power BI Desktop · Postprocess
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="flex items-center justify-between gap-3">
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">
                              Sidecar status
                            </p>
                            <p
                              className={
                                "text-base font-semibold " +
                                (pp.status === "passed"
                                  ? "text-accent"
                                  : "text-destructive")
                              }
                              data-testid="text-pbix-postprocess-status"
                            >
                              {String(pp.status).replace(/_/g, " ")}
                            </p>
                          </div>
                          <div className="space-y-1 text-right">
                            <p className="text-xs text-muted-foreground">
                              Completed
                            </p>
                            <p
                              className="text-sm font-mono"
                              data-testid="text-pbix-postprocess-completed"
                            >
                              {pp.completedAt
                                ? new Date(pp.completedAt).toLocaleString()
                                : "—"}
                              {pp.durationMs != null
                                ? ` · ${Math.round(pp.durationMs / 1000)}s`
                                : ""}
                            </p>
                          </div>
                        </div>
                        {pp.errorMessage && (
                          <p
                            className="mt-3 text-xs text-destructive whitespace-pre-wrap"
                            data-testid="text-pbix-postprocess-error"
                          >
                            {pp.errorMessage}
                          </p>
                        )}
                        {pp.status === "passed" &&
                          ppFallback?.details &&
                          typeof (ppFallback.details as Record<string, unknown>)
                            .validatedUploaded === "boolean" && (
                            <p
                              className="mt-2 text-xs text-muted-foreground"
                              data-testid="text-pbix-postprocess-validated-upload"
                            >
                              Validated PBIX upload:{" "}
                              {(ppFallback.details as Record<string, unknown>)
                                .validatedUploaded
                                ? "succeeded"
                                : "failed (see log)"}
                            </p>
                          )}
                        {job?.id && (
                          <button
                            type="button"
                            className="mt-3 text-xs text-primary underline-offset-2 hover:underline"
                            data-testid="button-view-pbix-postprocess-log"
                            onClick={() => setPostprocessLogOpen(true)}
                          >
                            View postprocess log
                          </button>
                        )}
                      </CardContent>
                    </Card>
                  );
                })()}
              </div>
            </TabsContent>

            <TabsContent value="mappings" className="mt-0">
              <Card>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Source Field</TableHead>
                        <TableHead>Source Type</TableHead>
                        <TableHead className="w-10"></TableHead>
                        <TableHead>Target Field</TableHead>
                        <TableHead>Target Type</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report?.dataTypeMapping?.map((mapping, index) => {
                        const diagnostic = report.sourceTypeDiagnostics?.entries.find(
                          (entry) => entry.field === mapping.sourceField,
                        );
                        const unknown =
                          mapping.sourceTypeMapping?.status === "unknown" ||
                          diagnostic?.requiresManualReview === true;
                        const rawType =
                          mapping.sourceTypeMapping?.rawSourceType ??
                          diagnostic?.rawSourceType ??
                          mapping.sourceType;
                        const fallback =
                          diagnostic?.physicalFallback ??
                          mapping.sourceTypeMapping?.physicalPowerBIType ??
                          mapping.targetType;
                        return (
                        <TableRow key={index} data-testid={`mapping-row-${index}`}>
                          <TableCell className="font-mono text-sm">
                            {mapping.sourceField}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={cn("text-xs", unknown && "border-amber-500 text-amber-700")}
                            >
                              {rawType ?? "Missing"}
                            </Badge>
                            {unknown && (
                              <p className="mt-1 text-xs text-amber-700">
                                Unknown source type; emitted as {fallback} fallback
                              </p>
                            )}
                          </TableCell>
                          <TableCell>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {mapping.targetField}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {mapping.targetType}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {unknown ? (
                              <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                                <AlertTriangle className="h-4 w-4" />
                                Review
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-green-700">
                                <CheckCircle2 className="h-4 w-4" />
                                Ready
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                        );
                      }) || (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                            No field mappings available
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="expressions" className="mt-0 space-y-4">
              {report?.expressionFidelity && report.expressionFidelity.total > 0 && (
                <ExpressionFidelitySummary fidelity={report.expressionFidelity} />
              )}
              <MeasureNamingPanel
                jobId={job.id}
                measureNaming={report?.measureNaming}
                measureOverrides={report?.measureOverrides}
              />
              <Card>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead>Original Expression</TableHead>
                        <TableHead>Converted (DAX/M)</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report?.expressionConversions?.map((expr, index) => (
                        <TableRow
                          key={index}
                          data-testid={
                            expr.status === "manual_review"
                              ? "row-expression-flagged"
                              : `row-expression-${index}`
                          }
                        >
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {expr.type}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs max-w-[200px] truncate">
                            {expr.original}
                          </TableCell>
                          <TableCell className="font-mono text-xs max-w-[200px] truncate">
                            {expr.converted}
                          </TableCell>
                          <TableCell>
                            {expr.status === "success" && (
                              <Badge className="bg-accent/10 text-accent border-accent/20">
                                <CheckCircle2 className="mr-1 h-3 w-3" />
                                Success
                              </Badge>
                            )}
                            {expr.status === "warning" && (
                              <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20">
                                <AlertTriangle className="mr-1 h-3 w-3" />
                                Warning
                              </Badge>
                            )}
                            {expr.status === "manual_review" && (
                              <Badge className="bg-destructive/10 text-destructive border-destructive/20">
                                <XCircle className="mr-1 h-3 w-3" />
                                Review
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      )) || (
                        <TableRow>
                          <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                            No expression conversions available
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="datasources" className="mt-0">
              <div className="space-y-4">
                <MFidelityPanel fidelity={report?.mFidelity} />
                <DeploymentChecklistPanel report={report} jobName={job.name} />
                <RelationshipsPanel relationships={report?.relationships} />
              </div>
            </TabsContent>

            <TabsContent value="ai-suggestions" className="mt-0">
              <AiSuggestionsPanel jobId={job.id} />
            </TabsContent>
            <TabsContent value="visuals" className="mt-0">
              <VisualFidelityPanel visualSummary={report?.visualSummary} />
            </TabsContent>
            <TabsContent value="visual-fidelity" className="mt-0">
              <VisualDiffPanel conversionJobId={job.id} />
            </TabsContent>
            <TabsContent value="finish-powerbi" className="mt-0">
              <PunchListPanel jobId={job.id} />
            </TabsContent>
            <TabsContent value="approval" className="mt-0">
              <ApprovalPanel job={job} />
            </TabsContent>
          </ScrollArea>
        </Tabs>

        <div className="flex justify-end gap-2 pt-4 border-t mt-4">
          <Button variant="outline" onClick={onClose} data-testid="button-close-report">
            Close
          </Button>
          {canExport && (job.status === "completed" || job.status === "completed_unverified") && (
            <Button onClick={onDownload} data-testid="button-download-pbix">
              <Download className="mr-2 h-4 w-4" />
              Download PBIX
            </Button>
          )}
        </div>
      </DialogContent>
      <Dialog open={postprocessLogOpen} onOpenChange={setPostprocessLogOpen}>
        <DialogContent aria-describedby={undefined} className="max-w-3xl max-h-[80vh] flex flex-col" data-testid="dialog-pbix-postprocess-log">
          <DialogHeader>
            <DialogTitle>Power BI Desktop · Postprocess log</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
            {postprocessLogQuery.isLoading && (
              <p className="text-muted-foreground">Loading log…</p>
            )}
            {postprocessLogQuery.isError && (
              <p className="text-destructive" data-testid="text-pbix-postprocess-log-error">
                Could not load postprocess log (the sidecar may not have run yet).
              </p>
            )}
            {postprocessLogQuery.data && (
              <pre data-testid="text-pbix-postprocess-log">
                {postprocessLogQuery.data.postprocessLog?.trim() || "(no log captured)"}
              </pre>
            )}
          </div>
          <div className="flex justify-end pt-2">
            <Button variant="outline" onClick={() => setPostprocessLogOpen(false)}>
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

// ─── Task #132 — Incremental refresh confirmation step ──────────────────────

interface IncrementalRefreshCandidateView {
  tableName: string;
  dateColumn: string;
  sourceKind: string;
  recommendedWindow: { historyYears: number; incrementalDays: number };
  rationale: string;
}

interface IncrementalRefreshDecisionView {
  confirmed: boolean;
  dateColumn: string;
  historyYears: number;
  incrementalDays: number;
}

type StorageModeRecommendationView = {
  tableName: string;
  recommendedMode: "import" | "direct_query" | "dual";
  sourceKind: string;
  recordCount: number | null;
  reasonCode: string;
  rationale: string;
  foldingWarnings: string[];
};

function StorageModeDecisionList(props: {
  jobId: string;
  recommendations: StorageModeRecommendationView[];
  decisions: Record<string, { mode: "import" | "direct_query" | "dual" }>;
}) {
  const { jobId, recommendations, decisions } = props;
  const { toast } = useToast();
  const buildInitial = (
    rs: StorageModeRecommendationView[],
    ds: Record<string, { mode: "import" | "direct_query" | "dual" }>,
  ): Record<string, { mode: "import" | "direct_query" | "dual" }> => {
    const out: Record<string, { mode: "import" | "direct_query" | "dual" }> = {};
    for (const r of rs) {
      out[r.tableName] = ds[r.tableName] ?? { mode: r.recommendedMode };
    }
    return out;
  };
  const [edits, setEdits] = useState<Record<string, { mode: "import" | "direct_query" | "dual" }>>(
    () => buildInitial(recommendations, decisions),
  );
  // Per-table acknowledgement of folding warnings. The route refuses
  // DQ / Composite on a table with non-empty foldingWarnings unless
  // this flag is true for that table — mirrors backend contract.
  const [acks, setAcks] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setEdits(buildInitial(recommendations, decisions));
    setAcks({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, recommendations, decisions]);

  const mutation = useMutation({
    mutationFn: async (payload: {
      next: Record<string, { mode: "import" | "direct_query" | "dual" }>;
      acks: Record<string, boolean>;
    }) => {
      const ackOnly = Object.fromEntries(
        Object.entries(payload.acks).filter(([, v]) => v === true),
      );
      const r = await apiRequest("PUT", `/api/jobs/${jobId}/storage-mode-decisions`, {
        decisions: payload.next,
        ...(Object.keys(ackOnly).length > 0
          ? { acknowledgeFoldingWarnings: ackOnly }
          : {}),
      });
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Storage mode saved" });
    },
    onError: (err: Error) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });

  const recByTable = new Map(recommendations.map((r) => [r.tableName, r]));
  const needsAck = (table: string, mode: "import" | "direct_query" | "dual"): boolean => {
    if (mode === "import") return false;
    const rec = recByTable.get(table);
    return !!rec && rec.foldingWarnings.length > 0;
  };

  const setMode = (table: string, mode: "import" | "direct_query" | "dual") => {
    const next = { ...edits, [table]: { mode } };
    setEdits(next);
    // If this table requires acknowledgement and the analyst has not
    // checked the box, do NOT fire the PUT (the route would reject).
    // The save fires automatically as soon as the box is ticked.
    if (needsAck(table, mode) && !acks[table]) return;
    mutation.mutate({ next, acks });
  };

  const toggleAck = (table: string, value: boolean) => {
    const nextAcks = { ...acks, [table]: value };
    setAcks(nextAcks);
    const currentMode = edits[table]?.mode;
    if (value && currentMode && currentMode !== "import") {
      mutation.mutate({ next: edits, acks: nextAcks });
    }
  };

  const modeLabel = (m: "import" | "direct_query" | "dual"): string =>
    m === "import" ? "Import" : m === "direct_query" ? "DirectQuery" : "Composite (Dual)";

  return (
    <ul className="space-y-1.5 text-sm">
      {recommendations.map((r) => {
        const current = edits[r.tableName]?.mode ?? r.recommendedMode;
        const dqDisabled = r.reasonCode === "source_not_foldable";
        return (
          <li
            key={`sm-${r.tableName}`}
            className="rounded-md border p-2"
            data-testid={`row-storage-mode-${r.tableName}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <code className="text-xs font-medium">{r.tableName}</code>
              <Badge variant="outline" className="text-xs">{r.sourceKind}</Badge>
              {r.recordCount !== null && (
                <Badge variant="outline" className="text-xs">
                  {r.recordCount.toLocaleString()} rows
                </Badge>
              )}
              <Badge
                variant="secondary"
                className="text-xs"
                data-testid={`badge-storage-mode-recommended-${r.tableName}`}
              >
                Mode chosen: {modeLabel(current)}
                {current === "direct_query" || current === "dual" ? " (folding-checked)" : ""}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{r.rationale}</p>
            {r.foldingWarnings.length > 0 && (current === "direct_query" || current === "dual") && (
              <>
                <ul
                  className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs text-amber-700 dark:text-amber-400"
                  data-testid={`list-folding-warnings-${r.tableName}`}
                >
                  {r.foldingWarnings.map((w, i) => (
                    <li key={`fw-${r.tableName}-${i}`}>{w}</li>
                  ))}
                </ul>
                <label className="mt-1.5 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <input
                    type="checkbox"
                    checked={!!acks[r.tableName]}
                    onChange={(e) => toggleAck(r.tableName, e.target.checked)}
                    disabled={mutation.isPending}
                    data-testid={`checkbox-ack-folding-${r.tableName}`}
                  />
                  I accept the perf risk: published model may not fold to source.
                </label>
                {!acks[r.tableName] && (
                  <p
                    className="mt-1 text-xs text-amber-700 dark:text-amber-400"
                    data-testid={`text-ack-required-${r.tableName}`}
                  >
                    Tick the box to save this {modeLabel(current)} choice.
                  </p>
                )}
              </>
            )}
            <div className="mt-2 flex gap-2">
              {(["import", "direct_query", "dual"] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={current === m ? "default" : "outline"}
                  data-testid={`button-storage-mode-${m}-${r.tableName}`}
                  onClick={() => setMode(r.tableName, m)}
                  disabled={
                    mutation.isPending || (m !== "import" && dqDisabled)
                  }
                >
                  {modeLabel(m)}
                </Button>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function IncrementalRefreshConfirmList(props: {
  jobId: string;
  candidates: IncrementalRefreshCandidateView[];
  decisions: Record<string, IncrementalRefreshDecisionView>;
}) {
  const { jobId, candidates, decisions } = props;
  const { toast } = useToast();
  const buildInitial = (
    cs: IncrementalRefreshCandidateView[],
    ds: Record<string, IncrementalRefreshDecisionView>,
  ): Record<string, IncrementalRefreshDecisionView> => {
    const initial: Record<string, IncrementalRefreshDecisionView> = {};
    for (const c of cs) {
      initial[c.tableName] = ds[c.tableName] ?? {
        confirmed: false,
        dateColumn: c.dateColumn,
        historyYears: c.recommendedWindow.historyYears,
        incrementalDays: c.recommendedWindow.incrementalDays,
      };
    }
    return initial;
  };
  const [edits, setEdits] = useState<Record<string, IncrementalRefreshDecisionView>>(() =>
    buildInitial(candidates, decisions),
  );
  // Re-sync local state when the dialog is reused across jobs (or
  // when a fresh candidate set / saved decision lands from the
  // server). Without this, opening the report for a second job
  // would show the first job's edits.
  useEffect(() => {
    setEdits(buildInitial(candidates, decisions));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, candidates, decisions]);

  const mutation = useMutation({
    mutationFn: async (next: Record<string, IncrementalRefreshDecisionView>) => {
      const r = await apiRequest(
        "PUT",
        `/api/jobs/${jobId}/incremental-refresh-decisions`,
        { decisions: next },
      );
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Incremental refresh saved" });
    },
    onError: (err: Error) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });

  const updateRow = (table: string, patch: Partial<IncrementalRefreshDecisionView>) => {
    setEdits((prev) => ({ ...prev, [table]: { ...prev[table]!, ...patch } }));
  };

  const confirmRow = (table: string) => {
    const next = { ...edits, [table]: { ...edits[table]!, confirmed: true } };
    setEdits(next);
    mutation.mutate(next);
  };

  const unconfirmRow = (table: string) => {
    const next = { ...edits, [table]: { ...edits[table]!, confirmed: false } };
    setEdits(next);
    mutation.mutate(next);
  };

  return (
    <ul className="space-y-1.5 text-sm">
      {candidates.map((c) => {
        const row = edits[c.tableName]!;
        const isConfirmed = row.confirmed;
        return (
          <li
            key={`ir-${c.tableName}`}
            className="rounded-md border p-2"
            data-testid={`row-incremental-${c.tableName}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <code className="text-xs font-medium">{c.tableName}</code>
              <Badge variant="outline" className="text-xs">{c.sourceKind}</Badge>
              <Badge variant="secondary" className="text-xs">Premium SKU</Badge>
              {isConfirmed && (
                <Badge variant="default" className="text-xs" data-testid={`badge-incremental-confirmed-${c.tableName}`}>
                  <CheckCircle2 className="mr-1 h-3 w-3" />Confirmed
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{c.rationale}</p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="flex flex-col text-xs">
                <span className="mb-0.5 text-muted-foreground">
                  Date column <span className="opacity-60">(detected)</span>
                </span>
                {/*
                 * Read-only by design: the backend route constrains
                 * `dateColumn` to the detector's output (rejects any
                 * other value with NO_VALID_CANDIDATES). Surfacing it
                 * as a writable input would let analysts type a value
                 * the API would silently reject. Re-running the
                 * detector with a different date column requires
                 * re-uploading / re-parsing the source.
                 */}
                <Input
                  data-testid={`input-incremental-date-${c.tableName}`}
                  className="h-8 text-xs"
                  value={row.dateColumn}
                  readOnly
                  disabled
                />
              </label>
              <label className="flex flex-col text-xs">
                <span className="mb-0.5 text-muted-foreground">History (years)</span>
                <Input
                  data-testid={`input-incremental-years-${c.tableName}`}
                  type="number"
                  min={1}
                  max={50}
                  className="h-8 text-xs"
                  value={row.historyYears}
                  onChange={(e) => updateRow(c.tableName, { historyYears: Number(e.target.value) || 1 })}
                  disabled={isConfirmed}
                />
              </label>
              <label className="flex flex-col text-xs">
                <span className="mb-0.5 text-muted-foreground">Incremental (days)</span>
                <Input
                  data-testid={`input-incremental-days-${c.tableName}`}
                  type="number"
                  min={1}
                  max={3650}
                  className="h-8 text-xs"
                  value={row.incrementalDays}
                  onChange={(e) => updateRow(c.tableName, { incrementalDays: Number(e.target.value) || 1 })}
                  disabled={isConfirmed}
                />
              </label>
            </div>
            <div className="mt-2 flex justify-end gap-2">
              {!isConfirmed ? (
                <Button
                  size="sm"
                  data-testid={`button-incremental-confirm-${c.tableName}`}
                  onClick={() => confirmRow(c.tableName)}
                  disabled={mutation.isPending || !row.dateColumn.trim()}
                >
                  Confirm incremental refresh
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  data-testid={`button-incremental-edit-${c.tableName}`}
                  onClick={() => unconfirmRow(c.tableName)}
                  disabled={mutation.isPending}
                >
                  Edit
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
