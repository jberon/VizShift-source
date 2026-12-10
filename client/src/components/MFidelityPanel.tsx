import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { CheckCircle2, AlertTriangle, Database, Wrench } from "lucide-react";
import { Link } from "wouter";
import type { ConversionReport } from "@shared/schema";
import { humanizeReason } from "@shared/reasonLabels";

type MFidelity = NonNullable<ConversionReport["mFidelity"]>;

interface MFidelityPanelProps {
  fidelity: MFidelity | undefined;
}

// Covers both the parser's `SourceKind` (sql_server, postgres, qvd, …) and the
// schema's `DataSourceType` (sql_server, postgresql, qvd_file, …) so the
// fidelity table renders friendly labels regardless of which value the
// backend hands us per row.
const SOURCE_KIND_LABEL: Record<string, string> = {
  sql_server: "SQL Server",
  oracle: "Oracle",
  postgres: "PostgreSQL",
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  odbc: "ODBC",
  excel: "Excel",
  csv: "CSV",
  xml: "XML",
  qvd: "QVD",
  qvd_file: "QVD",
  sharepoint: "SharePoint",
  rest: "REST API",
  rest_api: "REST API",
  resident: "Resident (in-memory)",
  inline: "Inline literal",
  mapping: "Mapping table",
  other: "Other",
  unknown: "Unknown",
};

function kindLabel(kind: string): string {
  return SOURCE_KIND_LABEL[kind] ?? kind;
}

type FidelityTable = MFidelity["tables"][number];

const PROVENANCE_LABEL: Record<string, string> = {
  standalone_upload: "Standalone upload",
  in_app_load: "Loaded in app",
};

/**
 * Task #388 — producer-aware guidance. The server stamps structured facts
 * (pending suggestion / producing job / creator app); the copy lives HERE so
 * standalone and in-app rows speak one vocabulary. Returns null when the row
 * carries no guidance — callers fall back to the generic reason label.
 */
function guidanceLabel(t: FidelityTable): string | null {
  const g = t.guidance;
  if (!g) return null;
  const qvd = t.qvdBasename ?? "this QVD";
  switch (g.kind) {
    case "suggestion_pending": {
      const conf = g.suggestionConfidence ? ` (${g.suggestionConfidence} confidence)` : "";
      const from = g.producerJobName ? `, mined from "${g.producerJobName}"` : "";
      return `A registry suggestion for ${qvd} is waiting${conf}${from} — an admin can accept it under QVD Registry → Suggestions, then re-run this conversion to bind the real upstream.`;
    }
    case "produced_by_job":
      return `${qvd} is written by the converted app "${g.producerJobName ?? "(unknown)"}" (STORE statement) — register the upstream that app loads from in the QVD Source Registry to bind this table to a real source.`;
    case "produced_by_app":
      // Factual only: the file's header names its producing app. We do NOT
      // know that app's conversion status here — never claim it.
      return `${qvd} was written by the Qlik app "${g.producerApp ?? "(unknown)"}" (per the file's header) — convert that app here to auto-discover its upstream, or register ${qvd} in the QVD Source Registry.`;
    case "registry_ambiguous": {
      // Task #417 — two or more mappings tie for this file and the estate's
      // evidence can't separate them. Honest placeholder, not a guess.
      const contenders =
        g.ambiguousPatterns && g.ambiguousPatterns.length > 0
          ? ` Contenders: ${g.ambiguousPatterns.join("; ")}.`
          : "";
      return `${qvd} matches more than one registry mapping and the evidence can't tell them apart, so this table stayed a placeholder instead of binding to the wrong source.${contenders} Pin one mapping to a directory or file fingerprint under QVD Registry, then re-run this conversion.`;
    }
    default:
      return null;
  }
}

function reasonLabel(reason: string | undefined): string {
  if (!reason) return "Manual rebind required in Power BI Desktop";
  if (reason.startsWith("emitter_threw:")) return "Emitter could not generate M — please rebind manually";
  const map: Record<string, string> = {
    qvd_requires_upstream_conversion:
      "QVD data rows are NOT migrated — re-point this table at its upstream source in Power BI Desktop, or map the QVD in the QVD Source Registry and re-download",
    qvd_registry_ambiguous:
      "Multiple registry mappings tie for this QVD — pin one to a directory or file fingerprint in the QVD Source Registry, then re-run",
    no_load_script_supplied: "No Qlik load script available — placeholder M",
    no_matching_load_in_script: "No matching LOAD in script — placeholder M",
    resident: "RESIDENT load — derived from another in-memory table",
    inline: "INLINE literal data — no external source",
    mapping: "MAPPING load — translate to a join in Power BI",
    unknown: "Unrecognized source kind",
  };
  // Codes not in the local M-fidelity map (where_untranslated,
  // resident_where_unsupported, …) come from the shared reason-label source
  // of truth; humanizeReason also title-cases unregistered keys.
  return map[reason] ?? humanizeReason(reason);
}

