import { lazy, Suspense, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Search,
  FileText,
  Braces,
  Variable,
  Sparkles,
  FileCode,
  Gauge,
  BarChart3,
  Lock,
  Shield,
  FileOutput,
  GitBranch,
  FileCode2,
  Split,
  Bookmark,
  BellRing,
  Key,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

const SetAnalysisConverter = lazy(() => import("@/pages/SetAnalysisConverter"));
const VariableConverter = lazy(() => import("@/pages/VariableConverter"));
const SmartExpressionTranslation = lazy(() => import("@/pages/SmartExpressionTranslation"));
const AlternateStatesMapper = lazy(() => import("@/pages/AlternateStatesMapper"));
const Expressions = lazy(() => import("@/pages/Expressions"));
const SyntheticKeyDetector = lazy(() => import("@/pages/SyntheticKeyDetector"));
const ScriptAnalyzer = lazy(() => import("@/pages/ScriptAnalyzer"));
const QvdOptimizationAnalyzer = lazy(() => import("@/pages/QvdOptimizationAnalyzer"));
const DbtConversion = lazy(() => import("@/pages/DbtConversion"));
const EtlConverter = lazy(() => import("@/pages/EtlConverter"));
const VisualMapper = lazy(() => import("@/pages/VisualMapper"));
const NPrintingConverter = lazy(() => import("@/pages/NPrintingConverter"));
const BookmarkStoryMigration = lazy(() => import("@/pages/BookmarkStoryMigration"));
const AlertMigrationTool = lazy(() => import("@/pages/AlertMigrationTool"));
const SecurityConverter = lazy(() => import("@/pages/SecurityConverter"));
const QmcSecurityRulesExport = lazy(() => import("@/pages/QmcSecurityRulesExport"));

type Converter = {
  slug: string;
  title: string;
  description: string;
  category: string;
  icon: LucideIcon;
  Comp: React.ComponentType;
};

const CONVERTERS: Converter[] = [
  { slug: "set-analysis", title: "Set Analysis Converter", description: "Translate Qlik set analysis expressions into DAX.", category: "Expressions & Logic", icon: Braces, Comp: SetAnalysisConverter },
  { slug: "variables", title: "Variable Converter", description: "Convert Qlik variables into DAX measures and parameters.", category: "Expressions & Logic", icon: Variable, Comp: VariableConverter },
  { slug: "smart-translation", title: "Smart Translation", description: "AI-assisted expression translation with fidelity notes.", category: "Expressions & Logic", icon: Sparkles, Comp: SmartExpressionTranslation },
  { slug: "alternate-states", title: "Alternate States", description: "Map Qlik alternate states to Power BI patterns.", category: "Expressions & Logic", icon: Split, Comp: AlternateStatesMapper },
  { slug: "expressions", title: "Expression Library", description: "Saved expression translations reference library.", category: "Expressions & Logic", icon: FileCode2, Comp: Expressions },

  { slug: "synthetic-keys", title: "Synthetic Key Detector", description: "Detect synthetic keys in the Qlik data model.", category: "Data & Model", icon: Key, Comp: SyntheticKeyDetector },
  { slug: "script-analyzer", title: "Script Analyzer", description: "Analyze Qlik load scripts for conversion risks.", category: "Data & Model", icon: FileCode, Comp: ScriptAnalyzer },
  { slug: "qvd-optimization", title: "QVD Optimization", description: "Optimize QVD load and storage patterns.", category: "Data & Model", icon: Gauge, Comp: QvdOptimizationAnalyzer },
  { slug: "dbt", title: "ETL / dbt Conversion", description: "Convert Qlik ETL logic into dbt models.", category: "Data & Model", icon: GitBranch, Comp: DbtConversion },
  { slug: "etl", title: "ETL Script Converter", description: "Convert ETL scripts to target transformation code.", category: "Data & Model", icon: FileCode2, Comp: EtlConverter },

  { slug: "visual-mapper", title: "Visual Mapper", description: "Map Qlik chart objects to Power BI visuals.", category: "Visuals & Reporting", icon: BarChart3, Comp: VisualMapper },
  { slug: "nprinting", title: "NPrinting Converter", description: "Convert NPrinting reports to Power BI paginated reports.", category: "Visuals & Reporting", icon: FileOutput, Comp: NPrintingConverter },
  { slug: "bookmark", title: "Bookmark & Story Migration", description: "Migrate bookmarks and stories to Power BI.", category: "Visuals & Reporting", icon: Bookmark, Comp: BookmarkStoryMigration },
  { slug: "alert", title: "Alert Migration", description: "Migrate Qlik alerts to Power BI / Data Activator.", category: "Visuals & Reporting", icon: BellRing, Comp: AlertMigrationTool },

  { slug: "security", title: "Security Converter", description: "Convert Section Access to Power BI row-level security.", category: "Security", icon: Lock, Comp: SecurityConverter },
  { slug: "qmc-security", title: "QMC Security Rules", description: "Export and translate QMC security rules.", category: "Security", icon: Shield, Comp: QmcSecurityRulesExport },
];

const CATEGORY_ORDER = ["Expressions & Logic", "Data & Model", "Visuals & Reporting", "Security"];

function initialTool(): string | null {
  const t = new URLSearchParams(window.location.search).get("tool");
  return CONVERTERS.some((c) => c.slug === t) ? t : null;
}

export default function Converters() {
  const [selected, setSelected] = useState<string | null>(initialTool);
  const [query, setQuery] = useState("");

  const active = CONVERTERS.find((c) => c.slug === selected) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CONVERTERS;
    return CONVERTERS.filter(
      (c) => c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
    );
  }, [query]);

  if (active) {
    const ActiveComp = active.Comp;
    return (
      <div className="space-y-6">
        <Button
          variant="ghost"
          size="sm"
          className="gap-2"
          onClick={() => setSelected(null)}
          data-testid="button-all-converters"
        >
          <ArrowLeft className="h-4 w-4" />
          All converters
        </Button>
        <Suspense
          fallback={
            <div className="space-y-4">
              <Skeleton className="h-8 w-64" />
              <Skeleton className="h-40 w-full" />
            </div>
          }
        >
          <ActiveComp />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Converters"
        description="The full Qlik → Power BI conversion toolbox. Pick a converter to translate a specific pattern, or head to Conversion Reports for full per-job results."
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search converters…"
            className="pl-9"
            data-testid="input-search-converters"
          />
        </div>
        <Button asChild variant="outline" className="gap-2">
          <Link href="/reports" data-testid="link-conversion-reports">
            <FileText className="h-4 w-4" />
            Conversion Reports
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>

      {filtered.length === 0 ? (
        <Card className="flex flex-col items-center justify-center gap-2 p-12 text-center">
          <Wrench className="h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground" data-testid="text-no-converters">
            No converters match “{query}”.
          </p>
        </Card>
      ) : (
        CATEGORY_ORDER.map((category) => {
          const items = filtered.filter((c) => c.category === category);
          if (items.length === 0) return null;
          return (
            <section key={category} className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  {category}
                </h2>
                <Badge variant="secondary">{items.length}</Badge>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((c) => {
                  const Icon = c.icon;
                  return (
                    <Card
                      key={c.slug}
                      onClick={() => setSelected(c.slug)}
                      className="group cursor-pointer p-5 transition-shadow hover-elevate active-elevate-2"
                      data-testid={`card-converter-${c.slug}`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="rounded-md bg-primary/10 p-2 text-primary">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="space-y-1">
                          <h3 className="font-semibold leading-tight">{c.title}</h3>
                          <p className="text-sm text-muted-foreground">{c.description}</p>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
