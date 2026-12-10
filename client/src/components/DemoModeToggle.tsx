import { useDemoMode } from "@/contexts/DemoModeContext";
import { Button } from "@/components/ui/button";
import { FlaskConical } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export function DemoModeToggle() {
  const { isDemoMode, toggleDemoMode, isLocked } = useDemoMode();

  // On the downloaded on-prem build there is no demo mode to toggle —
  // hide the button entirely.
  if (!isLocked) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={isDemoMode ? "default" : "ghost"}
          size="icon"
          onClick={toggleDemoMode}
          className={isDemoMode ? "bg-amber-500 hover:bg-amber-600 text-white" : ""}
          data-testid="button-demo-mode"
        >
          <FlaskConical className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}>
        <p>{isDemoMode ? "Disable Demo Mode" : "Enable Demo Mode"}</p>
      </TooltipContent>
    </Tooltip>
  );
}
