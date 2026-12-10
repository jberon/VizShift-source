/**
 * Task #414 — one-click connection preflight for a registry entry.
 *
 * Renders the server's staged ladder (DNS → TCP → TLS → sign-in →
 * zero-row query) VERBATIM: stage text and fixes are composed by the
 * server-side classifier, the overall word comes from the shared
 * five-word vocabulary, and the PDF export is generated from the SAME
 * report payload the dialog displays — nothing is re-derived here.
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  CheckCircle2,
  CircleSlash,
  FileDown,
  Loader2,
  MinusCircle,
  RotateCw,
  XCircle,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ConnectionStatusBadge } from "@/components/ConnectionStatusBadge";
import type {
  PreflightReport,
  PreflightStageStatus,
} from "@shared/preflight";
import type { QvdRegistryEntry } from "@shared/schema";

const STATUS_WORDS: Record<PreflightStageStatus, string> = {
  pass: "Pass",
  fail: "FAIL",
  skipped: "Skipped",
  not_supported: "Not supported",
};

function StageIcon({ status }: { status: PreflightStageStatus }) {
  switch (status) {
    case "pass":
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />;
    case "fail":
      return <XCircle className="h-4 w-4 shrink-0 text-destructive" />;
    case "not_supported":
      return <CircleSlash className="h-4 w-4 shrink-0 text-muted-foreground" />;
    default:
      return <MinusCircle className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }
}

/** Timestamped, printable PDF built from the SAME report the dialog shows. */
async function exportPreflightPdf(report: PreflightReport, pattern: string) {
  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageWidth = 612;
  const margin = 48;
  let y = margin;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("VizShift — Connection Preflight Report", margin, y);
  y += 24;

  doc.setFontSize(10);
  const meta: Array<[string, string]> = [
    [
      "Generated",
      `${new Date(report.startedAt).toLocaleString()} (${report.durationMs} ms total)`,
    ],
    ["Run by", report.environment.runBy ?? "—"],
    ["App server", report.environment.appHost],
    ["Registry entry", pattern],
    ["Kind", report.kindLabel],
    [
      "Endpoint",
      report.target.host
        ? `${report.target.host}${report.target.port ? `:${report.target.port}` : ""}`
        : "—",
    ],
    ["Probe target", report.target.description],
    ["Stored credential", report.credential.stored ? "yes" : "no"],
    ["Overall", `${report.overall.label} — ${report.overall.detail}`],
  ];
  meta.forEach(([k, v]) => {
    doc.setFont("helvetica", "bold");
    doc.text(`${k}:`, margin, y);
    doc.setFont("helvetica", "normal");
    const wrapped = doc.splitTextToSize(v, pageWidth - margin * 2 - 120);
    doc.text(wrapped, margin + 120, y);
    y += 14 * wrapped.length;
  });
  y += 10;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [["Stage", "Result", "What we saw", "How to fix"]],
    body: report.stages.map((s) => [
      s.title,
      STATUS_WORDS[s.status],
      s.detail + (s.code ? `\nCode: ${s.code}` : ""),
      s.fix
        ? [
            s.fix.summary,
            s.fix.setting ? `Fix: ${s.fix.setting}` : null,
            s.fix.owner ? `Who: ${s.fix.owner}` : null,
          ]
            .filter(Boolean)
            .join("\n")
        : "—",
    ]),
    styles: { fontSize: 8.5, cellPadding: 5, valign: "top" },
    headStyles: { fillColor: [30, 41, 59] },
    columnStyles: {
      0: { cellWidth: 108 },
      1: { cellWidth: 62 },
      2: { cellWidth: 170 },
      3: { cellWidth: 176 },
    },
  });

  const endY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? y;
  doc.setFontSize(8);
  doc.setTextColor(100);
  const note =
    "Statuses use VizShift's five-word connection vocabulary (Not tested / Reachable only / Signed in / Failed / Not supported). " +
    "Failure guidance is classified from structured error codes — raw driver output is never included in this report.";
  doc.text(
    doc.splitTextToSize(note, pageWidth - margin * 2),
    margin,
    Math.min(endY + 24, 760),
  );

  const stamp = report.startedAt.replace(/[:T]/g, "-").slice(0, 19);
  const safePattern = pattern.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60);
  doc.save(`preflight-${safePattern}-${stamp}.pdf`);
}

