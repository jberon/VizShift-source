import { lazy, Suspense, useState, useEffect, type ReactNode } from "react";
import { Switch, Route, Redirect, useLocation } from "wouter";
import { queryClient, getQueryFn } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { ThemeToggle } from "@/components/ThemeToggle";
import { NotificationBell } from "@/components/NotificationBell";
import { KeyboardShortcuts } from "@/components/KeyboardShortcuts";
import { UserRoleProvider } from "@/contexts/UserRoleContext";
import { LogoutButton } from "@/components/LogoutButton";
import { DemoModeProvider } from "@/contexts/DemoModeContext";
import { DemoModeBanner } from "@/components/DemoModeBanner";
import { BackendStatusBanner } from "@/components/BackendStatusBanner";
import { LocalFirstRunBanner } from "@/components/LocalFirstRunBanner";
import { SessionTimeoutWarning } from "@/components/SessionTimeoutWarning";
import { CrossTabLogoutListener } from "@/components/CrossTabLogoutListener";
import { FavoritesProvider } from "@/contexts/FavoritesContext";
import { MostUsedProvider } from "@/contexts/MostUsedContext";
import { TourProvider, useTour } from "@/components/tour/InteractiveTour";
import { FloatingAIButton } from "@/components/FloatingAIButton";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { RoadmapNotice } from "@/components/RoadmapNotice";
import { ReadinessBanner } from "@/components/ReadinessBanner";
import { PreferencesProvider, usePreferences } from "@/contexts/PreferencesContext";
import { ExperimentalGate } from "@/components/ExperimentalGate";
import { GateLockedWall } from "@/components/GateLockedWall";
import { useRecentlyViewed } from "@/components/RecentlyViewed";
import { usePageTracking } from "@/hooks/usePageTracking";
import { Button } from "@/components/ui/button";
import { HelpCircle, Loader2, Download, MoreHorizontal, Keyboard } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import NotFound from "@/pages/not-found";
import Landing from "@/pages/Landing";
import Dashboard from "@/pages/Dashboard";
import WorkerHealth from "@/pages/WorkerHealth";
import Login from "@/pages/Login";
import FirstRunSetup from "@/pages/FirstRunSetup";
import { CommandPalette, CommandPaletteTrigger } from "@/components/CommandPalette";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

// Reactive route-branch checks. These MUST use wouter's useLocation (not a raw
// window.location.pathname read) so that when Login/FirstRunSetup navigate away
// via SPA setLocation(), App re-evaluates the branch and renders the main shell.
// A non-reactive read left App stuck on the login-only <Switch> after the URL
// changed to "/", which rendered nothing — a blank page after sign-out.
import { AdminRouteGuard } from "@/components/AdminAccessGate";
import { isGatedExperimental, isAdminOnlyPath } from "@/lib/routeRegistry";
function useIsSetupRoute(): boolean {
  const [pathname] = useLocation();
  return pathname === "/setup";
}

function useIsLoginRoute(): boolean {
  const [pathname] = useLocation();
  return pathname === "/login";
}

// Invite-acceptance links (/invite/:token) render outside the authenticated
// shell — the visitor has no account yet, so the normal auth-gated layout
// (sidebar, auth check, 401 redirect) must never wrap this page.
function useIsInviteRoute(): boolean {
  const [pathname] = useLocation();
  return pathname.startsWith("/invite/");
}

