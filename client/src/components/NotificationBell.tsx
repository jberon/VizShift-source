import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Bell, CheckCircle2, XCircle, FileText, Clock, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { pollingInterval } from "@/lib/queryClient";
import { useIsAdmin } from "@/hooks/use-is-admin";
import type { ConversionJob } from "@shared/schema";
import { MOVEMENT_SUMMARY_API_PATH, type MovementSummary } from "@shared/movementSummary";

export function NotificationBell() {
  const [isOpen, setIsOpen] = useState(false);
  const [lastSeenCount, setLastSeenCount] = useState(0);

  const { data: jobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
    refetchInterval: pollingInterval(5000),
  });

  const recentNotifications = (jobs || [])
    .filter((job) => job.status === "completed" || job.status === "failed")
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 10);

  // Task #508 — movement attention items straight from the server's
  // summary (persisted verdicts, capped lists, single-sourced sentences).
  // No data (endpoint unavailable / non-admin / smoke mocks) → no items.
  // Task #516 — admin-gated endpoint: only poll when the real session says
  // admin, so non-admin browsers fire zero doomed 403 requests.
  const isAdmin = useIsAdmin();
  const { data: movementData } = useQuery<{ ok: boolean; summary: MovementSummary }>({
    queryKey: [MOVEMENT_SUMMARY_API_PATH],
    refetchInterval: pollingInterval(60000),
    enabled: isAdmin,
  });
  const movementAttention =
    movementData && typeof movementData === "object" && !Array.isArray(movementData)
      ? movementData.summary?.attention
      : undefined;
  const movementItems: Array<{
    kind: "stale" | "run_failed";
    id: string;
    filenamePattern: string;
    note: string;
  }> = [
    ...(movementAttention?.stale ?? []).map((i) => ({ kind: "stale" as const, ...i })),
    ...(movementAttention?.runFailed ?? []).map((i) => ({ kind: "run_failed" as const, ...i })),
  ];

  const totalCount = recentNotifications.length + movementItems.length;
  const newCount = Math.max(0, totalCount - lastSeenCount);
  const hasNewNotifications = newCount > 0 && !isOpen;

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (open) {
      setLastSeenCount(totalCount);
    }
  };

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button 
          variant="ghost" 
          size="icon" 
          className="relative min-h-[44px] min-w-[44px]"
          data-testid="button-notifications"
        >
          <Bell className="h-5 w-5" />
          {hasNewNotifications && (
            <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] text-destructive-foreground font-medium">
              {newCount > 9 ? "9+" : newCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end">
        <div className="border-b p-3">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold">Notifications</h4>
            {totalCount > 0 && (
              <Badge variant="secondary" className="text-xs">
                {totalCount}
              </Badge>
            )}
          </div>
        </div>
        <ScrollArea className="h-[300px]">
          {totalCount === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <Bell className="mb-2 h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">No notifications yet</p>
            </div>
          ) : (
            <div className="divide-y">
              {/* Task #508 — standing movement attention first: stale
                  landings and failed runs, each carrying the server's
                  single-sourced sentence verbatim (clamped visually only). */}
              {movementItems.map((item) => (
                <Link
                  key={`movement-${item.kind}-${item.id}`}
                  href={
                    item.kind === "stale"
                      ? "/admin/data-movement?freshness=stale"
                      : "/admin/data-movement"
                  }
                  onClick={() => setIsOpen(false)}
                >
                  <div
                    className="flex items-start gap-3 p-3 hover:bg-muted/50 transition-colors"
                    data-testid={`notification-movement-${item.id}`}
                  >
                    <div
                      className={cn(
                        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        item.kind === "stale"
                          ? "bg-amber-500/10 text-amber-600 dark:text-amber-500"
                          : "bg-destructive/10 text-destructive"
                      )}
                    >
                      {item.kind === "stale" ? (
                        <AlertTriangle className="h-4 w-4" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{item.filenamePattern}</p>
                      <p className="text-xs text-muted-foreground line-clamp-2">{item.note}</p>
                    </div>
                  </div>
                </Link>
              ))}
              {recentNotifications.map((job) => (
                <div
                  key={job.id}
                  className="flex items-start gap-3 p-3 hover:bg-muted/50 transition-colors"
                  data-testid={`notification-${job.id}`}
                >
                  <div
                    className={cn(
                      "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                      job.status === "completed"
                        ? "bg-accent/10 text-accent"
                        : "bg-destructive/10 text-destructive"
                    )}
                  >
                    {job.status === "completed" ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium truncate">{job.name}</p>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {job.status === "completed"
                        ? "Conversion completed successfully"
                        : `Failed: ${job.errorMessage || "Unknown error"}`}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDistanceToNow(new Date(job.updatedAt), {
                        addSuffix: true,
                      })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
