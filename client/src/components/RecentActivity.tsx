import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Upload,
  CheckCircle2,
  ShieldCheck,
  XCircle,
  Clock,
  ArrowRight,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ConversionJob } from "@shared/schema";
import { formatDistanceToNow } from "date-fns";
import { Link } from "wouter";

interface RecentActivityProps {
  jobs: ConversionJob[];
  isLoading: boolean;
}

const statusIcons = {
  pending: Clock,
  claimed: Loader2,
  parsing: Loader2,
  converting: Loader2,
  generating: Loader2,
  completed: CheckCircle2,
  completed_unverified: ShieldCheck,
  failed: XCircle,
};

const statusColors = {
  pending: "text-muted-foreground",
  claimed: "text-muted-foreground animate-spin",
  parsing: "text-chart-4 animate-spin",
  converting: "text-primary animate-spin",
  generating: "text-chart-3 animate-spin",
  completed: "text-accent",
  completed_unverified: "text-amber-500",
  failed: "text-destructive",
};

export function RecentActivity({ jobs, isLoading }: RecentActivityProps) {
  const recentJobs = jobs.slice(0, 5);

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Recent Activity</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (recentJobs.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Recent Activity</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center justify-center py-8 text-center">
          <Upload className="mb-2 h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No recent activity</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3 gap-4">
        <CardTitle className="text-lg">Recent Activity</CardTitle>
        <Link
          href="/queue"
          className="text-sm text-primary hover:underline flex items-center gap-1"
          data-testid="link-view-all"
        >
          View all
          <ArrowRight className="h-3 w-3" />
        </Link>
      </CardHeader>
      <CardContent className="p-0">
        <ScrollArea className="h-[280px]">
          <div className="space-y-1 px-4 pb-4">
            {recentJobs.map((job) => {
              const StatusIcon = statusIcons[job.status];
              return (
                <div
                  key={job.id}
                  className="flex items-center gap-3 rounded-md p-3 hover-elevate"
                  data-testid={`activity-${job.id}`}
                >
                  <StatusIcon
                    className={cn("h-5 w-5 shrink-0", statusColors[job.status])}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-sm font-medium">{job.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(job.createdAt), {
                        addSuffix: true,
                      })}
                    </p>
                  </div>
                  <Badge
                    variant={job.status === "completed" ? "default" : "outline"}
                    className="shrink-0 text-xs"
                  >
                    {job.status}
                  </Badge>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