const Capabilities = lazy(() => import("@/pages/Capabilities"));
const LocalSetup = lazy(() => import("@/pages/LocalSetup"));
const Documentation = lazy(() => import("@/pages/Documentation"));
const Upload = lazy(() => import("@/pages/Upload"));
const Queue = lazy(() => import("@/pages/Queue"));
const PilotCoverage = lazy(() => import("@/pages/PilotCoverage"));
const Reports = lazy(() => import("@/pages/Reports"));
const FidelityReport = lazy(() => import("@/pages/FidelityReport"));
const AuditLogs = lazy(() => import("@/pages/AuditLogs"));
const Settings = lazy(() => import("@/pages/Settings"));
const AdminAiSettings = lazy(() => import("@/pages/AdminAiSettings"));
const QvdRegistryAdmin = lazy(() => import("@/pages/admin/QvdRegistry"));
const ConnectionReadinessAdmin = lazy(() => import("@/pages/admin/ConnectionReadiness"));
const DataMovementAdmin = lazy(() => import("@/pages/admin/DataMovement"));
const BrandingAdmin = lazy(() => import("@/pages/admin/Branding"));
const AdDomainAdmin = lazy(() => import("@/pages/admin/AdDomain"));
const PhiPolicyAdmin = lazy(() => import("@/pages/admin/PhiPolicy"));
const ReadinessAdmin = lazy(() => import("@/pages/admin/Readiness"));
const MeasureFidelityAdmin = lazy(() => import("@/pages/admin/MeasureFidelity"));
const IncrementalRefreshAdmin = lazy(() => import("@/pages/admin/IncrementalRefresh"));
const MeteringAdmin = lazy(() => import("@/pages/admin/Metering"));
const UserScopeAdmin = lazy(() => import("@/pages/admin/UserScope"));
const GroupRoleMappingAdmin = lazy(() => import("@/pages/admin/GroupRoleMapping"));
const UsersInvitationsAdmin = lazy(() => import("@/pages/admin/UsersInvitations"));
const AcceptInvite = lazy(() => import("@/pages/AcceptInvite"));
const DataSources = lazy(() => import("@/pages/DataSources"));
const Dependencies = lazy(() => import("@/pages/Dependencies"));
const Expressions = lazy(() => import("@/pages/Expressions"));
const MigrationRoadmap = lazy(() => import("@/pages/MigrationRoadmap"));
const Calculators = lazy(() => import("@/pages/Calculators"));
const Planning = lazy(() => import("@/pages/Planning"));
const Roi = lazy(() => import("@/pages/Roi"));
const Risk = lazy(() => import("@/pages/Risk"));
const Lineage = lazy(() => import("@/pages/Lineage"));
const QvdSupplyChain = lazy(() => import("@/pages/QvdSupplyChain"));
const Rollback = lazy(() => import("@/pages/Rollback"));
const Runbooks = lazy(() => import("@/pages/Runbooks"));
const ReadinessHub = lazy(() => import("@/pages/ReadinessHub"));
const Converters = lazy(() => import("@/pages/Converters"));
const Insights = lazy(() => import("@/pages/Insights"));
const Executive = lazy(() => import("@/pages/Executive"));
const Adoption = lazy(() => import("@/pages/Adoption"));
const Integrations = lazy(() => import("@/pages/Integrations"));
const DataValidation = lazy(() => import("@/pages/DataValidation"));
const SecurityConverter = lazy(() => import("@/pages/SecurityConverter"));
const ScriptAnalyzer = lazy(() => import("@/pages/ScriptAnalyzer"));
const VisualMapper = lazy(() => import("@/pages/VisualMapper"));
const PerformanceAdvisor = lazy(() => import("@/pages/PerformanceAdvisor"));
const DaxOptimizer = lazy(() => import("@/pages/DaxOptimizer"));
const RegressionTesting = lazy(() => import("@/pages/RegressionTesting"));
const ExecutiveDashboard = lazy(() => import("@/pages/ExecutiveDashboard"));
const RoiTracking = lazy(() => import("@/pages/RoiTracking"));
const AdoptionAnalytics = lazy(() => import("@/pages/AdoptionAnalytics"));
const ComplianceCertifications = lazy(() => import("@/pages/ComplianceCertifications"));
const RiskScoring = lazy(() => import("@/pages/RiskScoring"));
const CommunicationHub = lazy(() => import("@/pages/CommunicationHub"));
const NotificationSettings = lazy(() => import("@/pages/NotificationSettings"));
const ScheduledReports = lazy(() => import("@/pages/ScheduledReports"));
const ComparisonView = lazy(() => import("@/pages/ComparisonView"));
const IncrementalRefresh = lazy(() => import("@/pages/IncrementalRefresh"));
const ExportHistory = lazy(() => import("@/pages/ExportHistory"));
const ApiDocumentation = lazy(() => import("@/pages/ApiDocumentation"));
const MigrationCalculator = lazy(() => import("@/pages/MigrationCalculator"));
const AppRationalization = lazy(() => import("@/pages/AppRationalization"));
const TierManagement = lazy(() => import("@/pages/TierManagement"));
const RunbookGenerator = lazy(() => import("@/pages/RunbookGenerator"));
const CompetitorAnalysis = lazy(() => import("@/pages/CompetitorAnalysis"));
const MetadataHarvester = lazy(() => import("@/pages/MetadataHarvester"));
const UsageAnalytics = lazy(() => import("@/pages/UsageAnalytics"));
const ProductionReadiness = lazy(() => import("@/pages/ProductionReadiness"));
const ConversionMetrics = lazy(() => import("@/pages/ConversionMetrics"));
const SummaryRunbook = lazy(() => import("@/pages/SummaryRunbook"));
const DbtConversion = lazy(() => import("@/pages/DbtConversion"));
const PbipExport = lazy(() => import("@/pages/PbipExport"));
const LastMileDevelopment = lazy(() => import("@/pages/LastMileDevelopment"));
const FabricIntegration = lazy(() => import("@/pages/FabricIntegration"));
const ExecutiveReadout = lazy(() => import("@/pages/ExecutiveReadout"));
const UatWorkflow = lazy(() => import("@/pages/UatWorkflow"));
const HarvesterDashboard = lazy(() => import("@/pages/HarvesterDashboard"));
const EngagementModel = lazy(() => import("@/pages/EngagementModel"));
const AiAssistant = lazy(() => import("@/pages/AiAssistant"));
const ResourceLibrary = lazy(() => import("@/pages/ResourceLibrary"));
const DbtLineage = lazy(() => import("@/pages/DbtLineage"));
const SecurityDashboard = lazy(() => import("@/pages/SecurityDashboard"));
const TrainingModules = lazy(() => import("@/pages/TrainingModules"));
const FabricDestination = lazy(() => import("@/pages/FabricDestination"));
const EtlConverter = lazy(() => import("@/pages/EtlConverter"));
const ReadinessAssessment = lazy(() => import("@/pages/ReadinessAssessment"));
const DataQualityAnalyzer = lazy(() => import("@/pages/DataQualityAnalyzer"));
const ChangeImpactAnalysis = lazy(() => import("@/pages/ChangeImpactAnalysis"));
const RollbackPlanGenerator = lazy(() => import("@/pages/RollbackPlanGenerator"));
const MigrationCommandCenter = lazy(() => import("@/pages/MigrationCommandCenter"));
const GuidedMigration = lazy(() => import("@/pages/GuidedMigration"));
const ProjectCockpit = lazy(() => import("@/pages/ProjectCockpit"));
const TimelineGenerator = lazy(() => import("@/pages/TimelineGenerator"));
const StatusPortal = lazy(() => import("@/pages/StatusPortal"));
const AdoptionDashboard = lazy(() => import("@/pages/AdoptionDashboard"));
const PerformanceBenchmarking = lazy(() => import("@/pages/PerformanceBenchmarking"));
const LicenseCostOptimizer = lazy(() => import("@/pages/LicenseCostOptimizer"));
const GovernancePolicyCenter = lazy(() => import("@/pages/GovernancePolicyCenter"));
const CollaborationHub = lazy(() => import("@/pages/CollaborationHub"));
const MobilePreview = lazy(() => import("@/pages/MobilePreview"));
const SourceSystemDiscovery = lazy(() => import("@/pages/SourceSystemDiscovery"));
const DataLineageViewer = lazy(() => import("@/pages/DataLineageViewer"));
const ImpactMatrix = lazy(() => import("@/pages/ImpactMatrix"));
const CredentialInventory = lazy(() => import("@/pages/CredentialInventory"));
const OrphanedDataDetection = lazy(() => import("@/pages/OrphanedDataDetection"));
const SchemaDriftDetection = lazy(() => import("@/pages/SchemaDriftDetection"));
const MigrationPlaybooks = lazy(() => import("@/pages/MigrationPlaybooks"));
const StakeholderSignoff = lazy(() => import("@/pages/StakeholderSignoff"));
const SmartExpressionTranslation = lazy(() => import("@/pages/SmartExpressionTranslation"));
const DuplicateDetection = lazy(() => import("@/pages/DuplicateDetection"));
const TCOCalculator = lazy(() => import("@/pages/TCOCalculator"));
const MigrationROITracker = lazy(() => import("@/pages/MigrationROITracker"));
const QlikCloudIntegration = lazy(() => import("@/pages/QlikCloudIntegration"));
const PowerBIDeployment = lazy(() => import("@/pages/PowerBIDeployment"));
const SetAnalysisConverter = lazy(() => import("@/pages/SetAnalysisConverter"));
const QvdOptimizationAnalyzer = lazy(() => import("@/pages/QvdOptimizationAnalyzer"));
const AssociativeModelVisualizer = lazy(() => import("@/pages/AssociativeModelVisualizer"));
const WorkspaceDeploymentPlanner = lazy(() => import("@/pages/WorkspaceDeploymentPlanner"));
const GatewayConfigurationGuide = lazy(() => import("@/pages/GatewayConfigurationGuide"));
const DataflowDatasetDecision = lazy(() => import("@/pages/DataflowDatasetDecision"));
const CapacityPlanningCalculator = lazy(() => import("@/pages/CapacityPlanningCalculator"));
const CompositeModelRecommendations = lazy(() => import("@/pages/CompositeModelRecommendations"));
const NPrintingConverter = lazy(() => import("@/pages/NPrintingConverter"));
const MashupExtensionInventory = lazy(() => import("@/pages/MashupExtensionInventory"));
const QmcSecurityRulesExport = lazy(() => import("@/pages/QmcSecurityRulesExport"));
const AlternateStatesMapper = lazy(() => import("@/pages/AlternateStatesMapper"));
const VariableConverter = lazy(() => import("@/pages/VariableConverter"));
const OdagMigrationPlanner = lazy(() => import("@/pages/OdagMigrationPlanner"));
const BookmarkStoryMigration = lazy(() => import("@/pages/BookmarkStoryMigration"));
const AlertMigrationTool = lazy(() => import("@/pages/AlertMigrationTool"));
const SyntheticKeyDetector = lazy(() => import("@/pages/SyntheticKeyDetector"));
const CircularReferenceAnalyzer = lazy(() => import("@/pages/CircularReferenceAnalyzer"));
const MappingTableConverter = lazy(() => import("@/pages/MappingTableConverter"));
const PrecedingLoadFlattener = lazy(() => import("@/pages/PrecedingLoadFlattener"));
const CalendarScriptGenerator = lazy(() => import("@/pages/CalendarScriptGenerator"));
const QvdSchemaExtractor = lazy(() => import("@/pages/QvdSchemaExtractor"));
const DeploymentPipelinePlanner = lazy(() => import("@/pages/DeploymentPipelinePlanner"));
const CalculationGroupsBuilder = lazy(() => import("@/pages/CalculationGroupsBuilder"));
const ExternalToolsGuide = lazy(() => import("@/pages/ExternalToolsGuide"));
const QvdConversionGuide = lazy(() => import("@/pages/QvdConversionGuide"));
const SensitivityLabelsMapper = lazy(() => import("@/pages/SensitivityLabelsMapper"));
const EndorsementStrategyPlanner = lazy(() => import("@/pages/EndorsementStrategyPlanner"));
const CicdTemplateGenerator = lazy(() => import("@/pages/CicdTemplateGenerator"));
const ApiIntegrationGuide = lazy(() => import("@/pages/ApiIntegrationGuide"));
const BinaryLoadHandler = lazy(() => import("@/pages/BinaryLoadHandler"));
const QlikViewSenseDelta = lazy(() => import("@/pages/QlikViewSenseDelta"));
const DirectDiscoveryMapper = lazy(() => import("@/pages/DirectDiscoveryMapper"));
const GeoAnalyticsConverter = lazy(() => import("@/pages/GeoAnalyticsConverter"));
const QlikCatalogGuide = lazy(() => import("@/pages/QlikCatalogGuide"));
const QmcSchedulerMigration = lazy(() => import("@/pages/QmcSchedulerMigration"));
const SectionAccessAdvanced = lazy(() => import("@/pages/SectionAccessAdvanced"));
const PowerBIEmbedded = lazy(() => import("@/pages/PowerBIEmbedded"));
const XmlaAlmGuide = lazy(() => import("@/pages/XmlaAlmGuide"));
const PremiumGen2Optimizer = lazy(() => import("@/pages/PremiumGen2Optimizer"));
const PaginatedReportsManager = lazy(() => import("@/pages/PaginatedReportsManager"));
const LargeDatasetsGuide = lazy(() => import("@/pages/LargeDatasetsGuide"));
const GoalsMetricsMigration = lazy(() => import("@/pages/GoalsMetricsMigration"));
const LakehousePatternsGuide = lazy(() => import("@/pages/LakehousePatternsGuide"));
const DataActivatorConfig = lazy(() => import("@/pages/DataActivatorConfig"));
const RealTimeAnalyticsGuide = lazy(() => import("@/pages/RealTimeAnalyticsGuide"));
const CopilotIntegrationGuide = lazy(() => import("@/pages/CopilotIntegrationGuide"));
const DataMovementGuide = lazy(() => import("@/pages/DataMovementGuide"));
const ParallelRunOrchestrator = lazy(() => import("@/pages/ParallelRunOrchestrator"));
const RollbackGovernance = lazy(() => import("@/pages/RollbackGovernance"));
const SlaMonitoringDashboard = lazy(() => import("@/pages/SlaMonitoringDashboard"));
const TrainingCompletionTracker = lazy(() => import("@/pages/TrainingCompletionTracker"));
const ChangeManagementWorkflow = lazy(() => import("@/pages/ChangeManagementWorkflow"));
const QlikCloudApiImport = lazy(() => import("@/pages/QlikCloudApiImport"));
const AutomatedConversionEngine = lazy(() => import("@/pages/AutomatedConversionEngine"));
const QvdToParquetConverter = lazy(() => import("@/pages/QvdToParquetConverter"));
const ExtensionVisualMapper = lazy(() => import("@/pages/ExtensionVisualMapper"));
const AiMigrationAdvisor = lazy(() => import("@/pages/AiMigrationAdvisor"));
const SmartComplexityPredictor = lazy(() => import("@/pages/SmartComplexityPredictor"));
const AiRiskAnalyzer = lazy(() => import("@/pages/AiRiskAnalyzer"));

