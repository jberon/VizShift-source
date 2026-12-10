import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Save, RotateCcw } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface DefaultsResponse {
  configured: boolean;
  policy: { historyYears: number; incrementalDays: number };
  updatedAt: string | null;
  updatedBy: string | null;
}

const QK = ["/api/admin/incremental-refresh-defaults"] as const;

export default function IncrementalRefreshAdmin() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<DefaultsResponse>({ queryKey: QK });

  const [historyYears, setHistoryYears] = useState(5);
  const [incrementalDays, setIncrementalDays] = useState(30);

  useEffect(() => {
    if (!data) return;
    setHistoryYears(data.policy.historyYears);
    setIncrementalDays(data.policy.incrementalDays);
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      const r = await apiRequest("PUT", "/api/admin/incremental-refresh-defaults", {
        historyYears,
        incrementalDays,
      });
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK });
      toast({ title: "Defaults saved" });
    },
    onError: (e: Error) =>
      toast({ title: "Save failed", description: e.message, variant: "destructive" }),
  });

  const reset = useMutation({
    mutationFn: async () => {
      const r = await apiRequest("DELETE", "/api/admin/incremental-refresh-defaults");
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK });
      toast({ title: "Defaults reset to platform default (5y / 30d)" });
    },
    onError: (e: Error) =>
      toast({ title: "Reset failed", description: e.message, variant: "destructive" }),
  });

  if (isLoading) {
    return <Skeleton className="m-6 h-64" data-testid="skeleton-incremental-refresh-admin" />;
  }

  return (
    <div className="container mx-auto max-w-2xl py-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle data-testid="title-incremental-refresh-admin">
                Incremental Refresh Defaults
              </CardTitle>
              <CardDescription>
                Per-org default <code>historyYears</code> / <code>incrementalDays</code> applied to
                every detected incremental-refresh candidate. Analysts can override per-table on the
                conversion report.
              </CardDescription>
            </div>
            <Badge variant={data?.configured ? "default" : "outline"} data-testid="badge-incremental-status">
              {data?.configured ? "Custom" : "Platform default"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="historyYears">History (years)</Label>
              <Input
                id="historyYears"
                data-testid="input-admin-history-years"
                type="number"
                min={1}
                max={50}
                value={historyYears}
                onChange={(e) => setHistoryYears(Number(e.target.value) || 1)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="incrementalDays">Incremental window (days)</Label>
              <Input
                id="incrementalDays"
                data-testid="input-admin-incremental-days"
                type="number"
                min={1}
                max={3650}
                value={incrementalDays}
                onChange={(e) => setIncrementalDays(Number(e.target.value) || 1)}
              />
            </div>
          </div>
          {data?.updatedAt && (
            <p className="text-xs text-muted-foreground" data-testid="text-incremental-updated">
              Last updated {new Date(data.updatedAt).toLocaleString()}
              {data.updatedBy ? ` by ${data.updatedBy}` : ""}.
            </p>
          )}
        </CardContent>
        <CardFooter className="flex justify-between gap-2">
          <Button
            variant="outline"
            onClick={() => reset.mutate()}
            disabled={reset.isPending || !data?.configured}
            data-testid="button-incremental-reset"
          >
            <RotateCcw className="mr-1 h-4 w-4" />
            Reset to platform default
          </Button>
          <Button
            onClick={() => save.mutate()}
            disabled={save.isPending}
            data-testid="button-incremental-save"
          >
            <Save className="mr-1 h-4 w-4" />
            Save
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
