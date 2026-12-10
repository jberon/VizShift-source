import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { SampleDataBadge } from "@/components/SampleDataBadge";
import {
  Network,
  CheckCircle2,
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronRight,
  Factory,
  AppWindow,
  Lightbulb,
  Wrench,
  X,
} from "lucide-react";

/**
 * Task #400 — QVD supply-chain map.
 *
 * Estate-wide view of every QVD file recorded in conversion facts: who
 * produces it (STORE), who consumes it (LOAD), what a conversion run today
 * would emit for it (mapped / snapshot / placeholder), and — the point — an
 * impact-ranked queue of the unmapped files whose registry mapping would
 * unlock the most placeholder tables.
 *
 * Server truth: GET /api/qvd-supply-chain (rollup of the derived
 * job_qvd_index — the numbers here match what the requeue dialog offers).
 * Deep links: ?file=<basename> from report placeholder guidance,
 * ?pattern=<glob> from registry mappings.
 */

interface SuggestionRef {
  id: string;
  filenamePattern: string;
  upstreamKind: string;
  confidence: string | null;
}

interface SupplyProducer {
  jobId: string;
  jobName: string;
  status: string;
  completedAt: string | null;
  isSampleData: boolean;
}

interface SupplyConsumer {
  jobId: string;
  jobName: string;
  status: string;
  origin: "standalone_upload" | "in_app_load";
  completedAt: string | null;
  isSampleData: boolean;
  qvdTables: number;
  realTables: number;
  placeholderTables: number;
  requeueEligible: boolean;
}

/** Task #412 — name-collision disclosure embedded per file. */
interface FileCollision {
  reasons: Array<"directories" | "content" | "table_names">;
  dirs: Array<{ dirPath: string; jobCount: number; pinnedEntryId?: string | null }>;
  dirsOmitted: number;
  uploads: Array<{
    jobId: string;
    jobName: string | null;
    isSampleData: boolean;
    sha256Prefix: string | null;
    /** Task #417 — full hash so "Map this origin" can prefill a pin. */
    sha256?: string | null;
    tableName: string | null;
    pinnedEntryId?: string | null;
  }>;
  uploadsOmitted: number;
  signature: string;
  dismissed: boolean;
  previouslyDismissed: boolean;
  dismissalNote: string | null;
}

/** Task #417 — composite-identity resolution detail behind `outcome`. */
interface RegistryMatch {
  status: "matched" | "ambiguous" | "none";
  matchedBy?: "path_fingerprint" | "path" | "basename";
  matchedByNameOnly?: boolean;
  candidates?: Array<{ id: string; filenamePattern: string; sourceDirPath: string | null }>;
}

interface SupplyFile {
  basename: string;
  basenameLower: string;
  outcome: "mapped" | "snapshot" | "placeholder";
  registryEntry: { id: string; filenamePattern: string; upstreamKind: string } | null;
  registryMatch?: RegistryMatch;
  snapshot: { materializedAt: string; sourceJobId: string | null } | null;
  pendingSuggestion: SuggestionRef | null;
  tables: { total: number; real: number; placeholder: number; manualReview: number };
  consumerJobs: number;
  producerJobs: number;
  placeholderJobs: number;
  requeueEligibleJobs: number;
  producers: SupplyProducer[];
  producersOmitted: number;
  consumers: SupplyConsumer[];
  consumersOmitted: number;
  collision?: FileCollision | null;
}

interface QueueItem {
  basename: string;
  basenameLower: string;
  outcome: "snapshot" | "placeholder";
  placeholderTables: number;
  placeholderJobs: number;
  requeueEligibleJobs: number;
  consumerJobs: number;
  pendingSuggestion: SuggestionRef | null;
  producers: Array<{ jobId: string; jobName: string }>;
  producersOmitted: number;
}

interface Coverage {
  qvdTables: number;
  realTables: number;
  placeholderTables: number;
  manualReviewTables: number;
  coveragePct: number | null;
  distinctFiles: number;
  mappedFiles: number;
  snapshotFiles: number;
  placeholderFiles: number;
  filesWithPlaceholders: number;
  collisionFiles?: number;
  /** Task #417 — files where ≥2 registry mappings tie (convert as placeholder). */
  ambiguousFiles?: number;
}

