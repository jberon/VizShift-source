/**
 * Task #77 — Approval timeline view.
 *
 * Renders the four-stage approval workflow for a conversion job. Pulls
 * the history from `GET /api/conversions/:id/approvals` and overlays the
 * current state (read from the parent component's job query so a
 * pending mutation rerender stays consistent).
 */
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  CheckCircle2,
  Circle,
  XCircle,
  Send,
  Eye,
  ShieldCheck,
} from "lucide-react";
import type { ApprovalState, ConversionApproval } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface ApprovalTimelineProps {
  jobId: string;
  currentState: ApprovalState;
}

const STAGES: { state: ApprovalState; label: string; Icon: typeof Circle }[] = [
  { state: "draft", label: "Draft", Icon: Circle },
  { state: "submitted", label: "Submitted", Icon: Send },
  { state: "reviewed", label: "Reviewed", Icon: Eye },
  { state: "approved", label: "Approved", Icon: ShieldCheck },
];

const STAGE_INDEX: Record<ApprovalState, number> = {
  draft: 0,
  submitted: 1,
  reviewed: 2,
  approved: 3,
  rejected: -1,
};

export function ApprovalTimeline({ jobId, currentState }: ApprovalTimelineProps) {
  const { data, isLoading } = useQuery<{ jobId: string; history: ConversionApproval[] }>({
    queryKey: ["/api/conversions", jobId, "approvals"],
  });

  const reached = STAGE_INDEX[currentState];
  const isRejected = currentState === "rejected";

  return (
    <Card data-testid="card-approval-timeline">
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-base">
          <span>Approval workflow</span>
          <Badge
            variant={isRejected ? "destructive" : "default"}
            data-testid="badge-approval-state"
          >
            {currentState}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          {STAGES.map((stage, idx) => {
            const isReached = !isRejected && idx <= reached;
            const isCurrent = !isRejected && idx === reached;
            const Icon = isRejected && idx > 0 ? XCircle : stage.Icon;
            return (
              <div
                key={stage.state}
                className="flex flex-1 flex-col items-center gap-2"
                data-testid={`stage-${stage.state}`}
              >
                <div
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full border-2",
                    isReached
                      ? "border-chart-3 bg-chart-3/10 text-chart-3"
                      : "border-muted bg-muted/30 text-muted-foreground",
                    isCurrent && "ring-2 ring-chart-3 ring-offset-2 ring-offset-background",
                    isRejected && idx > 0 && "border-destructive bg-destructive/10 text-destructive",
                  )}
                >
                  {isReached ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Icon className="h-4 w-4" />
                  )}
                </div>
                <span className="text-xs text-muted-foreground">{stage.label}</span>
              </div>
            );
          })}
        </div>

        <div className="space-y-2 border-t pt-4">
          <h4 className="text-sm font-medium">History</h4>
          {isLoading && <Skeleton className="h-16 w-full" />}
          {!isLoading && (!data?.history || data.history.length === 0) && (
            <p className="text-sm text-muted-foreground" data-testid="text-no-history">
              No transitions yet — job is in draft.
            </p>
          )}
          {!isLoading &&
            data?.history?.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start justify-between gap-2 rounded-md border bg-muted/30 p-2 text-sm"
                data-testid={`history-${entry.id}`}
              >
                <div className="flex-1">
                  <div className="font-medium">
                    {entry.fromState} → {entry.toState}
                  </div>
                  {entry.actorUsername && (
                    <div className="text-xs text-muted-foreground">
                      by {entry.actorUsername}
                    </div>
                  )}
                  {entry.reason && (
                    <div className="mt-1 text-xs italic text-muted-foreground">
                      “{entry.reason}”
                    </div>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {format(new Date(entry.createdAt), "MMM d, HH:mm")}
                </div>
              </div>
            ))}
        </div>
      </CardContent>
    </Card>
  );
}
