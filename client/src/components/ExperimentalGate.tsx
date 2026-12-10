import { Link } from "wouter";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePreferences } from "@/contexts/PreferencesContext";

/**
 * Shown in place of a page when the user navigates to a route that is hidden
 * behind the off-by-default experimental-tools flag (see `routeRegistry.ts`).
 * It never renders blank: it explains why the page is hidden and offers a way
 * to reveal it or return to the core workflow.
 */
export function ExperimentalGate() {
  const { setExperimentalTools } = usePreferences();

  return (
    <div
      className="mx-auto flex max-w-lg flex-col items-center gap-5 rounded-lg border border-border bg-card px-8 py-14 text-center"
      data-testid="experimental-gate"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
        <FlaskConical className="h-7 w-7 text-primary" aria-hidden />
      </div>
      <div className="space-y-2">
        <h1 className="text-xl font-semibold text-foreground" data-testid="text-experimental-title">
          This is an experimental tool
        </h1>
        <p className="text-sm text-muted-foreground">
          To keep VizShift focused and trustworthy, preview and in-progress
          tools are hidden by default. This screen isn't part of the core
          migration workflow yet, and its data may be illustrative rather than
          live.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          onClick={() => setExperimentalTools(true)}
          data-testid="button-enable-experimental"
        >
          Enable experimental tools
        </Button>
        <Button variant="outline" asChild>
          <Link href="/command-center" data-testid="link-back-command-center">
            Back to Command Center
          </Link>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        You can turn experimental tools off again anytime in Settings.
      </p>
    </div>
  );
}
