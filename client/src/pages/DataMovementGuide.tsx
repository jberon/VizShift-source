/**
 * Data Movement Guide — reference page for moving the data behind QVD
 * mappings into Microsoft Fabric with Copy jobs.
 *
 * Surfacing: Documentation → Guides & References + the ⌘K palette
 * (REFERENCE_GUIDES in routeRegistry.ts), deliberately NOT the sidebar.
 * The admin feature itself lives at /admin/data-movement; this page is
 * readable by everyone so non-admins can understand the process.
 *
 * Honesty contract mirrored from the feature (keep in sync with
 * client/src/pages/admin/DataMovement.tsx header copy):
 *  - "moved" only with a Microsoft run id + Completed status
 *  - the one-time source binding happens in Fabric's own editor
 *  - duplicate-safe creation: lost outcomes keep the mapping reserved
 *  - arrival verification (Task #491) is a row-count parity check of the
 *    SUGGESTED destination table vs the converted QVD copy's header
 *    count, keyed to one run — described as exactly that, nothing more
 */
import { Link } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ArrowRightLeft,
  FileText,
  KeyRound,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  BookOpen,
  ArrowRight,
} from "lucide-react";

const prerequisites = [
  {
    title: "A Fabric workspace on capacity",
    detail:
      "The destination workspace must sit on an active Fabric capacity. A paused or missing capacity is surfaced with Microsoft's own error text, not a vague failure.",
  },
  {
    title: "A Microsoft Entra sign-in",
    detail:
      "Three modes: client secret, certificate, or the host's built-in Azure identity — the last only works when VizShift itself runs in Azure; an on-prem host cannot use it. Secrets are stored encrypted and never shown again after saving.",
  },
  {
    title: "Contributor or higher on the workspace",
    detail:
      "Viewer is not enough to create items. If the role is wrong, the exact Fabric refusal is shown verbatim together with the fix.",
  },
  {
    title: "Tenant setting: service principals may use Fabric APIs",
    detail:
      "A Fabric admin enables this in the tenant admin portal. When it is off, Microsoft returns an authentication error that VizShift passes through with a pointer to the setting.",
  },
  {
    title: "Source credentials stay in Fabric",
    detail:
      "The Copy job signs into your source systems through customer-owned Fabric connections. VizShift never stores source database passwords for movement.",
  },
];

const steps = [
  {
    title: "Configure the workspace",
    detail:
      "In Data Movement (admin), save the destination Fabric workspace — plus an optional lakehouse reference that is used only to keep table suggestions honest. The Copy job's real destination is chosen when you bind it in Fabric. Deliberate values are kept — defaults never silently overwrite what you typed.",
  },
  {
    title: "Save the service-principal sign-in",
    detail:
      "Add the Entra credential and test it. The test reports exactly what it proved — reachable, signed in, or failed — and why.",
  },
  {
    title: "Check access",
    detail:
      "VizShift lists the workspace to prove it is reachable. It also tells you what that does NOT prove: listing cannot confirm the Contributor role — only creating an item can. You get the honest boundary, not a green light on a guess.",
  },
  {
    title: "Create the Copy job",
    detail:
      "One Copy job item per mapping, named after it. Creation is duplicate-safe: if the network drops mid-create and the outcome is unknown, the mapping stays reserved and a retry is refused until the claim clears — a second, orphaned job is never created.",
  },
  {
    title: "Bind the source once, in Fabric",
    detail:
      "VizShift never fabricates the copy payload. The one-time source-to-destination binding happens in Fabric's own Copy job editor. VizShift then reads the item's real definition and reports only what it can prove: \"not bound yet\" while the definition is still empty, \"changed in Fabric — confirm binding there\" once it is not, or \"unknown\". It never claims the source is bound — the Completed run is the proof.",
  },
  {
    title: "Run and refresh",
    detail:
      "Runs are started through Microsoft's API and the status shown is Microsoft's run status. Nothing is ever reported as moved unless the API returns a run id with status Completed. Completed runs also show how long they took — computed from Microsoft's own start/end timestamps, never VizShift's clock.",
  },
  {
    title: "Verify the arrival",
    detail:
      "After a Completed run, VizShift counts the rows that actually arrived: it resolves the lakehouse's SQL analytics endpoint from Microsoft's API, runs a real COUNT over the suggested destination table with the stored sign-in, and compares the number against the converted QVD copy's header count. The verdict — rows verified, row mismatch, or not verifiable with a named reason — is recorded against that exact run, audited, and included in the definition export. It is a row-count parity check against the converted copy, stated as exactly that: the counted table is the landing spec's suggested name (the Copy job's real destination is bound in Fabric), and the expected count describes the copy VizShift converted — the Qlik estate may have refreshed since.",
  },
];