interface SupplyChainResponse {
  coverage: Coverage;
  queue: QueueItem[];
  files: SupplyFile[];
  total: number;
  limit: number;
  offset: number;
  filters: { file: string | null; pattern: string | null };
}

const PAGE_SIZE = 25;

const ORIGIN_LABEL: Record<SupplyConsumer["origin"], string> = {
  standalone_upload: "Standalone upload",
  in_app_load: "Loaded in app",
};

function OutcomeBadge({ outcome, testId }: { outcome: SupplyFile["outcome"]; testId: string }) {
  if (outcome === "mapped") {
    return (
      <Badge className="bg-accent/10 text-accent border-accent/20" data-testid={testId}>
        <CheckCircle2 className="mr-1 h-3 w-3" />
        Mapped
      </Badge>
    );
  }
  if (outcome === "snapshot") {
    return (
      <Badge variant="outline" className="border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400" data-testid={testId}>
        <Archive className="mr-1 h-3 w-3" />
        Snapshot
      </Badge>
    );
  }
  return (
    <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20" data-testid={testId}>
      <AlertTriangle className="mr-1 h-3 w-3" />
      Placeholder
    </Badge>
  );
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
}

/**
 * Task #405 — deep-link into the registry with the right tab already open:
 * Suggestions when the worker has a pending suggestion for this file (the
 * ?file= param highlights and scrolls to that row). Task #415: with no
 * suggestion, land on Mappings with ?create=<basename> so the guided
 * create dialog opens with the filename pattern already filled in — the
 * admin never re-types the name they just clicked.
 */
export function registryHref(basename: string, pendingSuggestion: SuggestionRef | null): string {
  return pendingSuggestion
    ? `/admin/qvd-registry?tab=suggestions&file=${encodeURIComponent(basename)}`
    : `/admin/qvd-registry?tab=mappings&create=${encodeURIComponent(basename)}`;
}

/**
 * Task #409 — mapped-file counterpart of the deep link above: open the
 * Mappings tab with ?entry= so the registry highlights and scrolls to the
 * covering row. The id is the server's own specificity-based lookup result
 * (file.registryEntry), so the highlighted row is exactly the row that
 * lookup picked — no client-side re-match needed.
 */
export function mappingHref(registryEntryId: string): string {
  return `/admin/qvd-registry?tab=mappings&entry=${encodeURIComponent(registryEntryId)}`;
}

/** Task #412 — plain-language reason list for the collision warning. */
function collisionSummary(c: FileCollision): string {
  const parts: string[] = [];
  if (c.reasons.includes("directories")) parts.push("different folders");
  if (c.reasons.includes("content")) parts.push("different file contents");
  if (c.reasons.includes("table_names")) parts.push("different table names");
  return parts.join(" and ");
}

