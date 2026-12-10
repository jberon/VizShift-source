import { lazy, Suspense } from "react";
import { useLocation, useSearch } from "wouter";
import { FileText, Gauge, BarChart2, TrendingUp, ShieldCheck, type LucideIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useUserRole } from "@/contexts/UserRoleContext";

const Reports = lazy(() => import("@/pages/Reports"));
const FidelityEstate = lazy(() => import("@/pages/FidelityEstate"));
const ConversionMetrics = lazy(() => import("@/pages/ConversionMetrics"));
const Adoption = lazy(() => import("@/pages/Adoption"));
const Executive = lazy(() => import("@/pages/Executive"));

type InsightView = {
  slug: string;
  title: string;
  icon: LucideIcon;
  Comp: React.ComponentType;
};

// One home for every "how is the migration doing?" surface. Each tab renders the
// existing full page (with its own header + internal tabs) — zero content loss,
// just one front door instead of four scattered routes.
const VIEWS: InsightView[] = [
  { slug: "reports", title: "Conversion Reports", icon: FileText, Comp: Reports },
  { slug: "fidelity", title: "Fidelity Report", icon: ShieldCheck, Comp: FidelityEstate },
  { slug: "metrics", title: "Conversion Metrics", icon: Gauge, Comp: ConversionMetrics },
  { slug: "adoption", title: "Adoption & Usage", icon: BarChart2, Comp: Adoption },
  { slug: "executive", title: "Executive", icon: TrendingUp, Comp: Executive },
];

export default function Insights() {
  // Derive the active view straight from the URL (via wouter's reactive
  // useSearch) rather than one-shot state, so navigating to /insights?view=X
  // while already mounted — e.g. a sidebar link or an inbound redirect —
  // switches the tab instead of silently no-op'ing.
  const search = useSearch();
  const [, navigate] = useLocation();
  const { canViewExecutive } = useUserRole();
  const visibleViews = canViewExecutive
    ? VIEWS
    : VIEWS.filter((view) => view.slug !== "executive");
  const viewParam = new URLSearchParams(search).get("view");
  const active = visibleViews.find((v) => v.slug === viewParam) ?? visibleViews[0];

  function selectView(slug: string) {
    // Keep the URL deep-linkable and drop any stale child ?tab= param so the
    // freshly-mounted child page falls back to its own default tab. `replace`
    // avoids stacking a history entry per tab click.
    navigate(`/insights?view=${slug}`, { replace: true });
  }

  return (
    <div className="space-y-4" data-testid="page-insights">
      <div
        role="tablist"
        aria-label="Insights views"
        className="flex flex-wrap items-center gap-1 border-b border-border pb-2"
      >
        {visibleViews.map((v) => {
          const isActive = v.slug === active.slug;
          return (
            <button
              key={v.slug}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => selectView(v.slug)}
              data-testid={`tab-insights-${v.slug}`}
              className={cn(
                "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors hover-elevate",
                isActive ? "bg-primary/10 text-primary" : "text-muted-foreground",
              )}
            >
              <v.icon className="h-4 w-4" />
              <span>{v.title}</span>
            </button>
          );
        })}
      </div>

      <Suspense
        fallback={
          <div className="space-y-3" data-testid="loading-insights">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-64 w-full" />
          </div>
        }
      >
        <active.Comp key={active.slug} />
      </Suspense>
    </div>
  );
}
