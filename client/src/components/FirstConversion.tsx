import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { FileUp, FlaskConical, ArrowRight, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiRequest, getQueryFn, type ApiError } from "@/lib/queryClient";
import { useDesktopStatus } from "@/hooks/useDesktopStatus";
import { clearLastSubmittedJob, readLastSubmittedJob, writeLastSubmittedJob } from "@/lib/lastSubmittedJob";
import { useDemoMode } from "@/contexts/DemoModeContext";

type Job = { id: string };
type SeedJob = { id: string; name: string; status: string; progress?: number | null };
type SeedResult = { alreadySeeded: boolean; jobs: SeedJob[] };
type SeedStatus = { jobs?: SeedJob[] };
type Me = { id?: string; email?: string; username?: string; role?: string; authBypassed?: boolean } | null;

function identityFor(me: Me | undefined): string | null {
  return me?.id ?? me?.email ?? me?.username ?? null;
}

async function listJobs(signal: AbortSignal): Promise<Job[] | null> {
  const response = await fetch("/api/jobs", { credentials: "include", signal });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Couldn't determine whether this workspace has conversions.");
  return (await response.json()) as Job[];
}

export function FirstConversion() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { refresh: refreshDemoMode } = useDemoMode();
  const [awaitingSampleJob, setAwaitingSampleJob] = useState(false);
  const [samplePollAttempts, setSamplePollAttempts] = useState(0);
  const [sampleWaitError, setSampleWaitError] = useState<string | null>(null);
  const { data: desktop } = useDesktopStatus(true);
  const { data: me } = useQuery<Me>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 60_000,
    retry: false,
  });
  const identity = identityFor(me);
  const privateReady = desktop?.ready === true && Boolean(identity);
  const jobsQuery = useQuery<Job[] | null>({
    queryKey: ["/api/jobs", "first-conversion", desktop?.workspaceId ?? "none", identity ?? "anonymous"],
    enabled: privateReady,
    retry: false,
    queryFn: ({ signal }) => listJobs(signal),
  });
  const hasJobs = Array.isArray(jobsQuery.data) && jobsQuery.data.length > 0;
  const persistedJobId = useMemo(
    () => desktop?.workspaceId && identity ? readLastSubmittedJob(desktop.workspaceId, identity) : null,
    [desktop?.workspaceId, identity],
  );
  const rememberedJob = useQuery<Job | null>({
    queryKey: ["/api/jobs", "resume", desktop?.workspaceId ?? "none", identity ?? "anonymous", persistedJobId ?? "none"],
    enabled: Boolean(privateReady && persistedJobId),
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/jobs/${encodeURIComponent(persistedJobId!)}`, { credentials: "include", signal });
      if (response.status === 401 || response.status === 403 || response.status === 404) return null;
      if (!response.ok) {
        const error = new Error("We couldn't check your last conversion.") as ApiError;
        error.status = response.status;
        throw error;
      }
      return (await response.json()) as Job;
    },
  });
  useEffect(() => {
    if (rememberedJob.data === null && persistedJobId && desktop?.workspaceId && identity) {
      clearLastSubmittedJob(desktop.workspaceId, identity);
    }
  }, [rememberedJob.data, persistedJobId, desktop?.workspaceId, identity]);

  const { data: seedStatus, dataUpdatedAt: seedStatusUpdatedAt } = useQuery<SeedStatus>({
    queryKey: ["/api/seed/status", desktop?.workspaceId ?? "none", identity ?? "anonymous"],
    enabled: awaitingSampleJob,
    retry: false,
    refetchInterval: awaitingSampleJob && samplePollAttempts < 5 ? 2_000 : false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/seed/status", { credentials: "include", signal });
      if (!response.ok) {
        const error = new Error(`Couldn't check sample conversion (${response.status}).`) as ApiError;
        error.status = response.status;
        throw error;
      }
      return (await response.json()) as SeedStatus;
    },
  });
  const seedStatusJobId = seedStatus?.jobs?.[0]?.id;
  const isAdmin = me?.role === "admin" || me?.authBypassed === true;
  const openSampleJob = useCallback(async (jobId: string) => {
    if (desktop?.workspaceId && identity) {
      writeLastSubmittedJob(desktop.workspaceId, identity, jobId);
      // Refresh the sample-data labeling and conversion queries before routing.
      await refreshDemoMode();
      await queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      navigate(`/queue?highlight=${encodeURIComponent(jobId)}`);
    }
  }, [desktop?.workspaceId, identity, navigate, queryClient, refreshDemoMode]);
  const startSample = async (result: SeedResult) => {
    const jobId = result.jobs[0]?.id;
    if (jobId) {
      await openSampleJob(jobId);
      return;
    }
    setSamplePollAttempts(0);
    setSampleWaitError(null);
    setAwaitingSampleJob(true);
  };
  useEffect(() => {
    const jobId = seedStatusJobId;
    if (awaitingSampleJob && jobId && desktop?.workspaceId && identity) {
      setAwaitingSampleJob(false);
      void openSampleJob(jobId);
    } else if (awaitingSampleJob && seedStatus && !jobId) {
      setSamplePollAttempts((attempts) => attempts + 1);
    }
  }, [awaitingSampleJob, seedStatusUpdatedAt, seedStatusJobId, desktop?.workspaceId, identity, openSampleJob]);
  useEffect(() => {
    if (awaitingSampleJob && samplePollAttempts >= 5) {
      setAwaitingSampleJob(false);
      setSampleWaitError("Sample started, but no conversion job was returned. Check Settings → Sample data or try again.");
    }
  }, [awaitingSampleJob, samplePollAttempts]);
  const seed = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/seed");
      return (await response.json()) as SeedResult;
    },
    onSuccess: startSample,
  });

  // This is deliberately absent from public/shared deployments and from a
  // workspace with real history; it is not a replacement for the product tour.
  if (!privateReady || jobsQuery.isLoading || jobsQuery.isError || !Array.isArray(jobsQuery.data)) return null;

  if (hasJobs) {
    if (!rememberedJob.data?.id && !rememberedJob.isError) return null;
    return (
      <div className="flex justify-end" data-testid="returning-conversion">
        {rememberedJob.isError ? (
          <Button variant="ghost" size="sm" onClick={() => rememberedJob.refetch()} data-testid="button-retry-last-conversion">Retry last conversion check</Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => navigate(`/queue?highlight=${encodeURIComponent(rememberedJob.data!.id)}`)} data-testid="button-return-last-conversion">
            Resume last conversion <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        )}
      </div>
    );
  }

  return (
    <Card className="border-primary/25 bg-gradient-to-r from-primary/10 via-background to-background" data-testid="first-conversion">
      <CardHeader className="pb-3">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Your first conversion</p>
        <CardTitle className="text-xl">Start with one app, not a setup project.</CardTitle>
        <CardDescription>Choose a real Qlik file, or let VizShift run its clearly labelled synthetic sample through the same pipeline.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Link href="/upload" className="inline-flex h-10 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 sm:w-auto" data-testid="button-first-conversion-upload">
          <FileUp className="mr-2 h-4 w-4" /> Upload a Qlik file
        </Link>
        <Button variant="outline" onClick={() => seed.mutate()} disabled={!isAdmin || seed.isPending || awaitingSampleJob} className="w-full sm:w-auto" data-testid="button-first-conversion-sample">
          {seed.isPending || awaitingSampleJob ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-2 h-4 w-4" />}
          Try synthetic sample
        </Button>
        {!isAdmin && <p className="text-xs text-muted-foreground">Synthetic samples are available to workspace administrators.</p>}
        {seed.isError && <p className="text-sm text-destructive">{seed.error.message}</p>}
        {sampleWaitError && <p className="text-sm text-destructive">{sampleWaitError}</p>}
        <Link href="/settings#local-backups" className="text-xs text-muted-foreground underline underline-offset-2 sm:ml-auto">Backups in Settings</Link>
      </CardContent>
    </Card>
  );
}