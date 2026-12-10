import { useState } from "react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Button } from "@/components/ui/button";
import { FlaskConical, X } from "lucide-react";

export function DemoModeBanner() {
  const { isDemoMode, isLocked } = useDemoMode();
  // Session-local dismiss for the unlocked (sample-data) variant. The
  // locked portal variant is not dismissible by design.
  const [dismissed, setDismissed] = useState(false);

  if (!isDemoMode || dismissed) return null;

  return (
    <div className="bg-amber-500 dark:bg-amber-600 text-white px-4 py-2 flex items-center justify-center gap-3 text-sm">
      <FlaskConical className="h-4 w-4" />
      <span className="font-medium">Demo Mode Active</span>
      <span className="hidden sm:inline">
        {isLocked
          ? "- Online preview shows sample data. Download to connect your own database."
          : "- Sample data is loaded for demonstration. Manage it in Settings → Sample data."}
      </span>
      {!isLocked && (
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 ml-2 text-white hover:bg-amber-600 dark:hover:bg-amber-700"
          onClick={() => setDismissed(true)}
          data-testid="button-close-demo-banner"
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}