const failureModes = [
  {
    title: "Service principal only has Viewer",
    detail:
      "Creating the item fails; the Fabric 403 is shown word-for-word plus the fix: grant the service principal Contributor or higher on the workspace. The mapping stays in \"Not created\" — nothing half-happens.",
  },
  {
    title: "Workspace GUID wrong or workspace deleted",
    detail: "Named clearly at access-check or create time. Nothing is created against the wrong home.",
  },
  {
    title: "Capacity paused or exhausted",
    detail: "Microsoft's capacity error surfaces as-is so an operator can act on the real cause.",
  },
  {
    title: "Tenant setting turned off",
    detail:
      "Authentication fails with guidance pointing at the Fabric admin-portal setting rather than a generic \"401\".",
  },
  {
    title: "Connection drops mid-create (outcome unknown)",
    detail:
      "The honest case: VizShift tells you the outcome is unknown and keeps the mapping reserved. An immediate retry is refused with \"already being created — refresh in a moment\" instead of risking a duplicate job. Refreshing reconciles against what actually exists in Fabric.",
  },
  {
    title: "Verification can't reach a number",
    detail:
      "Every dead end is a named verdict, not a shrug: no lakehouse ID saved, no honest table-name suggestion, no expected count in the converted copy's header, SQL endpoint still provisioning, sign-in refused, suggested table not found (the Copy job may write under a different name), or the query itself failed. \"Not verifiable\" plus the exact reason is recorded — a missing fact is never dressed up as a pass or a failure.",
  },
];

export default function DataMovementGuide() {
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
            Data Movement to Fabric
          </h1>
          <p className="text-muted-foreground mt-1 max-w-3xl">
            How VizShift moves the data behind your QVD mappings into Microsoft Fabric with
            Copy jobs — and exactly what it will and will not claim along the way.
          </p>
        </div>
        <Button asChild variant="default" size="sm" className="gap-2">
          <Link href="/admin/data-movement" data-testid="link-open-data-movement">
            <ArrowRightLeft className="h-4 w-4" />
            Open Data Movement
          </Link>
        </Button>
      </div>

      <Card data-testid="card-two-tiers">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" />
            Two tiers: definition export and live mode
          </CardTitle>
          <CardDescription>
            You can use this feature with or without giving VizShift Microsoft credentials.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="rounded-md border p-4">
            <div className="flex items-center gap-2 font-medium">
              Definition export
              <Badge variant="secondary">always available</Badge>
            </div>
            <p className="text-sm text-muted-foreground mt-2">
              One JSON bundle per mapping: source identity, a support verdict against
              Microsoft's published Copy-job connector list, the suggested Lakehouse table
              when there is an honest naming basis, and the exact manual steps — including
              the one-time source binding. A data engineer can drive Fabric entirely from
              this artifact. Unsupported sources are listed as unsupported, not glossed over.
            </p>
          </div>
          <div className="rounded-md border p-4">
            <div className="flex items-center gap-2 font-medium">
              Live mode
              <Badge variant="secondary">optional</Badge>
            </div>
            <p className="text-sm text-muted-foreground mt-2">
              Once an admin saves a workspace and an Entra service principal, VizShift
              creates, runs, and monitors the Copy job items through Microsoft's own API —
              with duplicate-safe creation and status taken from Microsoft, never assumed.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-prerequisites">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5" />
            Prerequisites for live mode
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {prerequisites.map((p) => (
              <li key={p.title} className="flex gap-3">
                <CheckCircle2 className="h-4 w-4 mt-1 flex-shrink-0 text-muted-foreground" />
                <div>
                  <div className="font-medium text-sm">{p.title}</div>
                  <p className="text-sm text-muted-foreground">{p.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card data-testid="card-flow">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5" />
            The flow, step by step
          </CardTitle>
          <CardDescription>All of this happens on the Data Movement page (admin role required).</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="space-y-4">
            {steps.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                  {i + 1}
                </div>
                <div>
                  <div className="font-medium text-sm">{s.title}</div>
                  <p className="text-sm text-muted-foreground">{s.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <Card data-testid="card-failure-modes">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5" />
            When something goes wrong
          </CardTitle>
          <CardDescription>
            Every failure mode has a designed, honest behavior — no silent retries, no
            invented success.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {failureModes.map((f) => (
              <li key={f.title} className="flex gap-3">
                <AlertTriangle className="h-4 w-4 mt-1 flex-shrink-0 text-muted-foreground" />
                <div>
                  <div className="font-medium text-sm">{f.title}</div>
                  <p className="text-sm text-muted-foreground">{f.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card data-testid="card-verified">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            What has been verified
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            The transfer path is covered by the project's automated test pipeline: the API
            wiring and its wording, duplicate-safety under genuine concurrency on a real
            SQL Server, a full walkthrough on the real server against a simulated Fabric
            service, and a browser-driven end-to-end pass covering the happy path, the
            wrong-role refusal, and the lost-outcome recovery. Arrival verification is
            covered the same way — verdicts, reason codes, the run-keying rule, and the
            export's sanitization are all pinned by tests against the simulated service.
          </p>
          <p>
            What automation cannot prove — a live Entra sign-in and Microsoft's exact
            wording for capacity or tenant-setting refusals — is covered by a step-by-step
            pilot runbook that ships with the source at{" "}
            <span className="font-mono text-xs">docs/fabric-pilot-runbook.md</span>, including
            deliberate failure drills and where to record the observed results.
          </p>
        </CardContent>
      </Card>

      <Card data-testid="card-related">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-5 w-5" />
            Related
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <Link href="/lakehouse-patterns" data-testid="link-guide-lakehouse">
            <Card className="h-full hover-elevate cursor-pointer">
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-sm">Lakehouse Patterns</div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  Where the moved data should land: OneLake and Lakehouse design patterns.
                </p>
              </CardContent>
            </Card>
          </Link>
          <Link href="/qvd-supply-chain" data-testid="link-qvd-supply-chain">
            <Card className="h-full hover-elevate cursor-pointer">
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-sm">QVD Supply Chain</div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  The mappings being moved: upstream sources, producers, and consumers.
                </p>
              </CardContent>
            </Card>
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
