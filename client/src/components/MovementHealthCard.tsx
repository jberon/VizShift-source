/**
 * Task #508 — movement health at a glance on the Migration Command Center.
 *
 * Renders the server's estate-level movement summary VERBATIM — counts
 * come from the same persisted verdicts the Data Movement page rows show
 * (shared/movementSummary.ts buckets them server-side); this card never
 * re-derives or re-judges. Honesty rules:
 *  - No data (endpoint unavailable / non-admin / smoke mocks) → the card
 *    renders nothing. Never a fabricated zero. (Task #516: non-admin
 *    sessions never even fire the request — the query is gated on the
 *    real session role from /api/auth/me, so no doomed 403 polling.)
 *  - Empty estate → an explicit "untracked" sentence, never an empty
 *    chart or a made-up percentage. Movement deliberately does NOT feed
 *    the overall-progress number anywhere.
 *  - "Not assessed" is shown as unknown — neither healthy nor a problem —
 *    and a failed landing-facts read carries its caveat sentence.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { pollingInterval } from "@/lib/queryClient";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { HardDriveDownload, ArrowRight, AlertTriangle } from "lucide-react";
import {
  type MovementSummary,
  MOVEMENT_SUMMARY_COUNT_LABELS,
  MOVEMENT_VERIFIED_COUNT_HELP,
  MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT,
  MOVEMENT_UNTRACKED_SENTENCE,
  MOVEMENT_SUMMARY_API_PATH,
} from "@shared/movementSummary";

function Stat({
  value,
  label,
  tone,
  testId,
  help,
}: {
  value: number;
  label: string;
  tone?: string;
  testId: string;
  help?: string;
}) {
  return (
    <div className="min-w-[7rem]" title={help} data-testid={testId}>
      <div className={`text-2xl font-semibold ${tone ?? ""}`}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

export function MovementHealthCard() {
  // Task #516 — the endpoint is admin-gated server-side; only ask when the
  // REAL session says admin. Disabled queries are idle (not loading) in
  // TanStack v5, so non-admins fall through to "no data → render nothing".
  const isAdmin = useIsAdmin();
  const { data, isLoading, isError } = useQuery<{ ok: boolean; summary: MovementSummary }>({
    queryKey: [MOVEMENT_SUMMARY_API_PATH],
    refetchInterval: pollingInterval(60000),
    enabled: isAdmin,
  });

  // Summary is object-shaped; smoke harnesses mock every query as `[]`.
  const summary =
    data && typeof data === "object" && !Array.isArray(data) ? data.summary : undefined;

  if (isError) return null;
  if (isLoading) {
    return (
      <Card data-testid="card-movement-health">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDriveDownload className="h-5 w-5" /> Data movement health
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-16 w-full" />
        </CardContent>
      </Card>
    );
  }
  if (!summary?.counts) return null;

  const c = summary.counts;
  const labels = MOVEMENT_SUMMARY_COUNT_LABELS;

  return (
    <Card data-testid="card-movement-health">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <HardDriveDownload className="h-5 w-5" /> Data movement health
            </CardTitle>
            <CardDescription>
              Where each mapped data source stands — from Microsoft-reported run status and
              verified arrivals, the same facts the Data Movement page shows per row.
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/data-movement" data-testid="link-movement-page">
              Open Data Movement <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {c.total === 0 ? (
          <div
            className="flex items-center gap-3 text-sm text-muted-foreground"
            data-testid="movement-health-untracked"
          >
            <HardDriveDownload className="h-4 w-4 shrink-0" />
            <span>{MOVEMENT_UNTRACKED_SENTENCE}</span>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              <Stat
                value={c.verified}
                label={labels.verified}
                tone="text-green-600 dark:text-green-500"
                testId="stat-movement-verified"
                help={MOVEMENT_VERIFIED_COUNT_HELP}
              />
              {/* Stale links straight to the pre-filtered page view. */}
              <Link
                href="/admin/data-movement?freshness=stale"
                className="block rounded-md hover-elevate"
                data-testid="link-movement-stale"
              >
                <Stat
                  value={c.stale}
                  label={labels.stale}
                  tone={c.stale > 0 ? "text-amber-600 dark:text-amber-500" : ""}
                  testId="stat-movement-stale"
                />
              </Link>
              <Stat
                value={c.landedUnverified}
                label={labels.landedUnverified}
                testId="stat-movement-unverified"
              />
              <Stat value={c.notMoved} label={labels.notMoved} testId="stat-movement-not-moved" />
              {c.runFailed > 0 && (
                <Stat
                  value={c.runFailed}
                  label={labels.runFailed}
                  tone="text-destructive"
                  testId="stat-movement-failed"
                />
              )}
              {c.inFlight > 0 && (
                <Stat value={c.inFlight} label={labels.inFlight} testId="stat-movement-in-flight" />
              )}
              {c.otherOutcome > 0 && (
                <Stat
                  value={c.otherOutcome}
                  label={labels.otherOutcome}
                  testId="stat-movement-other"
                />
              )}
              {c.notAssessed > 0 && (
                <Stat
                  value={c.notAssessed}
                  label={labels.notAssessed}
                  testId="stat-movement-not-assessed"
                />
              )}
            </div>
            {summary.landingFactsUnavailable && (
              <p
                className="flex items-start gap-2 text-xs text-muted-foreground"
                data-testid="text-movement-caveat"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                {MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
