import { useQuery } from "@tanstack/react-query";
import { type ApiError } from "@/lib/queryClient";

export interface DesktopStatus {
  app: "vizshift";
  protocolVersion: 1;
  instanceId: string;
  workspaceId: string;
  version: string;
  revision: string | null;
  ready: boolean;
  paths: { data: string; storage: string; backups: string };
  privacy: {
    localOnly: true;
    aiConfigured: boolean;
    externalConnectionsPossible: boolean;
  };
}

/** Opt-in desktop probe. Public and shared deployments never poll this endpoint. */
export function useDesktopStatus(enabled = false) {
  return useQuery<DesktopStatus | null>({
    queryKey: ["/api/desktop/status"],
    enabled,
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/desktop/status", { credentials: "include", signal });
      if (res.status === 404) return null;
      if (!res.ok) {
        const error = new Error(`Desktop status unavailable (${res.status})`) as ApiError;
        error.status = res.status;
        throw error;
      }
      return (await res.json()) as DesktopStatus;
    },
  });
}