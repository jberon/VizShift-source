import { Link, useLocation } from "wouter";
import { ChevronRight, Home } from "lucide-react";

interface BreadcrumbItem {
  label: string;
  path: string;
}

const pathLabels: Record<string, string> = {
  "dashboard": "Dashboard",
  "upload": "Upload Files",
  "queue": "Conversion Queue",
  "reports": "Reports",
  "data-sources": "Data Sources",
  "dependencies": "Dependencies",
  "expressions": "Expressions",
  "security-converter": "Security Converter",
  "roadmap": "Migration Roadmap",
  "integrations": "Integrations",
  "validation": "Data Validation",
  "script-analyzer": "Script Analyzer",
  "visual-mapper": "Visual Mapper",
  "performance-advisor": "Performance Advisor",
  "calculator": "Calculators",
  "planning": "Planning",
  "rationalization": "App Rationalization",
  "tiers": "Tier Management",
  "runbooks": "Runbooks",
  "converters": "Converters",
  "roi": "ROI",
  "risk": "Risk",
  "lineage": "Lineage",
  "rollback": "Rollback",
  "readiness": "Readiness",
  "executive": "Executive",
  "adoption": "Adoption & Usage",
  "roi-tracking": "ROI Tracking",
  "adoption-analytics": "User Adoption",
  "compliance": "Compliance",
  "risk-scoring": "Risk Scoring",
  "adoption-dashboard": "Adoption Dashboard",
  "performance-benchmarking": "Performance Benchmarking",
  "license-optimizer": "License Optimizer",
  "governance-center": "Governance Center",
  "status-portal": "Status Portal",
  "collaboration-hub": "Collaboration Hub",
  "regression-testing": "Regression Testing",
  "mobile-preview": "Mobile Preview",
  "readiness-assessment": "Readiness Assessment",
  "data-quality": "Data Quality",
  "change-impact": "Change Impact",
  "rollback-plan": "Rollback Plan",
  "timeline-generator": "Timeline Generator",
  "ai-assistant": "AI Assistant",
  "resource-library": "Resource Library",
  "training": "Training",
  "settings": "Settings",
  "audit": "Audit Logs",
  "notifications": "Notifications",
  "api-docs": "API Documentation",
};

const sectionLabels: Record<string, string> = {
  "Pre-Migration": "Pre-Migration",
  "Migration": "Migration",
  "Post-Migration": "Post-Migration",
  "Governance": "Governance",
  "Resources": "Resources",
};

const pathSections: Record<string, string> = {
  "dashboard": "Navigation",
  "upload": "Navigation",
  "queue": "Navigation",
  "reports": "Navigation",
  "data-sources": "Pre-Migration",
  "dependencies": "Pre-Migration",
  "expressions": "Migration",
  "converters": "Migration",
  "roadmap": "Pre-Migration",
  "planning": "Pre-Migration",
  "calculator": "Pre-Migration",
  "risk": "Pre-Migration",
  "lineage": "Pre-Migration",
  "readiness": "Pre-Migration",
  "roi": "Post-Migration",
  "rollback": "Post-Migration",
  "readiness-assessment": "Pre-Migration",
  "executive": "Governance",
  "adoption": "Post-Migration",
  "adoption-dashboard": "Post-Migration",
  "performance-benchmarking": "Post-Migration",
  "license-optimizer": "Post-Migration",
  "governance-center": "Post-Migration",
  "status-portal": "Post-Migration",
  "collaboration-hub": "Post-Migration",
  "regression-testing": "Post-Migration",
  "mobile-preview": "Post-Migration",
  "ai-assistant": "Resources",
  "training": "Resources",
  "settings": "Resources",
};

export function Breadcrumbs() {
  const [location] = useLocation();
  
  if (location === "/" || location === "/command-center") {
    return null;
  }

  const pathSegment = location.slice(1);
  const label = pathLabels[pathSegment] || pathSegment;
  const section = pathSections[pathSegment];

  const breadcrumbs: BreadcrumbItem[] = [
    { label: "Home", path: "/" }
  ];

  if (section && section !== "Navigation") {
    breadcrumbs.push({ label: section, path: "/" });
  }

  breadcrumbs.push({ label, path: location });

  return (
    <nav className="flex items-center gap-1 text-sm text-muted-foreground mb-4" data-testid="breadcrumbs">
      {breadcrumbs.map((item, index) => (
        <div key={`${item.path}-${index}`} className="flex items-center gap-1">
          {index > 0 && <ChevronRight className="h-3 w-3" />}
          {index === breadcrumbs.length - 1 ? (
            <span className="font-medium text-foreground">{item.label}</span>
          ) : (
            <Link href={item.path}>
              <span className="hover:text-foreground transition-colors cursor-pointer flex items-center gap-1">
                {index === 0 && <Home className="h-3 w-3" />}
                {item.label}
              </span>
            </Link>
          )}
        </div>
      ))}
    </nav>
  );
}
