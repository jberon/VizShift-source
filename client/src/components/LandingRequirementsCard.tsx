/**
 * Task #439 — Cloud landing requirements card (Migration Command Center).
 *
 * Surfaces the derived landing plan: which upstream tables must land in the
 * cloud (ranked by how many dashboards they feed), what's already
 * cloud-reachable, and the explicit open questions the tool refuses to
 * guess about. Numbers come straight from GET /api/landing-requirements —
 * derived from stored conversion analyses, never estimated.
 *
 * Downloads are plain anchors (same pattern as the fidelity report page) so
 * the browser handles the attachment; both exports are audited server-side.
 */
import { useQuery } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, CloudUpload, Download, FileSpreadsheet, HelpCircle } from "lucide-react";

interface LandingApp {
  id: string;
  name: string;
}

interface LandingItem {
  key: string;
  object: string;
  kindLabel: string;
  apps: LandingApp[];
  appCount: number;
  viaQvd: boolean;
}

interface OpenQuestion {
  type: string;
  object: string;
  detail: string;
  appCount: number;
}

interface InventoryUnconfirmedApp {
  id: string;
  name: string;
  detail: string;
}

interface LandingRequirementsData {
  generatedAt: string;
  basis: { analyzedApps: number; totalApps: number };
  landingOrder: LandingItem[];
  alreadyCloud: LandingItem[];
  openQuestions: OpenQuestion[];
  /** Task #449 — analyzed apps whose QVD list may be incomplete. */
  inventoryUnconfirmed: InventoryUnconfirmedApp[];
  /** Task #465 — the movement spec's preamble (exports carry the rest). */
  bronzeContract?: { title: string; statements: string[] };
}

