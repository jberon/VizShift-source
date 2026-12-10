import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Layers } from "lucide-react";
import type { TestRun } from "./types";

interface VisualDiffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedRun: TestRun | null;
}

export function VisualDiffDialog({ open, onOpenChange, selectedRun }: VisualDiffDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5" />
            Visual Diff View
          </DialogTitle>
          <DialogDescription>
            Compare Qlik and Power BI outputs side by side
          </DialogDescription>
        </DialogHeader>
        {selectedRun && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2 font-medium">
                  <div className="h-3 w-3 rounded-full bg-blue-500" />
                  Qlik Output
                </div>
                <div className="rounded-lg border bg-muted/50 p-4 min-h-[200px] font-mono text-sm">
                  {selectedRun.qlikValue || "No data available"}
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2 font-medium">
                  <div className="h-3 w-3 rounded-full bg-yellow-500" />
                  Power BI Output
                </div>
                <div className="rounded-lg border bg-muted/50 p-4 min-h-[200px] font-mono text-sm">
                  {selectedRun.powerBiValue || "No data available"}
                </div>
              </div>
            </div>
            <div className="rounded-lg border p-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <div className="text-sm font-medium">Variance Analysis</div>
                  <div className="text-sm text-muted-foreground">
                    {selectedRun.discrepancy || "No discrepancy"}
                  </div>
                </div>
                <Badge variant={selectedRun.status === "passed" ? "default" : "destructive"}>
                  {selectedRun.variancePercent !== undefined
                    ? `${selectedRun.variancePercent.toFixed(2)}% variance`
                    : "N/A"}
                </Badge>
              </div>
              {selectedRun.errorMessage && (
                <div className="mt-3 p-3 rounded-md bg-red-50 dark:bg-red-950/20 text-red-600 dark:text-red-400 text-sm">
                  <strong>Error:</strong> {selectedRun.errorMessage}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
