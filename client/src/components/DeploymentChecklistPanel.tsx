import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertTriangle,
  Cloud,
  Download,
  HelpCircle,
  Server,
} from "lucide-react";
import type { ConversionReport } from "@shared/schema";
import {
  buildDeploymentManifest,
  renderDeploymentManifestMarkdown,
  type ManifestSource,
} from "@shared/deploymentManifest";
import { downloadTextFile } from "@/lib/exportUtils";

/**
 * Deployment handoff card (Data Sources tab) — tells the customer's Power
 * BI / gateway admin exactly what each source needs before first scheduled
 * refresh: gateway vs cloud, exact server/database match strings, DSN/TNS
 * prerequisites, and which shared parameters re-point each environment.
 * Everything shown comes from `buildDeploymentManifest`, which reads only
 * the persisted conversion report — no inference, no fabrication.
 */
export function DeploymentChecklistPanel({
  report,
  jobName,
}: {
  report: ConversionReport | null | undefined;
  jobName: string;
}) {
  const manifest = useMemo(() => buildDeploymentManifest(report), [report]);

  const download = () => {
    const slug = (jobName || "conversion").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
    downloadTextFile(
      renderDeploymentManifestMarkdown(manifest, { jobName }),
      `deployment-checklist-${slug}.md`,
      "text/markdown",
    );
  };

  const groups: Array<{
    key: string;
    title: string;
    icon: typeof Server;
    tone: string;
    sources: ManifestSource[];
  }> = [
    {
      key: "required",
      title: "Needs the on-premises data gateway",
      icon: Server,
      tone: "text-amber-600",
      sources: manifest.sources.filter((s) => !s.unresolved && s.gateway === "required"),
    },
    {
      key: "cloud",
      title: "Cloud — no gateway",
      icon: Cloud,
      tone: "text-emerald-600",
      sources: manifest.sources.filter(
        (s) => !s.unresolved && s.gateway === "not_required",
      ),
    },
    {
      key: "depends",
      title: "Confirm before publish",
      icon: HelpCircle,
      tone: "text-sky-600",
      sources: manifest.sources.filter((s) => !s.unresolved && s.gateway === "depends"),
    },
    {
      key: "unresolved",
      title: "Unresolved — finish in Power BI first",
      icon: AlertTriangle,
      tone: "text-red-600",
      sources: manifest.sources.filter((s) => s.unresolved),
    },
  ];

  return (
    <Card data-testid="card-deployment-checklist">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Server className="h-4 w-4" />
            Deployment handoff
            {manifest.sources.length > 0 &&
              (manifest.gatewayNeeded ? (
                <Badge
                  variant="outline"
                  className="border-amber-500/50 text-amber-600"
                  data-testid="badge-gateway-verdict"
                >
                  Gateway required
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-emerald-500/50 text-emerald-600"
                  data-testid="badge-gateway-verdict"
                >
                  No gateway needed
                </Badge>
              ))}
          </CardTitle>
          {manifest.sources.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={download}
              data-testid="button-download-deployment-checklist"
            >
              <Download className="mr-2 h-4 w-4" />
              Checklist (.md)
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          What your Power BI admin needs per source before the first scheduled
          refresh — derived only from this report's recorded bindings.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {manifest.sources.length === 0 ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="text-deployment-empty"
          >
            No analyzed data sources in this report — it may predate load-script
            analysis or the job had no load script. Re-run the conversion to
            populate the deployment checklist.
          </p>
        ) : (
          <>
            {manifest.parameterNames.length > 0 && (
              <div className="rounded-md border bg-muted/40 p-2.5 text-xs" data-testid="text-deployment-params">
                <span className="font-medium">Shared parameters:</span>{" "}
                {manifest.parameterNames.map((p) => (
                  <code key={p} className="mr-1.5 rounded bg-muted px-1 py-0.5">
                    {p}
                  </code>
                ))}
                <span className="text-muted-foreground">
                  — edit these to re-point dev/test/prod (or on-prem → Fabric)
                  without touching any query.
                </span>
              </div>
            )}
            {groups.map((g) =>
              g.sources.length === 0 ? null : (
                <div key={g.key} data-testid={`deploy-group-${g.key}`}>
                  <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <g.icon className={`h-4 w-4 ${g.tone}`} />
                    {g.title}
                    <Badge variant="secondary">{g.sources.length}</Badge>
                  </h4>
                  <div className="space-y-2">
                    {g.sources.map((s, i) => (
                      <div
                        key={`${g.key}-${i}`}
                        className="rounded-md border p-2.5"
                        data-testid={`deploy-source-${g.key}-${i}`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{s.displayName}</span>
                          <Badge variant="outline" className="text-xs">
                            {s.kindLabel}
                          </Badge>
                          {s.registryBound && (
                            <Badge variant="secondary" className="text-xs">
                              Registry-bound
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {(s.server || s.database) && (
                            <div>
                              {s.server && (
                                <>
                                  Server: <code>{s.server}</code>
                                </>
                              )}
                              {s.server && s.database && " · "}
                              {s.database && (
                                <>
                                  Database: <code>{s.database}</code>
                                </>
                              )}
                            </div>
                          )}
                          {(s.schema || s.table) && (
                            <div>
                              Object:{" "}
                              <code>{[s.schema, s.table].filter(Boolean).join(".")}</code>
                            </div>
                          )}
                          {s.dsn && (
                            <div>
                              DSN: <code>{s.dsn}</code>
                            </div>
                          )}
                          {s.tnsName && (
                            <div>
                              TNS: <code>{s.tnsName}</code>
                            </div>
                          )}
                          {s.filePath && (
                            <div>
                              Path: <code>{s.filePath}</code>
                            </div>
                          )}
                          <div>Auth: {s.authMode}</div>
                          <div className="text-foreground/80">{s.gatewayNote}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ),
            )}
            <p className="text-xs text-muted-foreground">{manifest.privacyNote}</p>
            {manifest.hasLegacyGaps && (
              <p
                className="text-xs text-amber-600"
                data-testid="text-deployment-legacy-gap"
              >
                Some database sources were captured before exact server/database
                identity was recorded — re-run those conversions to fill the
                gaps; don't guess connection strings.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
