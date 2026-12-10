import { HelpCircle } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface HelpTooltipProps {
  content: string;
  side?: "top" | "right" | "bottom" | "left";
  className?: string;
}

export function HelpTooltip({ content, side = "top", className = "" }: HelpTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button 
          className={`inline-flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors ${className}`}
          data-testid="help-tooltip-trigger"
          aria-label="Help information"
          type="button"
        >
          <HelpCircle className="h-4 w-4" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-xs text-sm">
        <p>{content}</p>
      </TooltipContent>
    </Tooltip>
  );
}

export const metricHelp: Record<string, string> = {
  "adoption-score": "Overall percentage of users actively using the migrated Power BI reports compared to licensed users.",
  "conversion-rate": "Percentage of Qlik dashboards successfully converted to Power BI format without errors.",
  "dax-coverage": "Percentage of Qlik expressions that were automatically translated to DAX without manual intervention.",
  "data-accuracy": "Percentage of data values that match exactly between source Qlik and target Power BI.",
  "roi": "Return on Investment calculated from licensing cost savings, productivity gains, and implementation costs.",
  "complexity-score": "Weighted score based on data sources, expressions, visualizations, and security rules in a dashboard.",
  "risk-score": "Assessment of migration risk based on complexity, dependencies, and business criticality.",
  "license-utilization": "Percentage of purchased licenses actively being used by employees.",
  "refresh-performance": "Time taken for Power BI to complete a full data refresh compared to Qlik baseline.",
  "query-performance": "Average response time for user queries in Power BI compared to equivalent Qlik queries.",
  "user-engagement": "Composite score of logins, report views, and interactions per user per week.",
  "compliance-score": "Percentage of data governance policies being met across all migrated assets.",
};

export function MetricHelpTooltip({ metric, side }: { metric: keyof typeof metricHelp; side?: "top" | "right" | "bottom" | "left" }) {
  return <HelpTooltip content={metricHelp[metric] || "No help available for this metric."} side={side} />;
}
