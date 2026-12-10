/**
 * Task #388 — "How QVDs Convert" reference guide.
 *
 * The single in-product statement of QVD conversion policy: the two arrival
 * paths (standalone upload vs referenced inside an app), the three honest
 * outcomes (registry-bound real source / materialized Parquet snapshot /
 * disclosed placeholder), where producer knowledge comes from, and how to
 * fix a placeholder. Reachable from Documentation → Guides and the command
 * palette (never the sidebar), per the reference-guide convention.
 */
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Database,
  FileUp,
  FileCode2,
  CheckCircle2,
  AlertTriangle,
  Archive,
  GitBranch,
  Wrench,
  ShieldCheck,
} from "lucide-react";

const OUTCOMES = [
  {
    icon: CheckCircle2,
    title: "Registry-bound real source",
    tone: "Best outcome",
    body:
      "An admin has mapped the QVD's filename to its true upstream (SQL Server, Fabric Warehouse, PostgreSQL, MySQL, Oracle, ODBC, or a Parquet/CSV file) in the QVD Source Registry. The table gets real connector-bound Power Query M with shared parameters, and the deployment manifest identifies the upstream — not the QVD — as the data source. Refreshes pull live data.",
  },
  {
    icon: Archive,
    title: "Materialized Parquet snapshot",
    tone: "Good interim",
    body:
      "No registry mapping exists, but the QVD-to-Parquet tool has materialized a snapshot of the file (admin opt-in). The table gets real M reading that Parquet snapshot — actual data rows, frozen at materialization time. A later registry mapping takes priority automatically.",
  },
  {
    icon: AlertTriangle,
    title: "Disclosed placeholder",
    tone: "Needs action",
    body:
      "Neither a mapping nor a snapshot exists. Power Query has no native QVD reader, so the table ships with its full column structure but no data rows, clearly flagged in the conversion report and in the PBIX itself. It is never silent — and the report tells you the most specific next step the estate knows (see below).",
  },
];

export default function QvdConversionGuide() {
  return (
    <div className="max-w-4xl mx-auto space-y-6 p-6" data-testid="page-qvd-conversion-guide">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-guide-title">
          <Database className="h-6 w-6" />
          How QVDs Convert
        </h1>
        <p className="text-muted-foreground mt-1">
          One engine, two arrival paths, three honest outcomes — and where to fix a
          placeholder when you hit one.
        </p>
      </div>

      <Alert data-testid="alert-qvd-policy">
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>The policy in one sentence</AlertTitle>
        <AlertDescription>
          Every QVD reference — whether you upload the file by itself or an app's load
          script reads it — flows through the same conversion engine and lands in one of
          three disclosed outcomes. Data rows are never fabricated, and the QVD's binary
          contents are never decoded into the model.
        </AlertDescription>
      </Alert>

      <Card data-testid="card-arrival-paths">
        <CardHeader>
          <CardTitle className="text-base">Two ways a QVD arrives</CardTitle>
          <CardDescription>
            The conversion report's <strong>Origin</strong> column names the arrival path
            for every analyzed table.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border p-4 space-y-2">
            <div className="flex items-center gap-2 font-medium">
              <FileUp className="h-4 w-4" />
              Standalone upload
              <Badge variant="outline" className="text-xs ml-auto">Origin: Standalone upload</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              You upload a bare <code>.qvd</code> file. Only the XML header is read —
              table name, fields, types, and record count. There is no load script, so
              the engine synthesizes the one-line load the file implies and runs it
              through the same pipeline an app would use. The result is a one-table
              dataset with no visuals.
            </p>
            <p className="text-sm text-muted-foreground">
              The header also names the Qlik app that claims to have written the file, and
              placeholder guidance shows that name. Identification only — a mapping
              suggestion appears when a converted app's script visibly STOREs this file
              from a recognizable source, never from the header stamp alone.
            </p>
          </div>
          <div className="rounded-lg border p-4 space-y-2">
            <div className="flex items-center gap-2 font-medium">
              <FileCode2 className="h-4 w-4" />
              Referenced inside an app
              <Badge variant="outline" className="text-xs ml-auto">Origin: Loaded in app</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              A QVW/QVF load script says <code>LOAD … FROM [file.qvd]</code>. Every such
              statement is analyzed with its full script context and lands in one of the
              three outcomes below, alongside the app's other data sources.
            </p>
            <p className="text-sm text-muted-foreground">
              <code>STORE … INTO [file.qvd]</code> statements are writes, not reads — they
              never become tables. Instead they are mined: when a script stores a QVD right
              after loading it from a real source, that pairing becomes a ready-to-accept
              mapping suggestion in the QVD Source Registry.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-outcomes">
        <CardHeader>
          <CardTitle className="text-base">One engine, three outcomes</CardTitle>
          <CardDescription>
            Checked in priority order for every QVD reference, on both arrival paths.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {OUTCOMES.map((o) => (
            <div key={o.title} className="flex gap-3 rounded-lg border p-4">
              <o.icon className="h-5 w-5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{o.title}</span>
                  <Badge variant="outline" className="text-xs">{o.tone}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">{o.body}</p>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card data-testid="card-producer-knowledge">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <GitBranch className="h-4 w-4" />
            Placeholder guidance: what the estate already knows
          </CardTitle>
          <CardDescription>
            A placeholder's Reason column is only generic when we truly know nothing.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">A suggestion is waiting</strong> — a
            pending mapping for this QVD already sits in QVD Registry → Suggestions
            (mined from a STORE statement). An admin accepts it, and re-running the
            conversion binds the real upstream.
          </p>
          <p>
            <strong className="text-foreground">Produced by a converted app</strong> — 
            another job's script writes this QVD. The report names that app; registering
            the upstream it loads from unlocks every consumer of the file.
          </p>
          <p data-testid="text-creator-guidance">
            <strong className="text-foreground">Producer named in the file's header</strong> — 
            a bare QVD's header names the Qlik app that wrote it. That is identification
            only. Converting the named app makes its load script visible to the STORE
            scan above — a mapping suggestion is mined only when that script stores this
            file from a recognizable upstream. The registry always accepts a manual entry.
          </p>
        </CardContent>
      </Card>

      <Card data-testid="card-fixing-placeholders">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Wrench className="h-4 w-4" />
            Fixing a placeholder
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal list-inside space-y-2 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Accept a pending suggestion</strong> (admin:
              QVD Registry → Suggestions) or <strong className="text-foreground">register the
              mapping manually</strong> (QVD Registry → Add) — filename pattern → real upstream.
            </li>
            <li>
              No reachable upstream? <strong className="text-foreground">Materialize a Parquet
              snapshot</strong> with the QVD-to-Parquet tool so the table ships real (point-in-time)
              data instead of an empty shell.
            </li>
            <li>
              <strong className="text-foreground">Re-run the conversion.</strong> Saving a new
              registry mapping detects past jobs it covers — app uploads and standalone QVD
              uploads alike — and offers to re-queue them.
            </li>
          </ol>
        </CardContent>
      </Card>

      <Card data-testid="card-never-do">
        <CardHeader>
          <CardTitle className="text-base">What the converter never does</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>• Never decodes the QVD's binary data rows into the model — parsing is header-only, by design.</p>
          <p>• Never fabricates or samples data to make a table look populated.</p>
          <p>• Never downgrades silently — every non-real outcome is disclosed in the report, the PBIX, and the deployment manifest.</p>
        </CardContent>
      </Card>
    </div>
  );
}
