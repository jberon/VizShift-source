/**
 * Task #62 — Visual fidelity smoke test panel.
 *
 * Lazy-loads the per-conversion fidelity payload from
 * `/api/visual-fidelity/jobs/by-conversion/:id`, renders KPI tiles +
 * a per-page table (baseline thumb / rendered thumb / heatmap thumb /
 * combined %, SSIM, pixel-diff / status badge), and exposes a manual
 * baseline upload widget.
 */
import { useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useSessionCapabilities } from "@/hooks/use-session-capabilities";
import { queryClient } from "@/lib/queryClient";
import { CheckCircle2, AlertTriangle, ImageOff, Upload, Settings2 } from "lucide-react";

interface VisualDiffPanelProps {
  conversionJobId: string;
}

interface VfPage {
  id: string;
  pageName: string;
  matchedSheetId: string | null;
  diffStatus: "pending" | "passed" | "review" | "no_baseline" | "render_failed" | "diff_failed";
  combinedScore: number | null;
  ssimScore: number | null;
  pixelDiffScore: number | null;
  requiresReview: boolean;
  renderObjectKey: string | null;
  baselineObjectKey: string | null;
  heatmapObjectKey: string | null;
  errorMessage: string | null;
}
interface VfBaseline {
  sheetId: string;
  sheetName: string;
  source: "qlik_rest" | "manual" | "unavailable";
  imageObjectKey: string;
  capturedAt: string;
}
interface VfMeasureAggregate {
  total: number;
  matched: number;
  mismatched: number;
  qlikErrors: number;
  pbixErrors: number;
  manual: number;
  dataMatchPct: number | null;
}
type VfMeasureSampleStatus =
  | "matched"
  | "mismatched"
  | "qlik_error"
  | "pbix_error"
  | "manual"
  | "pending";
interface VfMeasureSample {
  measureName: string;
  dimensionSignature: string;
  qlikValue: number | null;
  pbixValue: number | null;
  matchPct: number | null;
  status: VfMeasureSampleStatus;
  errorMessage: string | null;
}
interface VfPayload {
  fidelity: {
    id: string;
    status: string;
    completedAt: string | null;
    errorMessage: string | null;
    total: number;
    passed: number;
    review: number;
  } | null;
  measureFidelity: VfMeasureAggregate | null;
  measureFidelitySamples?: VfMeasureSample[];
  threshold: number;
  baselines: VfBaseline[];
  pages: VfPage[];
}

/**
 * Task #86 — UI honesty pass. Status-driven badge derivation
 * (exported for unit tests). The `f.status` enum from
 * `visual_fidelity_jobs` is the source of truth — totals are only
 * a tiebreaker for the measured states. `no_baseline` and any
 * non-terminal/error state explicitly degrade to the heuristic
 * label so the analyst is never told a number is "Measured" when
 * no real Qlik vs Power BI comparison ran.
 */
export type FidelityBadgeKind =
  | "heuristic"
  | "pending"
  | "measured_pass"
  | "measured_partial"
  | "measured_pass_data"
  | "measured_partial_data"
  | "measurement_failed";

export interface FidelityBadgeState {
  kind: FidelityBadgeKind;
  label: string;
  pct: number | null;
  dataPct: number | null;
}

/**
 * Task #106 — extends the Task #86 honesty badge with the data-side
 * half. When `measureFidelity` is non-null and has a `dataMatchPct`,
 * the label carries both: `"Measured: 92% visual / 88% data"`. The
 * kind upgrades to `measured_pass_data` (both ≥ threshold) or
 * `measured_partial_data` (either side flagged) so the chip color
 * reflects the worse of the two halves.
 */
