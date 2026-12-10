import { useEffect } from "react";
import { useLocation } from "wouter";
import { useMostUsed } from "@/contexts/MostUsedContext";

const routeTitles: Record<string, string> = {
  "/dashboard": "Migration Overview",
  "/upload": "Upload Files",
  "/queue": "Conversion Queue",
  "/reports": "Conversion Reports",
  "/expressions": "Expressions",
  "/data-sources": "Data Sources",
  "/dependencies": "Dependencies",
  "/roadmap": "Migration Roadmap",
  "/executive": "Executive Briefing",
  "/roi-tracking": "ROI Tracking",
  "/compliance": "Compliance",
  "/settings": "Settings",
  "/audit": "Audit Logs",
  "/validation": "Data Validation",
  "/security-converter": "Security Converter",
  "/script-analyzer": "Script Analyzer",
  "/visual-mapper": "Visual Mapper",
  "/performance-advisor": "Performance Advisor",
  "/integrations": "Integrations",
  "/calculator": "Migration Calculator",
  "/rationalization": "App Rationalization",
  "/tiers": "Tier Management",
  "/runbooks": "Runbook Generator",
  "/metadata-harvester": "Metadata Harvester",
  "/usage-analytics": "Usage Analytics",
  "/production-readiness": "Production Readiness",
  "/conversion-metrics": "Conversion Metrics",
  "/ai-assistant": "AI Assistant",
  "/resource-library": "Resource Library",
  "/training": "Training Modules",
  "/schema-drift": "Schema Drift Detection",
  "/playbooks": "Migration Playbooks",
  "/stakeholder-signoff": "Stakeholder Sign-off",
  "/smart-translation": "Smart Translation",
  "/duplicate-detection": "Duplicate Detection",
  "/tco-calculator": "TCO Calculator",
  "/roi-tracker": "Migration ROI Tracker",
  "/qlik-cloud": "Qlik Cloud API",
  "/pbi-deployment": "Power BI Deployment",
};

export function usePageTracking() {
  const [location] = useLocation();
  const { trackPageVisit } = useMostUsed();

  useEffect(() => {
    const title = routeTitles[location];
    if (title) {
      trackPageVisit(location, title);
    }
  }, [location, trackPageVisit]);
}