export function PreflightDialog({
  entry,
  onClose,
}: {
  entry: QvdRegistryEntry | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [exporting, setExporting] = useState(false);

  const runMut = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest(
        "POST",
        `/api/admin/qvd-registry/${id}/preflight`,
      );
      return (await res.json()) as {
        entry: { id: string; filenamePattern: string };
        report: PreflightReport;
      };
    },
  });

  // Auto-run when the dialog opens for an entry; clear stale results on close.
  const entryId = entry?.id ?? null;
  useEffect(() => {
    if (entryId) {
      runMut.mutate(entryId);
    } else {
      runMut.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId]);

  const report = runMut.data?.report;

  const handleExport = async () => {
    if (!report || !entry) return;
    setExporting(true);
    try {
      await exportPreflightPdf(report, entry.filenamePattern);
    } catch (err) {
      toast({
        title: "PDF export failed",
        description: (err as Error).message,
        variant: "destructive",
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog
      open={!!entry}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="max-w-2xl" data-testid="dialog-preflight">
        <DialogHeader>
          <DialogTitle>Connection preflight</DialogTitle>
          <DialogDescription>
            {entry ? (
              <>
                Ordered ladder for{" "}
                <span className="font-mono">{entry.filenamePattern}</span> —
                DNS → TCP → TLS → sign-in → zero-row query. Stops at the first
                failure and names the fix. Read-only: it never changes the
                entry's recorded status.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {runMut.isPending && (
          <div
            className="flex items-center gap-2 py-6 text-sm text-muted-foreground"
            data-testid="text-preflight-running"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            Running DNS → TCP → TLS → sign-in → query…
          </div>
        )}

        {runMut.isError && !runMut.isPending && (
          <div
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            data-testid="text-preflight-error"
          >
            Preflight could not run: {(runMut.error as Error).message}
          </div>
        )}

        {report && !runMut.isPending && (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <ConnectionStatusBadge
                display={report.overall}
                testId="badge-preflight-overall"
              />
              <span>{report.kindLabel}</span>
              {report.target.host && (
                <span className="font-mono">
                  {report.target.host}
                  {report.target.port ? `:${report.target.port}` : ""}
                </span>
              )}
              <span className="font-mono">{report.target.description}</span>
              <span>· {new Date(report.startedAt).toLocaleString()}</span>
              <span>· {report.durationMs} ms</span>
            </div>

            <ol className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
              {report.stages.map((s) => (
                <li
                  key={s.stage}
                  className="rounded-md border p-2.5"
                  data-testid={`preflight-stage-${s.stage}`}
                >
                  <div className="flex items-center gap-2">
                    <StageIcon status={s.status} />
                    <span className="text-sm font-medium">{s.title}</span>
                    <span className="ml-auto flex items-center gap-1.5">
                      {s.code && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                          {s.code}
                        </span>
                      )}
                      {s.durationMs > 0 && (
                        <span className="text-[10px] text-muted-foreground">
                          {s.durationMs} ms
                        </span>
                      )}
                    </span>
                  </div>
                  <p className="mt-1 pl-6 text-xs text-muted-foreground">
                    {s.detail}
                  </p>
                  {s.fix && (
                    <div className="ml-6 mt-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                      <p className="font-medium text-amber-700 dark:text-amber-400">
                        {s.fix.summary}
                      </p>
                      {s.fix.setting && <p className="mt-0.5">{s.fix.setting}</p>}
                      {s.fix.owner && (
                        <p className="mt-0.5 text-muted-foreground">
                          Who: {s.fix.owner}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}

        <DialogFooter className="gap-2 sm:gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => entryId && runMut.mutate(entryId)}
            disabled={!entryId || runMut.isPending}
            data-testid="button-preflight-rerun"
          >
            <RotateCw className="mr-1.5 h-3.5 w-3.5" />
            Re-run
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={!report || runMut.isPending || exporting}
            data-testid="button-preflight-export"
          >
            {exporting ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileDown className="mr-1.5 h-3.5 w-3.5" />
            )}
            Export PDF
          </Button>
          <Button size="sm" onClick={onClose} data-testid="button-preflight-close">
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