function LoadingFallback({ label = "Loading page" }: { label?: string }) {
  return (
    <div
      className="flex min-h-[50vh] items-center justify-center gap-3"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-hidden="true" />
      <span className="text-sm text-muted-foreground">{label}</span>
    </div>
  );
}

function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return (
    <AppErrorBoundary level="route" resetKey={location}>
      {children}
    </AppErrorBoundary>
  );
}

function usePortalOnly(): boolean {
  const [portalOnly, setPortalOnly] = useState<boolean>(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/portal-status", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.portalOnly === true) setPortalOnly(true);
      } catch {
        // network blip — assume on-prem (default)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return portalOnly;
}

function HomeRoute() {
  const { data: user, isLoading, isError } = useQuery<{ id: string } | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 60_000,
  });

  // Never spin forever: if the auth check hasn't settled after a few seconds
  // (e.g. the API is hanging because the database is down), fall back to the
  // signed-out Landing page. If the query later resolves with a user, the
  // component re-renders and redirects to the Command Center as usual.
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!isLoading) return;
    const t = setTimeout(() => setTimedOut(true), 8_000);
    return () => clearTimeout(t);
  }, [isLoading]);

  if (isLoading && !timedOut) {
    return <LoadingFallback />;
  }
  if (isError || !user) {
    return <Landing />;
  }
  return <Redirect to="/command-center" />;
}