function FileCard({ file }: { file: SupplyFile }) {
  const [open, setOpen] = useState(false);
  const hasDetail = file.producers.length > 0 || file.consumers.length > 0;
  return (
    <Card data-testid={`row-supply-file-${file.basenameLower}`}>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            onClick={() => setOpen((v) => !v)}
            disabled={!hasDetail}
            data-testid={`button-expand-${file.basenameLower}`}
          >
            {hasDetail ? (
              open ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            ) : (
              <span className="w-4 shrink-0" />
            )}
            <span className="truncate font-mono text-sm font-medium">{file.basename}</span>
          </button>
          <OutcomeBadge outcome={file.outcome} testId={`badge-outcome-${file.basenameLower}`} />
          {file.outcome === "mapped" && file.registryMatch?.matchedByNameOnly && (
            <Badge
              variant="outline"
              className="text-muted-foreground"
              data-testid={`badge-name-only-${file.basenameLower}`}
              title="This binding rests on the filename alone — no directory or fingerprint pin ties it to a specific origin."
            >
              Matched by name only
            </Badge>
          )}
          {file.registryMatch?.status === "ambiguous" && (
            <Badge
              variant="outline"
              className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              data-testid={`badge-ambiguous-${file.basenameLower}`}
              title={`Multiple registry mappings tie for this file${
                file.registryMatch.candidates?.length
                  ? `: ${file.registryMatch.candidates
                      .map((c) => c.filenamePattern + (c.sourceDirPath ? ` @ ${c.sourceDirPath}` : ""))
                      .join("; ")}`
                  : ""
              }. Conversions emit a placeholder until one mapping is pinned to an origin.`}
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              Ambiguous mapping
            </Badge>
          )}
          {file.pendingSuggestion && (
            <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400" data-testid={`badge-suggestion-${file.basenameLower}`}>
              <Lightbulb className="mr-1 h-3 w-3" />
              Suggestion pending
            </Badge>
          )}
        </div>

        {file.collision && !file.collision.dismissed && (
          <div
            className="mt-2 ml-6 rounded-md border border-amber-500/40 bg-amber-500/10 p-2"
            data-testid={`collision-warning-${file.basenameLower}`}
          >
            <p className="flex items-start gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                Possible name collision — this name was seen with {collisionSummary(file.collision)}, so it may
                refer to more than one file. The counts on this card merge all of them.
                {file.collision.previouslyDismissed &&
                  " This warning was dismissed before, but new evidence has appeared."}
              </span>
            </p>
            <ul className="mt-1 space-y-0.5 pl-4 text-xs text-amber-700/90 dark:text-amber-400/90">
              {file.collision.dirs.map((d) => (
                <li key={d.dirPath} className="font-mono" data-testid={`collision-dir-${file.basenameLower}-${d.dirPath}`}>
                  {d.dirPath}
                  <span className="font-sans opacity-80">
                    {" "}· {d.jobCount} job{d.jobCount === 1 ? "" : "s"}
                  </span>
                  {d.pinnedEntryId ? (
                    <Link
                      href={mappingHref(d.pinnedEntryId)}
                      className="ml-2 font-sans underline underline-offset-2 opacity-90"
                      data-testid={`link-pinned-dir-${file.basenameLower}-${d.dirPath}`}
                    >
                      pinned ✓
                    </Link>
                  ) : (
                    <Link
                      href={`/admin/qvd-registry?tab=mappings&create=${encodeURIComponent(file.basename)}&dir=${encodeURIComponent(d.dirPath)}`}
                      className="ml-2 font-sans underline underline-offset-2"
                      data-testid={`link-map-dir-${file.basenameLower}-${d.dirPath}`}
                    >
                      Map this origin
                    </Link>
                  )}
                </li>
              ))}
              {file.collision.dirsOmitted > 0 && (
                <li className="opacity-80">+{file.collision.dirsOmitted} more folder{file.collision.dirsOmitted === 1 ? "" : "s"}</li>
              )}
              {file.collision.uploads.map((u) => (
                <li key={u.jobId} data-testid={`collision-upload-${file.basenameLower}-${u.jobId}`}>
                  upload “{u.jobName ?? u.jobId}”
                  {u.tableName ? <> · table <span className="font-mono">{u.tableName}</span></> : null}
                  {u.sha256Prefix ? <> · <span className="font-mono">{u.sha256Prefix}…</span></> : null}
                  {u.isSampleData ? " · sample data" : ""}
                  {u.pinnedEntryId ? (
                    <Link
                      href={mappingHref(u.pinnedEntryId)}
                      className="ml-2 underline underline-offset-2 opacity-90"
                      data-testid={`link-pinned-upload-${file.basenameLower}-${u.jobId}`}
                    >
                      pinned ✓
                    </Link>
                  ) : u.sha256 ? (
                    <Link
                      href={`/admin/qvd-registry?tab=mappings&create=${encodeURIComponent(file.basename)}&sha=${encodeURIComponent(u.sha256)}`}
                      className="ml-2 underline underline-offset-2"
                      data-testid={`link-map-upload-${file.basenameLower}-${u.jobId}`}
                    >
                      Map this origin
                    </Link>
                  ) : null}
                </li>
              ))}
              {file.collision.uploadsOmitted > 0 && (
                <li className="opacity-80">+{file.collision.uploadsOmitted} more upload{file.collision.uploadsOmitted === 1 ? "" : "s"}</li>
              )}
            </ul>
            <p className="mt-1 text-xs text-amber-700/80 dark:text-amber-400/80">
              An admin can dismiss this warning from the registry's Mappings tab if these are the same file.
            </p>
          </div>
        )}
        {file.collision?.dismissed && (
          <p className="mt-1 pl-6 text-xs text-muted-foreground" data-testid={`collision-dismissed-${file.basenameLower}`}>
            Name-collision warning dismissed by an admin
            {file.collision.dismissalNote ? <> — “{file.collision.dismissalNote}”</> : null}.
          </p>
        )}

        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-6 text-xs text-muted-foreground">
          <span data-testid={`text-tables-${file.basenameLower}`}>
            {file.tables.total} QVD table{file.tables.total === 1 ? "" : "s"}
            {file.tables.total > 0 && (
              <>
                {" "}({file.tables.real} real, {file.tables.placeholder} placeholder
                {file.tables.manualReview > 0 ? `, ${file.tables.manualReview} review` : ""})
              </>
            )}
          </span>
          <span>
            {file.consumerJobs} consumer{file.consumerJobs === 1 ? "" : "s"}
          </span>
          <span>
            {file.producerJobs} producer{file.producerJobs === 1 ? "" : "s"}
          </span>
          {file.outcome !== "mapped" && file.tables.placeholder > 0 && (
            <span className="text-chart-4" data-testid={`text-unlock-${file.basenameLower}`}>
              mapping unlocks {file.tables.placeholder} table{file.tables.placeholder === 1 ? "" : "s"} · {file.requeueEligibleJobs} conversion{file.requeueEligibleJobs === 1 ? "" : "s"} would requeue
            </span>
          )}
          {file.registryEntry && (
            <span className="font-mono">
              via {file.registryEntry.filenamePattern} → {file.registryEntry.upstreamKind}
            </span>
          )}
          {file.snapshot && (
            <span>snapshot from {fmtDate(file.snapshot.materializedAt)}</span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
          {file.outcome === "placeholder" && (
            <Button asChild size="sm" variant="outline" data-testid={`link-map-${file.basenameLower}`}>
              <Link href={registryHref(file.basename, file.pendingSuggestion)}>
                <Wrench className="mr-1 h-3 w-3" />
                Map in registry
              </Link>
            </Button>
          )}
          {file.registryEntry && (
            <Button asChild size="sm" variant="ghost" data-testid={`link-registry-${file.basenameLower}`}>
              <Link href={mappingHref(file.registryEntry.id)}>View mapping</Link>
            </Button>
          )}
        </div>

        {open && hasDetail && (
          <div className="mt-3 grid gap-4 border-t pt-3 md:grid-cols-2">
            <div>
              <p className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Factory className="h-3 w-3" />
                Producers (converted apps that STORE this file)
              </p>
              {file.producers.length === 0 ? (
                <p className="text-xs text-muted-foreground" data-testid={`text-no-producers-${file.basenameLower}`}>
                  No converted app writes this file — its producer hasn't been converted yet, or it comes from an external process.
                </p>
              ) : (
                <ul className="space-y-1">
                  {file.producers.map((p) => (
                    <li key={p.jobId} className="flex flex-wrap items-center gap-2 text-xs" data-testid={`producer-${file.basenameLower}-${p.jobId}`}>
                      <span className="font-medium">{p.jobName}</span>
                      <span className="text-muted-foreground">{p.status} · {fmtDate(p.completedAt)}</span>
                      {p.isSampleData && <SampleDataBadge className="text-[10px]" testId={`badge-sample-producer-${p.jobId}`} />}
                    </li>
                  ))}
                  {file.producersOmitted > 0 && (
                    <li className="text-xs text-muted-foreground">+{file.producersOmitted} more</li>
                  )}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <AppWindow className="h-3 w-3" />
                Consumers (conversions that load this file)
              </p>
              {file.consumers.length === 0 ? (
                <p className="text-xs text-muted-foreground">No recorded consumers.</p>
              ) : (
                <ul className="space-y-1">
                  {file.consumers.map((c) => (
                    <li key={c.jobId} className="flex flex-wrap items-center gap-2 text-xs" data-testid={`consumer-${file.basenameLower}-${c.jobId}`}>
                      <span className="font-medium">{c.jobName}</span>
                      <Badge variant="outline" className="text-[10px]">{ORIGIN_LABEL[c.origin] ?? c.origin}</Badge>
                      {c.placeholderTables > 0 ? (
                        <span className="text-chart-4">{c.placeholderTables} placeholder</span>
                      ) : c.realTables > 0 ? (
                        <span className="text-accent">real</span>
                      ) : null}
                      {c.requeueEligible && (
                        <span className="text-muted-foreground">requeues on mapping</span>
                      )}
                      {c.isSampleData && <SampleDataBadge className="text-[10px]" testId={`badge-sample-consumer-${c.jobId}`} />}
                    </li>
                  ))}
                  {file.consumersOmitted > 0 && (
                    <li className="text-xs text-muted-foreground">+{file.consumersOmitted} more</li>
                  )}
                </ul>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function QvdSupplyChain() {
  const [, setLocation] = useLocation();
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState<{ file: string | null; pattern: string | null }>(() => {
    const sp = new URLSearchParams(window.location.search);
    return { file: sp.get("file"), pattern: sp.get("pattern") };
  });

  const params = new URLSearchParams();
  params.set("limit", String(PAGE_SIZE));
  params.set("offset", String(offset));
  if (filters.file) params.set("file", filters.file);
  if (filters.pattern) params.set("pattern", filters.pattern);
  const queryUrl = `/api/qvd-supply-chain?${params.toString()}`;

  const { data, isLoading, error } = useQuery<SupplyChainResponse>({
    queryKey: [queryUrl],
  });

  const coverage = (data as SupplyChainResponse | undefined)?.coverage;
  const queue: QueueItem[] = Array.isArray((data as SupplyChainResponse | undefined)?.queue)
    ? (data as SupplyChainResponse).queue
    : [];
  const files: SupplyFile[] = Array.isArray((data as SupplyChainResponse | undefined)?.files)
    ? (data as SupplyChainResponse).files
    : [];
  const total = Number((data as SupplyChainResponse | undefined)?.total ?? 0);
  const hasFilter = Boolean(filters.file || filters.pattern);

  const clearFilters = () => {
    setFilters({ file: null, pattern: null });
    setOffset(0);
    setLocation("/qvd-supply-chain", { replace: true });
  };

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold" data-testid="text-page-title">
          <Network className="h-6 w-6" />
          QVD Supply Chain
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every QVD file recorded in conversion facts — who produces it, who consumes it, and
          which registry mapping unlocks the most placeholder tables. Counts come from the same
          index the registry requeue scan uses.
        </p>
      </div>

      {hasFilter && (
        <Alert data-testid="banner-filter">
          <AlertTitle className="text-sm">Filtered view</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2 text-sm">
            {filters.file && <span>File: <span className="font-mono">{filters.file}</span></span>}
            {filters.pattern && <span>Pattern: <span className="font-mono">{filters.pattern}</span></span>}
            <Button size="sm" variant="ghost" onClick={clearFilters} data-testid="button-clear-filter">
              <X className="mr-1 h-3 w-3" />
              Show all files
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {error ? (
        <Alert variant="destructive" data-testid="alert-supply-chain-error">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Couldn't load the supply chain</AlertTitle>
          <AlertDescription>{(error as Error).message}</AlertDescription>
        </Alert>
      ) : isLoading ? (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-48" />
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Estate coverage</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold" data-testid="text-coverage-pct">
                  {coverage?.coveragePct == null ? "—" : `${coverage.coveragePct}%`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {coverage?.realTables ?? 0} of {coverage?.qvdTables ?? 0} QVD tables bound to a real source
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">QVD files</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold" data-testid="text-coverage-files">{coverage?.distinctFiles ?? 0}</p>
                <p className="text-xs text-muted-foreground">
                  {coverage?.mappedFiles ?? 0} mapped · {coverage?.snapshotFiles ?? 0} snapshot · {coverage?.placeholderFiles ?? 0} unmapped
                </p>
                {(coverage?.collisionFiles ?? 0) > 0 && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400" data-testid="text-coverage-collisions">
                    <AlertTriangle className="mr-1 inline h-3 w-3" />
                    {coverage!.collisionFiles} possible name collision{coverage!.collisionFiles === 1 ? "" : "s"}
                  </p>
                )}
                {(coverage?.ambiguousFiles ?? 0) > 0 && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400" data-testid="text-coverage-ambiguous">
                    <AlertTriangle className="mr-1 inline h-3 w-3" />
                    {coverage!.ambiguousFiles} ambiguous mapping{coverage!.ambiguousFiles === 1 ? "" : "s"}
                  </p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Placeholder tables</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-chart-4" data-testid="text-coverage-placeholder-tables">
                  {coverage?.placeholderTables ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">unlockable by registry mappings</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Files needing mapping</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold" data-testid="text-coverage-files-with-placeholders">
                  {coverage?.filesWithPlaceholders ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">have ≥1 placeholder table today</p>
              </CardContent>
            </Card>
          </div>

          {queue.length > 0 && (
            <Card data-testid="card-impact-queue">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <AlertTriangle className="h-4 w-4 text-chart-4" />
                  Highest-impact mappings
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {queue.map((q, i) => (
                  <div
                    key={q.basenameLower}
                    className="flex flex-wrap items-center gap-2 rounded-md border p-2"
                    data-testid={`row-queue-${q.basenameLower}`}
                  >
                    <span className="w-6 text-right text-sm font-semibold text-muted-foreground">{i + 1}.</span>
                    <button
                      type="button"
                      className="font-mono text-sm font-medium hover:underline"
                      onClick={() => {
                        setFilters({ file: q.basename, pattern: null });
                        setOffset(0);
                        setLocation(`/qvd-supply-chain?file=${encodeURIComponent(q.basename)}`, { replace: true });
                      }}
                      data-testid={`button-queue-file-${q.basenameLower}`}
                    >
                      {q.basename}
                    </button>
                    <span className="text-xs text-muted-foreground" data-testid={`text-queue-impact-${q.basenameLower}`}>
                      unlocks {q.placeholderTables} placeholder table{q.placeholderTables === 1 ? "" : "s"} across {q.placeholderJobs} conversion{q.placeholderJobs === 1 ? "" : "s"} · {q.requeueEligibleJobs} would requeue
                    </span>
                    {q.pendingSuggestion && (
                      <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400">
                        <Lightbulb className="mr-1 h-3 w-3" />
                        {q.pendingSuggestion.confidence ? `${q.pendingSuggestion.confidence} confidence suggestion` : "Suggestion pending"}
                      </Badge>
                    )}
                    {q.producers.length > 0 && (
                      <span className="text-xs text-muted-foreground">
                        produced by {q.producers.map((p) => p.jobName).join(", ")}
                        {q.producersOmitted > 0 ? ` +${q.producersOmitted}` : ""}
                      </span>
                    )}
                    <span className="flex-1" />
                    <Button asChild size="sm" variant="outline" data-testid={`link-queue-map-${q.basenameLower}`}>
                      <Link href={registryHref(q.basename, q.pendingSuggestion)}>
                        <Wrench className="mr-1 h-3 w-3" />
                        Map
                      </Link>
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">
                Files{total > 0 ? ` (${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total})` : ""}
              </h2>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  data-testid="button-prev-page"
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                  data-testid="button-next-page"
                >
                  Next
                </Button>
              </div>
            </div>

            {files.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground" data-testid="text-supply-chain-empty">
                  {hasFilter
                    ? "No recorded QVD file matches this filter."
                    : "No QVD references recorded yet — convert an app that loads QVD files and its supply chain will appear here."}
                </CardContent>
              </Card>
            ) : (
              files.map((f) => <FileCard key={f.basenameLower} file={f} />)
            )}
          </div>
        </>
      )}
    </div>
  );
}