export function deriveFidelityBadge(
  f: VfPayload["fidelity"] | undefined,
  measureFidelity?: VfMeasureAggregate | null,
): FidelityBadgeState {
  const dataPct =
    measureFidelity && measureFidelity.dataMatchPct != null
      ? Math.round(measureFidelity.dataMatchPct * 100)
      : null;
  if (!f) {
    if (dataPct != null) {
      const passData = dataPct >= 100;
      return {
        kind: passData ? "measured_pass_data" : "measured_partial_data",
        label: passData
          ? `Measured: ${dataPct}% data`
          : `Measured: ${dataPct}% data (${measureFidelity!.mismatched} mismatched)`,
        pct: null,
        dataPct,
      };
    }
    return { kind: "heuristic", label: "Heuristic estimate", pct: null, dataPct: null };
  }
  switch (f.status) {
    case "no_baseline":
      if (dataPct != null) {
        return {
          kind: dataPct >= 100 ? "measured_pass_data" : "measured_partial_data",
          label: `Measured: ${dataPct}% data (no visual baseline)`,
          pct: null,
          dataPct,
        };
      }
      return { kind: "heuristic", label: "Heuristic estimate (no baseline)", pct: null, dataPct: null };
    case "pending":
    case "running":
      return { kind: "pending", label: "Measurement pending", pct: null, dataPct };
    case "render_failed":
    case "sidecar_error":
      return { kind: "measurement_failed", label: "Measurement failed", pct: null, dataPct };
    case "passed":
    case "partial": {
      if (!f.total || f.total <= 0) {
        return { kind: "heuristic", label: "Heuristic estimate (no pages diffed)", pct: null, dataPct };
      }
      const pct = Math.round((f.passed / f.total) * 100);
      const visualPass = f.status === "passed" && f.passed === f.total;
      const dataPass = dataPct == null ? true : dataPct >= 100;
      if (dataPct == null) {
        if (visualPass) {
          return { kind: "measured_pass", label: `Measured: ${pct}% visual`, pct, dataPct: null };
        }
        return {
          kind: "measured_partial",
          label: `Measured: ${pct}% visual (${f.review} need review)`,
          pct,
          dataPct: null,
        };
      }
      if (visualPass && dataPass) {
        return {
          kind: "measured_pass_data",
          label: `Measured: ${pct}% visual / ${dataPct}% data`,
          pct,
          dataPct,
        };
      }
      return {
        kind: "measured_partial_data",
        label: `Measured: ${pct}% visual / ${dataPct}% data`,
        pct,
        dataPct,
      };
    }
    default:
      return { kind: "heuristic", label: "Heuristic estimate", pct: null, dataPct };
  }
}

function statusBadge(s: VfPage["diffStatus"]) {
  switch (s) {
    case "passed":
      return <Badge className="bg-chart-2/10 text-chart-2" data-testid={`badge-page-status-${s}`}>Passed</Badge>;
    case "review":
      return (
        <Badge className="bg-yellow-500/10 text-yellow-700 dark:text-yellow-400" data-testid={`badge-page-status-${s}`}>
          Needs review
        </Badge>
      );
    case "no_baseline":
      return <Badge variant="outline" data-testid={`badge-page-status-${s}`}>No baseline</Badge>;
    case "render_failed":
    case "diff_failed":
      return <Badge variant="destructive" data-testid={`badge-page-status-${s}`}>{s.replace("_", " ")}</Badge>;
    default:
      return <Badge variant="outline" data-testid={`badge-page-status-${s}`}>{s}</Badge>;
  }
}

function objectThumb(objectKey: string | null, alt: string, testId: string) {
  if (!objectKey) {
    return (
      <div className="flex h-12 w-20 items-center justify-center rounded border bg-muted text-muted-foreground" data-testid={`${testId}-empty`}>
        <ImageOff className="h-4 w-4" />
      </div>
    );
  }
  return (
    <img
      src={`/api/visual-fidelity/objects/${encodeURI(objectKey)}`}
      alt={alt}
      className="h-12 w-20 rounded border object-cover"
      data-testid={testId}
    />
  );
}

