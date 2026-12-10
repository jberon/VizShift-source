/**
 * Task #286 — subtle saved/saving indicator for tools that persist per-user
 * state via `useToolStateAutosave`. Renders nothing while idle so pages stay
 * visually quiet until the first save or restore happens.
 */
import { Check, CloudUpload, AlertTriangle, Loader2 } from "lucide-react";
import type { ToolStateStatus } from "@/hooks/use-tool-state";

export function ToolStateSaveIndicator({
  status,
  onRetry,
  onKeepMine,
  onUseServerVersion,
}: {
  status: ToolStateStatus;
  onRetry?: () => void;
  onKeepMine?: () => void;
  onUseServerVersion?: () => void;
}) {
  if (status === "idle") return null;

  if (status === "loading") {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
        data-testid="status-tool-state"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        Loading saved work…
      </span>
    );
  }

  if (status === "saving" || status === "dirty") {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
        data-testid="status-tool-state"
      >
        <CloudUpload className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
        {status === "dirty" ? "Unsaved changes" : "Saving…"}
      </span>
    );
  }

  if (status === "error") {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-500"
        data-testid="status-tool-state"
      >
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Couldn&apos;t save — changes saved for recovery
        {onRetry && (
          <button type="button" className="underline" onClick={onRetry}>
            Retry save
          </button>
        )}
      </span>
    );
  }

  if (status === "conflict") {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-500"
        data-testid="status-tool-state"
        role="status"
      >
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Saved work changed elsewhere.
        {onKeepMine && <button type="button" className="underline" onClick={onKeepMine}>Keep my changes</button>}
        {onUseServerVersion && <button type="button" className="underline" onClick={onUseServerVersion}>Use server version</button>}
      </span>
    );
  }

  // "saved", "restored", or "recovered"
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
      data-testid="status-tool-state"
    >
      <Check className="h-3.5 w-3.5 text-green-600 dark:text-green-500" aria-hidden="true" />
      {status === "restored"
        ? "Restored your saved work"
        : status === "recovered"
          ? "Recovered unsaved work"
          : "Saved"}
    </span>
  );
}