function Router() {
  const portalOnly = usePortalOnly();
  const [location] = useLocation();
  const { experimentalTools } = usePreferences();
  const gated = !experimentalTools && isGatedExperimental(location);
  return (
    <>
      <RoadmapNotice />
      <ReadinessBanner />
      <Suspense fallback={<LoadingFallback />}>
        {gated ? (
          <ExperimentalGate />
        ) : (
        /* Task #517 — /admin/* pages are dead ends for non-admin sessions
           (every query 403s), so the guard swaps in an honest access wall.
           UX only: requireMinRole on the server stays the authority. */
        <AdminRouteGuard active={isAdminOnlyPath(location)}>
        <Switch>
        <Route path="/" component={HomeRoute} />
        <Route path="/capabilities" component={Capabilities} />
        <Route path="/about"><Redirect to="/command-center" /></Route>
        <Route path="/local-setup" component={LocalSetup} />
        <Route path="/command-center" component={MigrationCommandCenter} />
        <Route path="/guided-migration"><Redirect to="/command-center" /></Route>
        <Route path="/project-cockpit"><Redirect to="/command-center" /></Route>
        <Route path="/documentation" component={Documentation} />
        <Route path="/dashboard"><Redirect to="/command-center" /></Route>
        <Route path="/upload" component={Upload} />
        <Route path="/queue" component={Queue} />
        <Route path="/pilot-coverage" component={PilotCoverage} />
        <Route path="/workers" component={WorkerHealth} />
        <Route path="/data-sources" component={DataSources} />
        <Route path="/dependencies" component={Dependencies} />
        <Route path="/expressions"><Redirect to="/converters?tool=expressions" /></Route>
        <Route path="/security-converter"><Redirect to="/converters?tool=security" /></Route>
        <Route path="/planning" component={Planning} />
        <Route path="/roadmap"><Redirect to="/planning?tab=roadmap" /></Route>
        <Route path="/integrations" component={Integrations} />
        <Route path="/validation" component={DataValidation} />
        <Route path="/script-analyzer"><Redirect to="/converters?tool=script-analyzer" /></Route>
        <Route path="/visual-mapper"><Redirect to="/converters?tool=visual-mapper" /></Route>
        <Route path="/performance-advisor" component={PerformanceAdvisor} />
        <Route path="/dax-optimizer" component={DaxOptimizer} />
        <Route path="/regression-testing" component={RegressionTesting} />
        <Route path="/insights" component={Insights} />
        <Route path="/executive"><Redirect to="/insights?view=executive" /></Route>
        <Route path="/adoption"><Redirect to="/insights?view=adoption" /></Route>
        <Route path="/executive-readout"><Redirect to="/insights?view=executive&tab=readout" /></Route>
        <Route path="/adoption-dashboard"><Redirect to="/insights?view=adoption&tab=insights" /></Route>
        <Route path="/adoption-analytics"><Redirect to="/insights?view=adoption&tab=users" /></Route>
        <Route path="/usage-analytics"><Redirect to="/insights?view=adoption&tab=usage" /></Route>
        <Route path="/roi" component={Roi} />
        <Route path="/roi-tracking"><Redirect to="/roi?tab=tracking" /></Route>
        <Route path="/compliance" component={ComplianceCertifications} />
        <Route path="/risk" component={Risk} />
        <Route path="/risk-scoring"><Redirect to="/risk?tab=scoring" /></Route>
        <Route path="/communication-hub" component={CommunicationHub} />
        <Route path="/reports"><Redirect to="/insights?view=reports" /></Route>
        <Route path="/fidelity/:jobId" component={FidelityReport} />
        <Route path="/converters" component={Converters} />
        <Route path="/audit" component={AuditLogs} />
        <Route path="/settings" component={Settings} />
        <Route path="/settings/ai-credentials" component={AdminAiSettings} />
        <Route path="/admin/qvd-registry" component={QvdRegistryAdmin} />
        <Route path="/admin/data-connections" component={ConnectionReadinessAdmin} />
        <Route path="/admin/data-movement" component={DataMovementAdmin} />
        <Route path="/admin/branding" component={BrandingAdmin} />
        <Route path="/admin/ad-domain" component={AdDomainAdmin} />
        <Route path="/admin/security" component={AdDomainAdmin} />
        <Route path="/admin/phi-policy" component={PhiPolicyAdmin} />
        <Route path="/go-live" component={ReadinessAdmin} />
        <Route path="/admin/readiness"><Redirect to="/go-live" /></Route>
        <Route path="/admin/measure-fidelity" component={MeasureFidelityAdmin} />
        <Route path="/admin/incremental-refresh" component={IncrementalRefreshAdmin} />
        <Route path="/admin/metering" component={MeteringAdmin} />
        <Route path="/admin/user-scope" component={UserScopeAdmin} />
        <Route path="/admin/group-role-mapping" component={GroupRoleMappingAdmin} />
        <Route path="/admin/users" component={UsersInvitationsAdmin} />
        <Route path="/notifications" component={NotificationSettings} />
        <Route path="/scheduled-reports" component={ScheduledReports} />
        <Route path="/comparison" component={ComparisonView} />
        <Route path="/incremental-refresh" component={IncrementalRefresh} />
        <Route path="/export-history" component={ExportHistory} />
        <Route path="/api-docs" component={ApiDocumentation} />
        <Route path="/calculator" component={Calculators} />
        <Route path="/rationalization" component={AppRationalization} />
        <Route path="/tiers" component={TierManagement} />
        <Route path="/runbooks" component={Runbooks} />
        <Route path="/competitor-analysis" component={CompetitorAnalysis} />
        <Route path="/metadata-harvester" component={MetadataHarvester} />
        <Route path="/production-readiness"><Redirect to="/readiness?tab=production" /></Route>
        <Route path="/conversion-metrics"><Redirect to="/insights?view=metrics" /></Route>
        <Route path="/summary-runbook"><Redirect to="/runbooks?tab=summary" /></Route>
        <Route path="/dbt-conversion"><Redirect to="/converters?tool=dbt" /></Route>
        <Route path="/pbip-export" component={PbipExport} />
        <Route path="/last-mile" component={LastMileDevelopment} />
        <Route path="/fabric-integration" component={FabricIntegration} />
        <Route path="/uat-workflow" component={UatWorkflow} />
        <Route path="/harvester-dashboard" component={HarvesterDashboard} />
        <Route path="/engagement-model"><Redirect to="/planning?tab=engagement" /></Route>
        <Route path="/ai-assistant" component={AiAssistant} />
        <Route path="/resource-library" component={ResourceLibrary} />
        <Route path="/dbt-lineage"><Redirect to="/lineage?tab=dbt" /></Route>
        <Route path="/security-dashboard" component={SecurityDashboard} />
        <Route path="/training" component={TrainingModules} />
        <Route path="/fabric-destination" component={FabricDestination} />
        <Route path="/etl-converter"><Redirect to="/converters?tool=etl" /></Route>
        <Route path="/readiness" component={ReadinessHub} />
        <Route path="/readiness-assessment"><Redirect to="/readiness?tab=assessment" /></Route>
        <Route path="/data-quality" component={DataQualityAnalyzer} />
        <Route path="/change-impact" component={ChangeImpactAnalysis} />
        <Route path="/rollback" component={Rollback} />
        <Route path="/rollback-plan"><Redirect to="/rollback?tab=plan" /></Route>
        <Route path="/timeline-generator"><Redirect to="/planning?tab=timeline" /></Route>
        <Route path="/status-portal" component={StatusPortal} />
        <Route path="/performance-benchmarking" component={PerformanceBenchmarking} />
        <Route path="/license-optimizer"><Redirect to="/calculator?tab=license" /></Route>
        <Route path="/governance-center" component={GovernancePolicyCenter} />
        <Route path="/collaboration-hub" component={CollaborationHub} />
        <Route path="/mobile-preview" component={MobilePreview} />
        <Route path="/source-systems" component={SourceSystemDiscovery} />
        <Route path="/lineage" component={Lineage} />
        <Route path="/qvd-supply-chain" component={QvdSupplyChain} />
        <Route path="/data-lineage"><Redirect to="/lineage?tab=data" /></Route>
        <Route path="/impact-matrix" component={ImpactMatrix} />
        <Route path="/credential-inventory" component={CredentialInventory} />
        <Route path="/orphaned-data" component={OrphanedDataDetection} />
        <Route path="/schema-drift" component={SchemaDriftDetection} />
        <Route path="/playbooks"><Redirect to="/planning?tab=playbooks" /></Route>
        <Route path="/stakeholder-signoff" component={StakeholderSignoff} />
        <Route path="/smart-translation"><Redirect to="/converters?tool=smart-translation" /></Route>
        <Route path="/duplicate-detection" component={DuplicateDetection} />
        <Route path="/tco-calculator"><Redirect to="/calculator?tab=tco" /></Route>
        <Route path="/roi-tracker"><Redirect to="/roi?tab=tracker" /></Route>
        <Route path="/qlik-cloud" component={QlikCloudIntegration} />
        <Route path="/pbi-deployment" component={PowerBIDeployment} />
        <Route path="/set-analysis-converter"><Redirect to="/converters?tool=set-analysis" /></Route>
        <Route path="/variable-converter"><Redirect to="/converters?tool=variables" /></Route>
        <Route path="/qvd-optimization"><Redirect to="/converters?tool=qvd-optimization" /></Route>
        <Route path="/associative-model" component={AssociativeModelVisualizer} />
        <Route path="/workspace-planner" component={WorkspaceDeploymentPlanner} />
        <Route path="/gateway-configuration" component={GatewayConfigurationGuide} />
        <Route path="/dataflow-dataset-decision" component={DataflowDatasetDecision} />
        <Route path="/capacity-planning"><Redirect to="/calculator?tab=capacity" /></Route>
        <Route path="/composite-model" component={CompositeModelRecommendations} />
        <Route path="/nprinting-converter"><Redirect to="/converters?tool=nprinting" /></Route>
        <Route path="/extension-inventory" component={MashupExtensionInventory} />
        <Route path="/qmc-security-rules"><Redirect to="/converters?tool=qmc-security" /></Route>
        <Route path="/alternate-states"><Redirect to="/converters?tool=alternate-states" /></Route>
        <Route path="/odag-migration" component={OdagMigrationPlanner} />
        <Route path="/bookmark-story-migration"><Redirect to="/converters?tool=bookmark" /></Route>
        <Route path="/alert-migration"><Redirect to="/converters?tool=alert" /></Route>
        <Route path="/synthetic-keys"><Redirect to="/converters?tool=synthetic-keys" /></Route>
        <Route path="/circular-references" component={CircularReferenceAnalyzer} />
        <Route path="/mapping-tables" component={MappingTableConverter} />
        <Route path="/preceding-loads" component={PrecedingLoadFlattener} />
        <Route path="/calendar-generator" component={CalendarScriptGenerator} />
        <Route path="/qvd-schema" component={QvdSchemaExtractor} />
        <Route path="/deployment-pipelines" component={DeploymentPipelinePlanner} />
        <Route path="/calculation-groups" component={CalculationGroupsBuilder} />
        <Route path="/external-tools" component={ExternalToolsGuide} />
        <Route path="/sensitivity-labels" component={SensitivityLabelsMapper} />
        <Route path="/endorsement-strategy" component={EndorsementStrategyPlanner} />
        <Route path="/cicd-templates" component={CicdTemplateGenerator} />
        <Route path="/api-integration" component={ApiIntegrationGuide} />
        <Route path="/binary-load-handler" component={BinaryLoadHandler} />
        <Route path="/qlikview-sense-delta" component={QlikViewSenseDelta} />
        <Route path="/direct-discovery" component={DirectDiscoveryMapper} />
        <Route path="/geoanalytics-converter" component={GeoAnalyticsConverter} />
        <Route path="/qlik-catalog" component={QlikCatalogGuide} />
        <Route path="/qvd-conversion-guide" component={QvdConversionGuide} />
        <Route path="/qmc-scheduler" component={QmcSchedulerMigration} />
        <Route path="/section-access-advanced" component={SectionAccessAdvanced} />
        <Route path="/pbi-embedded" component={PowerBIEmbedded} />
        <Route path="/xmla-alm" component={XmlaAlmGuide} />
        <Route path="/premium-gen2" component={PremiumGen2Optimizer} />
        <Route path="/paginated-reports" component={PaginatedReportsManager} />
        <Route path="/large-datasets" component={LargeDatasetsGuide} />
        <Route path="/goals-metrics" component={GoalsMetricsMigration} />
        <Route path="/lakehouse-patterns" component={LakehousePatternsGuide} />
        <Route path="/data-activator" component={DataActivatorConfig} />
        <Route path="/realtime-analytics" component={RealTimeAnalyticsGuide} />
        <Route path="/copilot-integration" component={CopilotIntegrationGuide} />
        <Route path="/data-movement-guide" component={DataMovementGuide} />
        <Route path="/parallel-run" component={ParallelRunOrchestrator} />
        <Route path="/rollback-governance"><Redirect to="/rollback?tab=governance" /></Route>
        <Route path="/sla-monitoring" component={SlaMonitoringDashboard} />
        <Route path="/training-tracker" component={TrainingCompletionTracker} />
        <Route path="/change-management" component={ChangeManagementWorkflow} />
        <Route path="/qlik-api-import" component={QlikCloudApiImport} />
        <Route path="/conversion-engine" component={AutomatedConversionEngine} />
        <Route path="/qvd-parquet" component={QvdToParquetConverter} />
        <Route path="/extension-mapper" component={ExtensionVisualMapper} />
        <Route path="/ai-advisor" component={AiMigrationAdvisor} />
        <Route path="/complexity-predictor" component={SmartComplexityPredictor} />
        <Route path="/risk-analyzer"><Redirect to="/risk?tab=analyzer" /></Route>
        <Route component={NotFound} />
        </Switch>
        </AdminRouteGuard>
        )}
      </Suspense>
    </>
  );
}

