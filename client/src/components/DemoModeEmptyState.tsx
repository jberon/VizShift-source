import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Database, ToggleRight } from "lucide-react";

interface DemoModeEmptyStateProps {
  title?: string;
  description?: string;
  featureName?: string;
}

export function DemoModeEmptyState({ 
  title = "No Data Available",
  description,
  featureName = "this feature"
}: DemoModeEmptyStateProps) {
  const { isDemoMode, toggleDemoMode, isLocked } = useDemoMode();
  void toggleDemoMode;

  if (isDemoMode) {
    return null;
  }

  return (
    <div className="flex items-center justify-center min-h-[400px] p-6" data-testid="demo-mode-empty-state">
      <Card className="max-w-md text-center">
        <CardHeader>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <Database className="h-6 w-6 text-muted-foreground" />
          </div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>
            {description || `Connect your data source to populate ${featureName}. Until then this view will stay empty.`}
          </CardDescription>
        </CardHeader>
        {isLocked && (
          <CardContent>
            <p className="text-xs text-muted-foreground">
              <ToggleRight className="inline h-3 w-3 mr-1" />
              Online preview is locked to demo data — download VizShift to connect your own database.
            </p>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
