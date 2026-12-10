import {
  LayoutDashboard,
  Upload,
  ListTodo,
  Wrench,
  CheckSquare,
  Rocket,
  LineChart,
  TrendingUp,
  AlertTriangle,
  ClipboardList,
  Network,
  Database,
  GitBranch,
  Calendar,
  BookOpen,
  History,
  Server,
  Settings,
  ClipboardCheck,
  Shield,
  HardDrive,
  Warehouse,
  Bot,
  Library,
  Plug,
  Users,
  Cable,
  ArrowRightLeft,
  Target,
} from "lucide-react";

/**
 * Single source of truth for the application's navigable surface.
 *
 * Every navigation consumer — the sidebar (`AppSidebar`), the command palette
 * (`CommandPalette`), the route guard in `App.tsx`, the roadmap-preview banner
 * (`roadmapPages.ts`), and the nav-crawl test — derives from THIS file. Do not
 * hand-roll a parallel list of routes anywhere else.
 *
 * Route classification:
 *  - CORE_NAV        — fully-functional screens shown in the default sidebar.
 *  - REFERENCE_GUIDES— static reference/guide pages, reachable via Documentation
 *                      and the command palette (never the sidebar).
 *  - SPECIAL_PATHS   — framework / landing / setup routes, always reachable.
 *  - REDIRECTS       — legacy paths that forward into consolidated destinations.
 *  - EXPERIMENTAL_PATHS — preview / in-progress screens HIDDEN by default and
 *                      revealed only when the user enables experimental tools.
 *
 * Nothing is deleted: gating is reversible via the experimental-tools flag.
 */