export function VisualDiffPanel({ conversionJobId }: VisualDiffPanelProps) {
  const { toast } = useToast();
  const { isAdmin } = useSessionCapabilities();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sheetId, setSheetId] = useState("");
  const [sheetName, setSheetName] = useState("");
  const [thresholdPct, setThresholdPct] = useState<string>("");

  const { data, isLoading } = useQuery<VfPayload>({
    queryKey: ["/api/visual-fidelity/jobs/by-conversion", conversionJobId],
    enabled: !!conversionJobId,
  });
  const saveThreshold = useMutation({
    mutationFn: async (newThreshold: number) => {
      const res = await fetch("/api/visual-fidelity/threshold", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        credentials: "include",
        body: JSON.stringify({ threshold: newThreshold }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `save failed (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Threshold updated" });
      setThresholdPct("");
      queryClient.invalidateQueries({
        queryKey: ["/api/visual-fidelity/jobs/by-conversion", conversionJobId],
      });
    },
    onError: (e: Error) => {
      toast({ title: "Save failed", description: e.message, variant: "destructive" });
    },
  });

  const upload = useMutation({
    mutationFn: async (args: { sheetId: string; sheetName: string; file: File }) => {
      const url = `/api/visual-fidelity/baselines/${conversionJobId}?sheetId=${encodeURIComponent(
        args.sheetId,
      )}&sheetName=${encodeURIComponent(args.sheetName)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: args.file,
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `upload failed (${res.status})`);
      }
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Baseline uploaded" });
      setSheetId("");
      setSheetName("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      queryClient.invalidateQueries({
        queryKey: ["/api/visual-fidelity/jobs/by-conversion", conversionJobId],
      });
    },
    onError: (e: Error) => {
      toast({ title: "Upload failed", description: e.message, variant: "destructive" });
    },
  });

  if (isLoading) {
    return (
      <Card data-testid="card-visual-fidelity-loading">
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Loading visual fidelity report…
        </CardContent>
      </Card>
    );
  }

  const f = data?.fidelity;
  const threshold = data?.threshold ?? 0.85;
  const pages = data?.pages ?? [];

  return (
    <div className="space-y-4" data-testid="card-visual-fidelity">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            Visual fidelity smoke test
            {/* Task #86 — status-driven honesty badge (see
              * `deriveFidelityBadge`). `no_baseline` collapses to
              * heuristic so analysts are never told a number is
              * "Measured" when no real comparison ran. */}
            {(() => {
              const b = deriveFidelityBadge(f, data?.measureFidelity);
              const cls =
                b.kind === "measured_pass" || b.kind === "measured_pass_data"
                  ? "bg-chart-2/10 text-chart-2 text-xs"
                  : b.kind === "measured_partial" || b.kind === "measured_partial_data"
                  ? "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400 text-xs"
                  : b.kind === "measurement_failed"
                  ? "bg-destructive/10 text-destructive text-xs"
                  : "text-xs";
              const variant = b.kind.startsWith("measured") || b.kind === "measurement_failed" ? undefined : "outline";
              return (
                <Badge
                  variant={variant as "outline" | undefined}
                  className={cls}
                  data-testid={`badge-fidelity-${b.kind.replace(/_/g, "-")}`}
                >
                  {b.label}
                </Badge>
              );
            })()}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!f ? (
            <div className="text-sm text-muted-foreground" data-testid="text-no-fidelity">
              <p className="mb-2">
                No visual fidelity job has been recorded for this conversion. The
                Windows render sidecar may not be configured, or the conversion
                ran before this feature was enabled.
              </p>
              <p className="text-xs">
                Without a sidecar measurement, fidelity scores elsewhere in the
                UI are <strong>heuristic estimates</strong> (pattern coverage,
                not a real Qlik vs Power BI comparison). Configure the render
                sidecar — see <code>docs/measured-fidelity.md</code> — or upload
                Qlik baseline screenshots manually below to get measured scores.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
              <Tile label="Status" value={f.status} testId="text-vf-status" />
              <Tile label="Pages" value={String(f.total)} testId="text-vf-total" />
              <Tile label="Passed" value={String(f.passed)} testId="text-vf-passed" />
              <Tile label="Needs review" value={String(f.review)} testId="text-vf-review" />
              <Tile label="Threshold" value={`${Math.round(threshold * 100)}%`} testId="text-vf-threshold" />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Task #217 — per-dimension-tuple measure mismatches. Shows
        * analysts WHICH slice diverged, not just the dashboard total.
        * Only rendered when the comparator actually produced samples
        * (honesty: no fabricated rows). */}
      {(data?.measureFidelitySamples?.length ?? 0) > 0 && (
        <Card data-testid="card-measure-fidelity-samples">
          <CardHeader>
            <CardTitle className="text-base">
              Per-value measure fidelity
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {data!.measureFidelitySamples!.length} flagged
                {data!.measureFidelitySamples!.length >= 100 ? "+" : ""} cell
                {data!.measureFidelitySamples!.length === 1 ? "" : "s"}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">
              Each row is a real measure × dimension-value cell where the live
              Qlik and Power BI values diverged (or one side failed to
              evaluate). <code>{"__total__"}</code> is the dashboard grand
              total; other rows are single-field slices.
            </p>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Measure</TableHead>
                    <TableHead>Slice</TableHead>
                    <TableHead className="text-right">Qlik</TableHead>
                    <TableHead className="text-right">Power BI</TableHead>
                    <TableHead className="text-right">Match</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data!.measureFidelitySamples!.map((s, i) => (
                    <TableRow
                      key={`${s.measureName}::${s.dimensionSignature}::${i}`}
                      data-testid={`row-measure-sample-${i}`}
                    >
                      <TableCell
                        className="font-medium"
                        data-testid={`text-measure-name-${i}`}
                      >
                        {s.measureName}
                      </TableCell>
                      <TableCell data-testid={`text-measure-slice-${i}`}>
                        <code className="text-xs">{s.dimensionSignature}</code>
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums"
                        data-testid={`text-measure-qlik-${i}`}
                      >
                        {s.qlikValue == null ? "—" : s.qlikValue.toLocaleString()}
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums"
                        data-testid={`text-measure-pbix-${i}`}
                      >
                        {s.pbixValue == null ? "—" : s.pbixValue.toLocaleString()}
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums"
                        data-testid={`text-measure-match-${i}`}
                      >
                        {s.matchPct == null
                          ? "—"
                          : `${Math.round(s.matchPct * 100)}%`}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            s.status === "mismatched" ? "destructive" : "outline"
                          }
                          className="text-xs"
                          data-testid={`badge-measure-status-${i}`}
                        >
                          {s.status.replace("_", " ")}
                        </Badge>
                        {s.errorMessage ? (
                          <div
                            className="mt-1 max-w-xs truncate text-xs text-muted-foreground"
                            title={s.errorMessage}
                            data-testid={`text-measure-error-${i}`}
                          >
                            {s.errorMessage}
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Settings2 className="h-4 w-4" />
              Threshold configuration
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Pages whose combined visual fidelity score falls below this
              threshold are flagged <code>requires_visual_review</code>.
              Applies organization-wide. Default 85%.
            </p>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={0}
                max={100}
                step={1}
                placeholder={`${Math.round(threshold * 100)}`}
                value={thresholdPct}
                onChange={(e) => setThresholdPct(e.target.value)}
                className="w-32"
                data-testid="input-vf-threshold"
              />
              <span className="text-sm text-muted-foreground">%</span>
              <Button
                onClick={() => {
                  const n = Number(thresholdPct);
                  if (!Number.isFinite(n) || n < 0 || n > 100) {
                    toast({
                      title: "Invalid threshold",
                      description: "Enter a number between 0 and 100.",
                      variant: "destructive",
                    });
                    return;
                  }
                  saveThreshold.mutate(n / 100);
                }}
                disabled={saveThreshold.isPending || !thresholdPct}
                data-testid="button-save-vf-threshold"
              >
                {saveThreshold.isPending ? "Saving…" : "Save threshold"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Manual baseline upload</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Upload a Qlik sheet screenshot (PNG) so it can be compared against
            the rendered Power BI page. The sheet name should match the Power BI
            page name (or set <code>sheetId</code> to the Qlik sheet identifier).
          </p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            <Input
              placeholder="Sheet ID (e.g. abc123)"
              value={sheetId}
              onChange={(e) => setSheetId(e.target.value)}
              data-testid="input-baseline-sheet-id"
            />
            <Input
              placeholder="Sheet name"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              data-testid="input-baseline-sheet-name"
            />
            <Input
              ref={fileInputRef}
              type="file"
              accept="image/png"
              data-testid="input-baseline-file"
            />
          </div>
          <Button
            onClick={() => {
              const file = fileInputRef.current?.files?.[0];
              if (!file || !sheetId.trim() || !sheetName.trim()) {
                toast({
                  title: "Missing fields",
                  description: "Sheet ID, name, and a PNG file are required.",
                  variant: "destructive",
                });
                return;
              }
              upload.mutate({ sheetId: sheetId.trim(), sheetName: sheetName.trim(), file });
            }}
            disabled={upload.isPending}
            data-testid="button-upload-baseline"
          >
            <Upload className="mr-2 h-4 w-4" />
            {upload.isPending ? "Uploading…" : "Upload baseline"}
          </Button>
          {data && data.baselines.length > 0 && (
            <div className="text-xs text-muted-foreground" data-testid="text-baseline-count">
              {data.baselines.length} baseline{data.baselines.length === 1 ? "" : "s"} on file.
            </div>
          )}
        </CardContent>
      </Card>

      {pages.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Per-page diff results</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead>
                  <TableHead>Baseline</TableHead>
                  <TableHead>Rendered</TableHead>
                  <TableHead>Heatmap</TableHead>
                  <TableHead>Combined</TableHead>
                  <TableHead>SSIM / Pixel</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pages.map((p) => {
                  const pct = (n: number | null) =>
                    n == null ? "—" : `${Math.round(n * 100)}%`;
                  return (
                    <TableRow key={p.id} data-testid={`row-vf-page-${p.pageName}`}>
                      <TableCell className="font-medium">
                        <div data-testid={`text-vf-page-name-${p.pageName}`}>{p.pageName}</div>
                        {p.errorMessage && (
                          <div className="text-xs text-destructive flex items-center gap-1 mt-1">
                            <AlertTriangle className="h-3 w-3" />
                            {p.errorMessage}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {objectThumb(p.baselineObjectKey, "baseline", `img-vf-baseline-${p.pageName}`)}
                      </TableCell>
                      <TableCell>
                        {objectThumb(p.renderObjectKey, "rendered", `img-vf-render-${p.pageName}`)}
                      </TableCell>
                      <TableCell>
                        {objectThumb(p.heatmapObjectKey, "heatmap", `img-vf-heatmap-${p.pageName}`)}
                      </TableCell>
                      <TableCell>
                        <div className="font-medium" data-testid={`text-vf-combined-${p.pageName}`}>
                          {pct(p.combinedScore)}
                        </div>
                        {p.combinedScore != null && p.combinedScore >= threshold ? (
                          <CheckCircle2 className="h-3 w-3 text-chart-2 inline" />
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <div data-testid={`text-vf-ssim-${p.pageName}`}>SSIM {pct(p.ssimScore)}</div>
                        <div data-testid={`text-vf-pixel-${p.pageName}`}>Pixel {pct(p.pixelDiffScore)}</div>
                      </TableCell>
                      <TableCell>{statusBadge(p.diffStatus)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Tile({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold" data-testid={testId}>
        {value}
      </div>
    </div>
  );
}