export function MFidelityPanel({ fidelity }: MFidelityPanelProps) {
  if (!fidelity) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground" data-testid="text-fidelity-unavailable">
          No Qlik load script was extracted from this artifact, so data-source
          fidelity could not be analyzed. The PBIX uses a placeholder data
          shell — analysts will need to bind it to the real source manually
          in Power BI Desktop.
        </CardContent>
      </Card>
    );
  }

  const { tables, dataSources, counts } = fidelity;
  // Reports stamped before the WHERE-translation work carry no manualReview
  // count — derive it from the per-table rows so older reports stay honest.
  const manualReview =
    counts.manualReview ?? tables.filter((t) => t.fidelity === "manual_review").length;
  const total = counts.real + counts.placeholder + manualReview;
  const realPct = total > 0 ? Math.round((counts.real / total) * 100) : 0;

  return (
    <div className="space-y-4">
      {(fidelity.requiresManualReview ||
        fidelity.truncated ||
        (fidelity.parserDiagnostics?.length ?? 0) > 0) && (
        <Alert variant="destructive" data-testid="m-fidelity-parser-review">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Load script needs manual review</AlertTitle>
          <AlertDescription>
            {fidelity.truncated
              ? "Parser safety limits or malformed lexical input prevented complete analysis. "
              : ""}
            {fidelity.parserDiagnostics?.length
              ? fidelity.parserDiagnostics.map((item) => item.message).join(" ")
              : "The fidelity analysis contains explicit manual-review evidence."}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Tables analyzed</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold" data-testid="text-fidelity-total">{total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Bound to real source</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold text-accent" data-testid="text-fidelity-real">{counts.real}</p>
              <span className="text-sm text-muted-foreground">({realPct}%)</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Needs manual rebind</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-chart-4" data-testid="text-fidelity-placeholder">{counts.placeholder}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Needs analyst review</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-chart-4" data-testid="text-fidelity-manual-review">{manualReview}</p>
          </CardContent>
        </Card>
      </div>

      {(counts.placeholder > 0 || manualReview > 0) && (
        <Alert>
          <Wrench className="h-4 w-4" />
          <AlertTitle>Manual follow-up required</AlertTitle>
          <AlertDescription>
            {counts.placeholder > 0 && (
              <>
                {counts.placeholder} of {total} table{total === 1 ? "" : "s"} could not be bound to a
                connector automatically. Open the PBIX in Power BI Desktop and rebind these
                tables to their real sources before publishing. Placeholder tables open with
                their full column structure but contain <strong>no data rows</strong> until rebound.
              </>
            )}
            {counts.placeholder > 0 && manualReview > 0 && " "}
            {manualReview > 0 && (
              <>
                {manualReview} table{manualReview === 1 ? "" : "s"} bound to a real connector but
                carr{manualReview === 1 ? "ies" : "y"} a flagged step the converter could not
                translate (see the Reason column) — until an analyst completes it, the query
                returns <strong>more rows than the Qlik original</strong> (e.g. an untranslated
                WHERE filter).
              </>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Database className="h-4 w-4" />
            Per-table fidelity
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Table</TableHead>
                <TableHead>Source kind</TableHead>
                <TableHead>Origin</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tables.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    No tables analyzed
                  </TableCell>
                </TableRow>
              ) : (
                tables.map((t) => (
                  <TableRow key={t.tableName} data-testid={`row-fidelity-${t.tableName}`}>
                    <TableCell className="font-mono text-sm">{t.tableName}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{kindLabel(t.sourceKind)}</Badge>
                    </TableCell>
                    <TableCell>
                      {t.provenance && PROVENANCE_LABEL[t.provenance] ? (
                        <Badge
                          variant="outline"
                          className="text-xs"
                          data-testid={`badge-provenance-${t.tableName}`}
                        >
                          {PROVENANCE_LABEL[t.provenance]}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {t.fidelity === "real" ? (
                        <Badge className="bg-accent/10 text-accent border-accent/20" data-testid={`badge-fidelity-${t.tableName}`}>
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Real source
                        </Badge>
                      ) : t.fidelity === "manual_review" ? (
                        <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20" data-testid={`badge-fidelity-${t.tableName}`}>
                          <Wrench className="mr-1 h-3 w-3" />
                          Manual review
                        </Badge>
                      ) : (
                        <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20" data-testid={`badge-fidelity-${t.tableName}`}>
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          Placeholder
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell
                      className="text-xs text-muted-foreground"
                      data-testid={`text-fidelity-reason-${t.tableName}`}
                    >
                      {t.fidelity !== "real"
                        ? (guidanceLabel(t) ?? reasonLabel(t.reason))
                        : "—"}
                      {/* Task #400 — placeholder QVD rows link into the estate-wide
                          supply-chain entry for that file (producers, consumers,
                          unlock impact). */}
                      {t.fidelity === "placeholder" && t.qvdBasename && (
                        <>
                          {" "}
                          <Link
                            href={`/qvd-supply-chain?file=${encodeURIComponent(t.qvdBasename)}`}
                            className="whitespace-nowrap text-primary hover:underline"
                            data-testid={`link-supply-chain-${t.tableName}`}
                          >
                            View supply chain
                          </Link>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Database className="h-4 w-4" />
            Discovered data sources
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Connection / path</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dataSources.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                    No data sources discovered
                  </TableCell>
                </TableRow>
              ) : (
                dataSources.map((ds, i) => (
                  <TableRow key={`${ds.name}-${i}`} data-testid={`row-datasource-${i}`}>
                    <TableCell className="font-medium text-sm">{ds.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{kindLabel(ds.kind)}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {ds.connectionName || ds.filePath || ds.sourceTable || "—"}
                    </TableCell>
                    <TableCell>
                      {ds.requiresManualCompletion ? (
                        <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20">
                          <Wrench className="mr-1 h-3 w-3" />
                          Manual review
                        </Badge>
                      ) : (
                        <Badge className="bg-accent/10 text-accent border-accent/20">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Auto-bound
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
