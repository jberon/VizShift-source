import { useLocation } from "wouter";
import { Lightbulb } from "lucide-react";
import { isRoadmapPreview } from "@/lib/roadmapPages";
import { usePreferences } from "@/contexts/PreferencesContext";

export function RoadmapNotice() {
  const [location] = useLocation();
  const { experimentalTools } = usePreferences();
  // When experimental tools are disabled these pages are replaced by the
  // ExperimentalGate, so the preview banner is only relevant when they are on.
  if (!experimentalTools) return null;
  if (!isRoadmapPreview(location)) return null;

  return (
    <div
      role="status"
      data-testid="banner-roadmap-preview"
      className="mb-4 flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <span className="font-semibold">Roadmap Preview.</span>{" "}
        This page illustrates a planned capability. The interface is interactive,
        but it is not yet wired to the live conversion engine and shown values
        are illustrative. Production-ready features are listed in{" "}
        <a
          href="/documentation?section=automation-scope"
          className="underline underline-offset-2 hover:text-amber-700 dark:hover:text-amber-100"
          data-testid="link-roadmap-to-docs"
        >
          Documentation → Automation Scope
        </a>
        .
      </div>
    </div>
  );
}