function RecentlyViewedTracker() {
  useRecentlyViewed();
  return null;
}

function PageTracker() {
  usePageTracking();
  return null;
}

function StartTourMenuItem() {
  const { start } = useTour();
  return (
    <DropdownMenuItem onClick={start} data-testid="menu-start-tour">
      <HelpCircle className="mr-2 h-4 w-4" />
      Start tour
    </DropdownMenuItem>
  );
}

function AppContent() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const isLoginRoute = useIsLoginRoute();
  const isSetupRoute = useIsSetupRoute();
  const isInviteRoute = useIsInviteRoute();

  const sidebarStyle = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  if (isSetupRoute) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Switch>
            <Route path="/setup" component={FirstRunSetup} />
          </Switch>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }

  if (isLoginRoute) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Switch>
            <Route path="/login" component={Login} />
          </Switch>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }

  if (isInviteRoute) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouteErrorBoundary>
            <Suspense fallback={<LoadingFallback label="Loading invitation" />}>
              <Switch>
                <Route path="/invite/:token" component={AcceptInvite} />
              </Switch>
            </Suspense>
          </RouteErrorBoundary>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <UserRoleProvider>
          <DemoModeProvider>
            <FavoritesProvider>
              <MostUsedProvider>
              <PreferencesProvider>
              <SidebarProvider style={sidebarStyle as React.CSSProperties} defaultOpen={false}>
              <TourProvider autoStart>
                <GateLockedWall />
                <div className="flex min-h-screen w-full flex-col">
                  <BackendStatusBanner />
                  <LocalFirstRunBanner />
                  <DemoModeBanner />
                  <SessionTimeoutWarning />
                  <CrossTabLogoutListener />
                  <div className="flex flex-1">
                    <AppSidebar />
                    <div className="flex flex-1 flex-col min-w-0">
                      <header className="sticky top-0 z-50 flex h-14 items-center justify-between gap-2 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 px-3 md:px-4">
                        <div className="flex items-center gap-2">
                          <SidebarTrigger data-testid="button-sidebar-toggle" className="shrink-0 min-h-[44px] min-w-[44px]" />
                          <CommandPaletteTrigger />
                        </div>
                        <div className="flex items-center gap-1 md:gap-2">
                          <NotificationBell />
                          <ThemeToggle />
                          <LogoutButton />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                data-testid="button-more-menu"
                                aria-label="More"
                                className="min-h-[44px] min-w-[44px]"
                              >
                                <MoreHorizontal className="h-5 w-5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <StartTourMenuItem />
                              <DropdownMenuItem
                                onClick={() => setShortcutsOpen(true)}
                                data-testid="menu-keyboard-shortcuts"
                              >
                                <Keyboard className="mr-2 h-4 w-4" />
                                Keyboard shortcuts
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild data-testid="menu-local-setup">
                                <a href="/local-setup">
                                  <Download className="mr-2 h-4 w-4" />
                                  Run locally / Download
                                </a>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                          {/* Kept mounted for global ? / Ctrl-key listeners; trigger lives in the More menu. */}
                          <KeyboardShortcuts
                            open={shortcutsOpen}
                            onOpenChange={setShortcutsOpen}
                            hideTrigger
                          />
                        </div>
                      </header>
                      <main className="flex-1 overflow-auto p-3 md:p-6">
                        <Breadcrumbs />
                        <RouteErrorBoundary>
                          <Router />
                        </RouteErrorBoundary>
                        <footer className="mt-8 border-t py-4 text-center text-xs text-muted-foreground" data-testid="footer-credit">
                          Built by Josh Beron
                        </footer>
                      </main>
                    </div>
                  </div>
                </div>
              </TourProvider>
              </SidebarProvider>
              <RecentlyViewedTracker />
              <PageTracker />
              <FloatingAIButton />
              <CommandPalette />
              <Toaster />
              </PreferencesProvider>
              </MostUsedProvider>
            </FavoritesProvider>
          </DemoModeProvider>
        </UserRoleProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

function App() {
  return (
    <AppErrorBoundary level="shell">
      <AppContent />
    </AppErrorBoundary>
  );
}

export default App;
