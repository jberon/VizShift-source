/**
 * Task #499 — Pilot Coverage page.
 *
 * Shows the scenario × triage coverage matrix, the deterministic recommended
 * pilot set (with per-scenario swap controls), honest coverage gaps, and
 * CSV/Markdown pilot-plan export.
 *
 * Honesty: every label, reason, gap message, and the disclaimer render
 * VERBATIM from the server/shared module — this page never composes its own
 * claims about coverage or readiness. Exports post the chosen job ids; the
 * server re-derives all rows and gaps from persisted facts.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, Download, FileText, RotateCcw, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { downloadTextFile } from "@/lib/exportUtils";
import { useToast } from "@/hooks/use-toast";
import {
  PILOT_EMPTY_SET_MESSAGE,
  PILOT_SET_CARD_COPY,
  type PilotCandidate,
  type PilotCoverageMatrix,
  type PilotRecommendation,
} from "@shared/pilotCoverage";

interface PilotCoverageResponse {
  generatedAt: string;
  disclaimer: string;
  matrix: PilotCoverageMatrix;
  recommendation: PilotRecommendation;
}

export default function PilotCoverage() {
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery<PilotCoverageResponse>({
    queryKey: ["/api/pilot-coverage"],
  });
  // Per-scenario overrides of the recommended pick (jobId keyed by scenario).
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState<"csv" | "markdown" | null>(null);

  const matrix = data?.matrix;
  const rec = data?.recommendation;
  const slots = rec?.slots ?? [];
  const gaps = rec?.gaps ?? [];

  // Server-built candidate objects, addressable by id (set + slot lists).
  const candidateById: Record<string, PilotCandidate> = {};
  slots.forEach((slot) => {
    (slot.candidates ?? []).forEach((c) => {
      candidateById[c.jobId] = c;
    });
  });
  (rec?.set ?? []).forEach((c) => {
    candidateById[c.jobId] = c;
  });

  // The operator's current selection: recommended picks with any swaps
  // applied, deduped in slot order. All display strings stay server-built.
  const chosenIds: string[] = [];
  slots.forEach((slot) => {
    const chosen = overrides[slot.scenario] ?? slot.pickedJobId;
    if (chosen && chosenIds.indexOf(chosen) === -1) chosenIds.push(chosen);
  });
  const chosenSet = chosenIds
    .map((id) => candidateById[id])
    .filter((c): c is PilotCandidate => Boolean(c));
  const isCustomized = slots.some(
    (slot) =>
      overrides[slot.scenario] !== undefined &&
      overrides[slot.scenario] !== slot.pickedJobId,
  );

  async function handleExport(format: "csv" | "markdown") {
    if (chosenIds.length === 0) return;
    setExporting(format);
    try {
      const res = await apiRequest("POST", "/api/pilot-coverage/export", {
        jobIds: chosenIds,
        format,
      });
      const text = await res.text();
      downloadTextFile(
        text,
        format === "csv" ? "pilot-plan.csv" : "pilot-plan.md",
        format === "csv" ? "text/csv" : "text/markdown",
      );
    } catch (e) {
      toast({
        title: "Export failed",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setExporting(null);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4 p-6" data-testid="page-pilot-coverage-loading">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6" data-testid="page-pilot-coverage-error">
        <Card>
          <CardContent className="flex items-center gap-2 p-6 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {error instanceof Error ? error.message : "Failed to load pilot coverage"}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6" data-testid="page-pilot-coverage">
      <div>
        <h1 className="text-2xl font-semibold">Pilot Coverage</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Which conversion scenarios your completed apps can cover in a pilot, and a
          recommended set that exercises them.
        </p>
        {data?.disclaimer && (
          <p className="mt-2 text-xs text-muted-foreground" data-testid="text-disclaimer">
            {data.disclaimer}
          </p>
        )}
      </div>

      <Card data-testid="card-coverage-matrix">
        <CardHeader>
          <CardTitle className="text-base">Scenario coverage</CardTitle>
          <CardDescription>
            Apps per source scenario, by zero-touch triage state — from recorded
            conversion reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scenario</TableHead>
                <TableHead className="text-right">Zero-touch ready</TableHead>
                <TableHead className="text-right">Needs review</TableHead>
                <TableHead className="text-right">Not ready</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(matrix?.rows ?? []).map((row) => (
                <TableRow key={row.scenario} data-testid={`row-scenario-${row.scenario}`}>
                  <TableCell className="font-medium">{row.scenarioLabel}</TableCell>
                  <TableCell className="text-right">{row.autoReady}</TableCell>
                  <TableCell className="text-right">{row.needsReview}</TableCell>
                  <TableCell className="text-right">{row.notReady}</TableCell>
                  <TableCell className="text-right">{row.total}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {matrix && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span data-testid="text-total-jobs">Apps: {matrix.totalJobs}</span>
              <span>Classifiable: {matrix.classifiable}</span>
              <span>Not classifiable yet: {matrix.unclassifiable}</span>
              <span>Internal-only sources: {matrix.internalOnly}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {gaps.length > 0 && (
        <div className="space-y-2">
          {gaps.map((gap) => (
            <div
              key={gap.scenario}
              className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
              data-testid={`gap-${gap.scenario}`}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
              <div>
                <span className="font-medium">{gap.scenarioLabel}: </span>
                {gap.message}
              </div>
            </div>
          ))}
        </div>
      )}

      <Card data-testid="card-pilot-set">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle className="text-base" data-testid="text-set-title">
              {isCustomized ? PILOT_SET_CARD_COPY.customized.title : PILOT_SET_CARD_COPY.recommended.title}
              {isCustomized && (
                <Badge variant="secondary" className="ml-2 align-middle" data-testid="badge-customized">
                  Customized
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              {isCustomized
                ? PILOT_SET_CARD_COPY.customized.description
                : PILOT_SET_CARD_COPY.recommended.description}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {isCustomized && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setOverrides({})}
                data-testid="button-reset-recommended"
              >
                <RotateCcw className="mr-2 h-4 w-4" />
                Reset to recommended
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={chosenIds.length === 0 || exporting !== null}
              onClick={() => handleExport("csv")}
              data-testid="button-export-csv"
            >
              {exporting === "csv" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              Export CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={chosenIds.length === 0 || exporting !== null}
              onClick={() => handleExport("markdown")}
              data-testid="button-export-md"
            >
              {exporting === "markdown" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileText className="mr-2 h-4 w-4" />
              )}
              Export Markdown
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {chosenSet.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-empty-set">
              {PILOT_EMPTY_SET_MESSAGE}
            </p>
          ) : (
            <ul className="space-y-3">
              {chosenSet.map((c) => (
                <li
                  key={c.jobId}
                  className="rounded-lg border p-3"
                  data-testid={`pilot-candidate-${c.jobId}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{c.jobName}</span>
                    <Badge
                      variant={c.verdict === "auto_ready" ? "default" : "secondary"}
                      data-testid={`badge-verdict-${c.jobId}`}
                    >
                      {c.verdictLabel}
                    </Badge>
                    {c.scenarioLabels.map((label) => (
                      <Badge key={label} variant="outline">
                        {label}
                      </Badge>
                    ))}
                  </div>
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
                    {c.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}

          {slots.filter((s) => (s.candidates ?? []).length > 1).length > 0 && (
            <div className="border-t pt-4">
              <p className="mb-2 text-sm font-medium">Swap a scenario's app</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {slots
                  .filter((s) => (s.candidates ?? []).length > 1)
                  .map((slot) => (
                    <div key={slot.scenario} className="space-y-1">
                      <p className="text-xs text-muted-foreground">{slot.scenarioLabel}</p>
                      <Select
                        value={overrides[slot.scenario] ?? slot.pickedJobId ?? undefined}
                        onValueChange={(v) =>
                          setOverrides((prev) => ({ ...prev, [slot.scenario]: v }))
                        }
                      >
                        <SelectTrigger data-testid={`select-slot-${slot.scenario}`}>
                          <SelectValue placeholder="Choose an app" />
                        </SelectTrigger>
                        <SelectContent>
                          {(slot.candidates ?? []).map((c) => (
                            <SelectItem key={c.jobId} value={c.jobId}>
                              {c.jobName} — {c.verdictLabel}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