function asRecords<T>(v: unknown): T[] {
  return Array.isArray(v)
    ? (v.filter((x) => x !== null && typeof x === "object" && !Array.isArray(x)) as T[])
    : [];
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

const QUESTION_LABELS: Record<string, string> = {
  unmapped_qvd: "Unmapped QVD",
  ambiguous_qvd: "Ambiguous QVD",
  manual_review: "Manual review",
  identity_missing: "Identity missing",
  path_unclear: "Path unclear",
};

export function LandingRequirementsCard() {
  const { data, isLoading } = useQuery<LandingRequirementsData>({
    queryKey: ["/api/landing-requirements"],
  });

  // Defensive: generic page mocks can hand any shape back (arrays, nulls
  // inside arrays, non-numeric counts) — keep only record-shaped members
  // and coerce counts before rendering.
  const landingOrder = asRecords<LandingItem>(data?.landingOrder);
  const alreadyCloud = asRecords<LandingItem>(data?.alreadyCloud);
  const openQuestions = asRecords<OpenQuestion>(data?.openQuestions);
  const inventoryUnconfirmed = asRecords<InventoryUnconfirmedApp>(data?.inventoryUnconfirmed);
  const analyzedApps = num((data as { basis?: { analyzedApps?: unknown } } | undefined)?.basis?.analyzedApps);
  const totalApps = num((data as { basis?: { totalApps?: unknown } } | undefined)?.basis?.totalApps);

  const hasAnything =
    landingOrder.length > 0 ||
    alreadyCloud.length > 0 ||
    openQuestions.length > 0 ||
    inventoryUnconfirmed.length > 0;

  return (
    <Card data-testid="card-landing-requirements">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-sm font-medium text-muted-foreground">
            Cloud Landing Requirements
          </CardTitle>
          <CardDescription className="text-xs mt-1">
            Which upstream tables must land in the cloud, feeding which dashboards —
            derived from analyzed conversions, never estimated.
          </CardDescription>
        </div>
        <CloudUpload className="h-4 w-4 text-sky-500 shrink-0" />
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : !hasAnything ? (
          <div
            className="flex items-center gap-3 text-sm text-muted-foreground"
            data-testid="empty-landing-requirements"
          >
            <CloudUpload className="h-4 w-4 shrink-0" />
            <span>
              {totalApps === 0
                ? "No conversions yet — convert an app and its data sources will build the landing plan."
                : `None of the ${totalApps} conversion${totalApps === 1 ? "" : "s"} have load-script analysis yet — the landing plan appears once analyzed conversions exist.`}
            </span>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div data-testid="stat-landing-must-land">
                <div className="text-2xl font-bold">{landingOrder.length}</div>
                <p className="text-xs text-muted-foreground mt-1">objects must land</p>
              </div>
              <div data-testid="stat-landing-cloud">
                <div className="text-2xl font-bold">{alreadyCloud.length}</div>
                <p className="text-xs text-muted-foreground mt-1">already cloud-reachable</p>
              </div>
              <div data-testid="stat-landing-questions">
                <div className="text-2xl font-bold">{openQuestions.length}</div>
                <p className="text-xs text-muted-foreground mt-1">open questions</p>
              </div>
              <div data-testid="stat-landing-basis">
                <div className="text-2xl font-bold">
                  {analyzedApps}
                  <span className="text-sm font-normal text-muted-foreground"> / {totalApps}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">apps analyzed</p>
              </div>
            </div>

            {landingOrder.length > 0 && (
              <div data-testid="list-landing-top">
                <p className="text-xs font-medium text-muted-foreground mb-2">
                  Landing order (most dashboards blocked first)
                </p>
                <ul className="space-y-1">
                  {landingOrder.slice(0, 5).map((item, i) => {
                    const count = num(item.appCount);
                    return (
                      <li
                        key={item.key ?? `landing-${i}`}
                        className="flex items-center gap-2 text-sm"
                        data-testid={`row-landing-${i}`}
                      >
                        <span className="text-xs text-muted-foreground w-4 shrink-0">{i + 1}.</span>
                        <span className="font-medium truncate">{item.object}</span>
                        <span className="text-xs text-muted-foreground truncate">
                          {item.kindLabel}
                        </span>
                        {item.viaQvd === true && (
                          <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0">
                            via QVD
                          </Badge>
                        )}
                        <span className="text-xs text-muted-foreground ml-auto shrink-0">
                          {count} dashboard{count === 1 ? "" : "s"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {landingOrder.length > 5 && (
                  <p className="text-xs text-muted-foreground mt-1">
                    +{landingOrder.length - 5} more in the export
                  </p>
                )}
              </div>
            )}

            {openQuestions.length > 0 && (
              <div data-testid="list-landing-questions">
                <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1">
                  <HelpCircle className="h-3 w-3" />
                  Open questions for the data team
                </p>
                <ul className="space-y-1">
                  {openQuestions.slice(0, 3).map((q, i) => {
                    const count = num(q.appCount);
                    return (
                      <li
                        key={`${q.type}-${q.object}-${i}`}
                        className="flex items-center gap-2 text-sm"
                        data-testid={`row-question-${i}`}
                      >
                        <Badge variant="secondary" className="text-[10px] px-1 py-0 shrink-0">
                          {QUESTION_LABELS[q.type] ?? q.type}
                        </Badge>
                        <span className="truncate">{q.object}</span>
                        <span className="text-xs text-muted-foreground ml-auto shrink-0">
                          {count} app{count === 1 ? "" : "s"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {openQuestions.length > 3 && (
                  <p className="text-xs text-muted-foreground mt-1">
                    +{openQuestions.length - 3} more in the export
                  </p>
                )}
              </div>
            )}

            {inventoryUnconfirmed.length > 0 && (
              <div
                className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2"
                data-testid="list-landing-inventory-unconfirmed"
              >
                <p className="text-xs font-medium text-amber-700 dark:text-amber-500 mb-1 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  {inventoryUnconfirmed.length} app
                  {inventoryUnconfirmed.length === 1 ? "" : "s"} with unconfirmed QVD lists —
                  requirements above may be incomplete
                </p>
                <p className="text-xs text-muted-foreground">
                  {inventoryUnconfirmed
                    .slice(0, 3)
                    .map((a) => a.name)
                    .join(", ")}
                  {inventoryUnconfirmed.length > 3
                    ? ` +${inventoryUnconfirmed.length - 3} more`
                    : ""}{" "}
                  build QVD paths with variables or loops. Confirm each app's QVD list on
                  its conversion report.
                </p>
              </div>
            )}
          </div>
        )}

        {(() => {
          // Task #465 — one-line contract summary; generic page mocks can
          // hand any shape back, so only render a real string.
          const s = data?.bronzeContract?.statements;
          const first = Array.isArray(s) ? s[0] : undefined;
          return typeof first === "string" && first.length > 0 ? (
            <p className="text-xs text-muted-foreground mt-4" data-testid="text-bronze-contract">
              {first} Full movement spec — suggested landing tables, column
              evidence, refresh evidence — in the exports below.
            </p>
          ) : null;
        })()}

        <div className="flex flex-wrap gap-2 mt-4">
          <Button asChild variant="outline" size="sm" data-testid="button-download-landing-csv">
            <a href="/api/landing-requirements?format=csv" download>
              <Download className="h-3.5 w-3.5 mr-1.5" />
              CSV
            </a>
          </Button>
          <Button asChild variant="outline" size="sm" data-testid="button-download-landing-xlsx">
            <a href="/api/landing-requirements?format=xlsx" download>
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" />
              Excel workbook
            </a>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