export interface NavItem {
  title: string;
  url: string;
  icon: React.ElementType;
  /** optional search synonyms for the palette / sidebar search */
  keywords?: string[];
  /**
   * Task #517 — destination is usable only by administrators (its queries
   * are admin-gated server-side and 403 for everyone else). Nav surfaces
   * hide these unless the REAL session role (GET /api/auth/me via
   * use-is-admin — never the cosmetic localStorage role switcher) says
   * admin, and App.tsx shows an honest access wall on direct navigation.
   * UX + 403-noise reduction only; requireMinRole on the server remains
   * the security boundary.
   */
  adminOnly?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Curated, fully-functional default navigation, grouped for the sidebar. */
export const CORE_NAV: NavGroup[] = [
  {
    label: "Migrate",
    items: [
      { title: "Command Center", url: "/command-center", icon: LayoutDashboard, keywords: ["home", "overview", "dashboard", "start"] },
      { title: "Upload Files", url: "/upload", icon: Upload, keywords: ["import", "qvd", "qvw", "qvf", "add"] },
      { title: "Conversion Queue", url: "/queue", icon: ListTodo, keywords: ["jobs", "status", "pending", "batch"] },
      { title: "Pilot Coverage", url: "/pilot-coverage", icon: Target, keywords: ["pilot", "scenarios", "coverage", "recommend", "plan", "wave"] },
      { title: "Converters", url: "/converters", icon: Wrench, keywords: ["dax", "expression", "script", "set analysis", "workbench"] },
      { title: "Validation", url: "/validation", icon: CheckSquare, keywords: ["verify", "data validation", "checks", "quality"] },
      { title: "Power BI Deployment", url: "/pbi-deployment", icon: Rocket, keywords: ["publish", "deploy", "workspace", "pbix"] },
    ],
  },
  {
    label: "Analyze",
    items: [
      { title: "Insights", url: "/insights", icon: LineChart, keywords: ["reports", "metrics", "adoption", "executive", "fidelity"] },
      { title: "ROI", url: "/roi", icon: TrendingUp, keywords: ["cost", "savings", "value", "roi"] },
      { title: "Risk", url: "/risk", icon: AlertTriangle, keywords: ["risk", "scoring", "predictive"] },
      { title: "Readiness", url: "/readiness", icon: ClipboardList, keywords: ["assessment", "production readiness", "checklist"] },
      { title: "Dependencies", url: "/dependencies", icon: Network, keywords: ["dependency", "graph", "relationships"] },
      { title: "Data Sources", url: "/data-sources", icon: Database, keywords: ["sources", "connections", "databases"] },
      { title: "QVD Supply Chain", url: "/qvd-supply-chain", icon: Network, keywords: ["qvd", "supply chain", "producers", "consumers", "placeholder", "mapping"] },
      { title: "Lineage", url: "/lineage", icon: GitBranch, keywords: ["lineage", "data flow", "dbt"] },
      { title: "Planning", url: "/planning", icon: Calendar, keywords: ["roadmap", "timeline", "playbooks", "engagement"] },
    ],
  },
  {
    label: "Platform",
    items: [
      { title: "Documentation", url: "/documentation", icon: BookOpen, keywords: ["docs", "help", "guide", "reference"] },
      { title: "Audit Logs", url: "/audit", icon: History, keywords: ["audit", "logs", "activity", "compliance"] },
      { title: "Worker Health", url: "/workers", icon: Server, keywords: ["workers", "health", "queue", "processing"] },
      { title: "Settings", url: "/settings", icon: Settings, keywords: ["settings", "preferences", "config", "version", "health"] },
    ],
  },
  {
    label: "Admin",
    items: [
      { title: "Go-Live Cockpit", url: "/go-live", icon: ClipboardCheck, keywords: ["go-live", "readiness", "cockpit", "operator", "checklist", "cutover", "attestation"] },
      { title: "Data Connections", url: "/admin/data-connections", icon: Cable, keywords: ["connections", "sweep", "verified", "gateway", "evidence", "probe", "readiness", "registry"], adminOnly: true },
      { title: "Data Movement", url: "/admin/data-movement", icon: ArrowRightLeft, keywords: ["movement", "fabric", "copy job", "lakehouse", "move data", "pipeline", "ingest"], adminOnly: true },
      { title: "PHI Policy", url: "/admin/phi-policy", icon: Shield, keywords: ["phi", "policy", "security", "classifier", "governance"], adminOnly: true },
      { title: "Users & Invitations", url: "/admin/users", icon: Users, keywords: ["users", "invitations", "invite", "accounts", "onboarding", "access"], adminOnly: true },
    ],
  },
];

/** Flattened core nav items (convenience for the palette + search). */
export const CORE_NAV_ITEMS: NavItem[] = CORE_NAV.flatMap((g) => g.items);

/** Static reference/guide pages — reachable via Documentation + palette only. */
export const REFERENCE_GUIDES: NavItem[] = [
  { title: "Gateway Configuration", url: "/gateway-configuration", icon: Network, keywords: ["gateway", "on-prem", "refresh", "cluster"] },
  { title: "XMLA / ALM Guide", url: "/xmla-alm", icon: GitBranch, keywords: ["xmla", "alm", "devops"] },
  { title: "Large Datasets Guide", url: "/large-datasets", icon: HardDrive, keywords: ["large", "dataset", "hybrid"] },
  { title: "Lakehouse Patterns", url: "/lakehouse-patterns", icon: Warehouse, keywords: ["lakehouse", "onelake", "fabric"] },
  { title: "Data Movement Guide", url: "/data-movement-guide", icon: ArrowRightLeft, keywords: ["data movement", "fabric", "copy job", "transfer", "warehouse", "entra", "service principal", "move data"] },
  { title: "Real-Time Analytics", url: "/realtime-analytics", icon: LineChart, keywords: ["realtime", "streaming", "eventstream"] },
  { title: "Copilot Integration", url: "/copilot-integration", icon: Bot, keywords: ["copilot", "ai", "natural language"] },
  { title: "Qlik Catalog Guide", url: "/qlik-catalog", icon: Library, keywords: ["catalog", "governance", "dictionary"] },
  { title: "How QVDs Convert", url: "/qvd-conversion-guide", icon: Database, keywords: ["qvd", "placeholder", "registry", "upstream", "standalone", "store", "provenance", "origin"] },
  { title: "External Tools Guide", url: "/external-tools", icon: Wrench, keywords: ["tabular editor", "dax studio", "alm toolkit"] },
  { title: "API Integration Guide", url: "/api-integration", icon: Plug, keywords: ["api", "rest", "automation"] },
];

/** Framework / landing / setup routes — always reachable, never gated. */
export const SPECIAL_PATHS: ReadonlySet<string> = new Set([
  "/",
  "/capabilities",
  "/local-setup",
  "/login",
  "/setup",
]);

/** Param routes that should never be gated (matched by pattern, not exact). */
export const SPECIAL_PATTERNS: readonly RegExp[] = [
  /^\/fidelity\/[^/]+$/,
  // Invite-acceptance links render outside the authenticated shell.
  /^\/invite\/[^/]+$/,
];

/**
 * Legacy → consolidated redirect map. Mirrors the `<Redirect>` routes in
 * `App.tsx`. Kept here so redirect sources and their destinations are both
 * classified as "wired" (never gated) and so tests can assert consistency.
 */
export const REDIRECTS: ReadonlyArray<{ from: string; to: string }> = [
  { from: "/admin/readiness", to: "/go-live" },
  { from: "/about", to: "/command-center" },
  { from: "/guided-migration", to: "/command-center" },
  { from: "/project-cockpit", to: "/command-center" },
  { from: "/dashboard", to: "/command-center" },
  { from: "/expressions", to: "/converters?tool=expressions" },
  { from: "/security-converter", to: "/converters?tool=security" },
  { from: "/roadmap", to: "/planning?tab=roadmap" },
  { from: "/script-analyzer", to: "/converters?tool=script-analyzer" },
  { from: "/visual-mapper", to: "/converters?tool=visual-mapper" },
  { from: "/executive", to: "/insights?view=executive" },
  { from: "/adoption", to: "/insights?view=adoption" },
  { from: "/executive-readout", to: "/insights?view=executive&tab=readout" },
  { from: "/adoption-dashboard", to: "/insights?view=adoption&tab=insights" },
  { from: "/adoption-analytics", to: "/insights?view=adoption&tab=users" },
  { from: "/usage-analytics", to: "/insights?view=adoption&tab=usage" },
  { from: "/roi-tracking", to: "/roi?tab=tracking" },
  { from: "/risk-scoring", to: "/risk?tab=scoring" },
  { from: "/reports", to: "/insights?view=reports" },
  { from: "/production-readiness", to: "/readiness?tab=production" },
  { from: "/conversion-metrics", to: "/insights?view=metrics" },
  { from: "/summary-runbook", to: "/runbooks?tab=summary" },
  { from: "/dbt-conversion", to: "/converters?tool=dbt" },
  { from: "/engagement-model", to: "/planning?tab=engagement" },
  { from: "/dbt-lineage", to: "/lineage?tab=dbt" },
  { from: "/etl-converter", to: "/converters?tool=etl" },
  { from: "/readiness-assessment", to: "/readiness?tab=assessment" },
  { from: "/rollback-plan", to: "/rollback?tab=plan" },
  { from: "/timeline-generator", to: "/planning?tab=timeline" },
  { from: "/license-optimizer", to: "/calculator?tab=license" },
  { from: "/data-lineage", to: "/lineage?tab=data" },
  { from: "/playbooks", to: "/planning?tab=playbooks" },
  { from: "/smart-translation", to: "/converters?tool=smart-translation" },
  { from: "/tco-calculator", to: "/calculator?tab=tco" },
  { from: "/roi-tracker", to: "/roi?tab=tracker" },
  { from: "/set-analysis-converter", to: "/converters?tool=set-analysis" },
  { from: "/variable-converter", to: "/converters?tool=variables" },
  { from: "/qvd-optimization", to: "/converters?tool=qvd-optimization" },
  { from: "/capacity-planning", to: "/calculator?tab=capacity" },
  { from: "/nprinting-converter", to: "/converters?tool=nprinting" },
  { from: "/qmc-security-rules", to: "/converters?tool=qmc-security" },
  { from: "/alternate-states", to: "/converters?tool=alternate-states" },
  { from: "/bookmark-story-migration", to: "/converters?tool=bookmark" },
  { from: "/alert-migration", to: "/converters?tool=alert" },
  { from: "/synthetic-keys", to: "/converters?tool=synthetic-keys" },
  { from: "/rollback-governance", to: "/rollback?tab=governance" },
  { from: "/risk-analyzer", to: "/risk?tab=analyzer" },
];

/**
 * Preview / in-progress screens hidden from default navigation. Revealed only
 * when the user enables experimental tools. Adding a path here removes it from
 * the default surface; removing a path re-exposes it. This is the canonical
 * "hidden features" manifest.
 */
export const EXPERIMENTAL_PATHS: ReadonlySet<string> = new Set([
  "/performance-advisor",
  "/dax-optimizer",
  "/regression-testing",
  "/integrations",
  "/compliance",
  "/communication-hub",
  "/notifications",
  "/scheduled-reports",
  "/comparison",
  "/incremental-refresh",
  "/export-history",
  "/api-docs",
  "/rationalization",
  "/tiers",
  "/competitor-analysis",
  "/metadata-harvester",
  "/pbip-export",
  "/last-mile",
  "/fabric-integration",
  "/uat-workflow",
  "/harvester-dashboard",
  "/ai-assistant",
  "/resource-library",
  "/security-dashboard",
  "/training",
  "/fabric-destination",
  "/data-quality",
  "/change-impact",
  "/status-portal",
  "/performance-benchmarking",
  "/governance-center",
  "/collaboration-hub",
  "/mobile-preview",
  "/source-systems",
  "/impact-matrix",
  "/credential-inventory",
  "/orphaned-data",
  "/schema-drift",
  "/stakeholder-signoff",
  "/duplicate-detection",
  "/qlik-cloud",
  "/associative-model",
  "/workspace-planner",
  "/dataflow-dataset-decision",
  "/composite-model",
  "/extension-inventory",
  "/odag-migration",
  "/circular-references",
  "/mapping-tables",
  "/preceding-loads",
  "/calendar-generator",
  "/qvd-schema",
  "/deployment-pipelines",
  "/calculation-groups",
  "/sensitivity-labels",
  "/endorsement-strategy",
  "/cicd-templates",
  "/binary-load-handler",
  "/qlikview-sense-delta",
  "/direct-discovery",
  "/geoanalytics-converter",
  "/qmc-scheduler",
  "/section-access-advanced",
  "/pbi-embedded",
  "/premium-gen2",
  "/paginated-reports",
  "/goals-metrics",
  "/data-activator",
  "/parallel-run",
  "/sla-monitoring",
  "/training-tracker",
  "/change-management",
  "/qlik-api-import",
  "/conversion-engine",
  "/qvd-parquet",
  "/extension-mapper",
  "/ai-advisor",
  "/complexity-predictor",
]);

/** Normalize a location to its bare, lowercase path (no query/hash/trailing slash). */
export function normalizePath(path: string): string {
  let p = (path || "/").split("?")[0].split("#")[0].toLowerCase();
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

/**
 * True when a path should be gated behind the experimental-tools flag.
 * Admin/settings sub-pages are functional infrastructure and are never gated.
 * Unknown paths are NOT gated (they fall through to the 404 handler).
 */
export function isGatedExperimental(path: string): boolean {
  const p = normalizePath(path);
  if (p.startsWith("/admin") || p.startsWith("/settings")) return false;
  return EXPERIMENTAL_PATHS.has(p);
}

/**
 * Legacy /admin/* paths that immediately redirect OUT of the admin area
 * (e.g. /admin/readiness → /go-live). They must keep redirecting for every
 * role, so the admin route gate skips them.
 */
const ADMIN_REDIRECT_SOURCES: ReadonlySet<string> = new Set(
  REDIRECTS.filter((r) => normalizePath(r.from).startsWith("/admin/")).map((r) =>
    normalizePath(r.from),
  ),
);

/**
 * Task #517 — true when a path lives in the admin-only area (/admin/*).
 * Matches on the normalized (lowercased, query/hash/trailing-slash-stripped)
 * path so casing or query strings can't slip past the gate — prefix checks
 * on raw paths are a fail-open trap. Legacy /admin/* redirect sources are
 * excluded because they forward out of the admin area. UX gating only;
 * requireMinRole on the server is the security boundary.
 */
export function isAdminOnlyPath(path: string): boolean {
  const p = normalizePath(path);
  if (ADMIN_REDIRECT_SOURCES.has(p)) return false;
  return p === "/admin" || p.startsWith("/admin/");
}

/**
 * Task #517 — nav groups visible for the given REAL session role: admin
 * sessions see CORE_NAV untouched (identical render to before the gate);
 * everyone else sees it minus the `adminOnly` entries, with emptied groups
 * dropped entirely. Both the sidebar and the command palette derive from
 * this so the two surfaces can never disagree.
 */
export function visibleNavGroups(isAdmin: boolean): NavGroup[] {
  if (isAdmin) return CORE_NAV;
  return CORE_NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.adminOnly),
  })).filter((g) => g.items.length > 0);
}
