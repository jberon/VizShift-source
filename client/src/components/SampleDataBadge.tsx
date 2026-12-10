import { useDemoMode } from "@/contexts/DemoModeContext";
import { Badge } from "@/components/ui/badge";
import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/utils";

interface SampleDataBadgeProps {
  className?: string;
  testId?: string;
}

/**
 * Self-gating "Sample data" indicator. Renders nothing outside demo mode, so it
 * can be dropped next to any card/row/heading that is populated from demo/seed
 * data — the label only appears when that illustrative content is actually shown.
 */
export function SampleDataBadge({ className, testId = "badge-sample-data" }: SampleDataBadgeProps) {
  const { isDemoMode } = useDemoMode();

  if (!isDemoMode) return null;

  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
        className,
      )}
      data-testid={testId}
    >
      <FlaskConical className="h-3 w-3" />
      Sample data
    </Badge>
  );
}
