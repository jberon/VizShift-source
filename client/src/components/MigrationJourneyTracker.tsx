import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Target,
  Shield,
  ListChecks,
  Zap,
  FileCheck,
  Rocket,
  Users,
  ChevronRight,
} from "lucide-react";
import {
  CANONICAL_MIGRATION_STAGES,
  type MigrationStageId,
} from "@/lib/migrationStages";

/**
 * @deprecated RETIRED — not mounted anywhere in the app (referenced only by its
 * own test file). The canonical, user-facing migration journey is the 7-stage
 * Migration Command Center (`client/src/pages/MigrationCommandCenter.tsx`).
 *
 * This component previously carried a divergent 5-phase model
 * (Discovery/Assessment/Conversion/Validation/Go-Live) that contradicted the
 * canonical 7 stages. It now renders strictly off CANONICAL_MIGRATION_STAGES
 * (`@/lib/migrationStages`) so, if it is ever revived, it cannot reintroduce a
 * conflicting progress model. Do not re-add hardcoded stage lists here.
 */

const STAGE_ICONS: Record<MigrationStageId, React.ElementType> = {
  discovery: Target,
  assessment: Shield,
  planning: ListChecks,
  conversion: Zap,
  validation: FileCheck,
  deployment: Rocket,
  adoption: Users,
};

type PhaseStatus = "completed" | "in-progress" | "upcoming";

interface MigrationJourneyTrackerProps {
  currentPhase?: MigrationStageId;
  compact?: boolean;
}

export function MigrationJourneyTracker({
  currentPhase = "discovery",
  compact = false,
}: MigrationJourneyTrackerProps) {
  const currentIndex = Math.max(
    0,
    CANONICAL_MIGRATION_STAGES.findIndex((s) => s.id === currentPhase)
  );

  const phases = CANONICAL_MIGRATION_STAGES.map((stage, index) => ({
    ...stage,
    icon: STAGE_ICONS[stage.id],
    status: (index < currentIndex
      ? "completed"
      : index === currentIndex
        ? "in-progress"
        : "upcoming") as PhaseStatus,
  }));

  const getStatusColor = (status: PhaseStatus) => {
    switch (status) {
      case "completed": return "bg-green-500";
      case "in-progress": return "bg-primary";
      default: return "bg-muted";
    }
  };

  const getStatusBadge = (status: PhaseStatus) => {
    switch (status) {
      case "completed": return { variant: "secondary" as const, className: "bg-green-100 text-green-700" };
      case "in-progress": return { variant: "default" as const, className: "" };
      default: return { variant: "outline" as const, className: "text-muted-foreground" };
    }
  };

  if (compact) {
    return (
      <div className="flex items-center gap-1" data-testid="migration-journey-compact">
        {phases.map((phase, index) => {
          const Icon = phase.icon;
          const isActive = phase.status === "in-progress";
          const isCompleted = phase.status === "completed";
          
          return (
            <div key={phase.id} className="flex items-center">
              <div 
                className={`flex items-center gap-1 px-2 py-1 rounded-md transition-colors ${
                  isActive ? "bg-primary/10 text-primary" : 
                  isCompleted ? "text-green-600" : "text-muted-foreground"
                }`}
                title={phase.description}
              >
                <Icon className="h-4 w-4" />
                <span className="text-xs font-medium hidden sm:inline">{phase.name}</span>
              </div>
              {index < phases.length - 1 && (
                <ChevronRight className="h-4 w-4 text-muted-foreground/50" />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <Card data-testid="migration-journey-tracker">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Rocket className="h-4 w-4" />
          Migration Journey
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="relative">
          <div className="absolute left-5 top-0 bottom-0 w-0.5 bg-muted" />
          <div className="space-y-4">
            {phases.map((phase) => {
              const Icon = phase.icon;
              const badgeProps = getStatusBadge(phase.status);
              
              return (
                <div 
                  key={phase.id} 
                  className="relative flex items-start gap-4 pl-2"
                  data-testid={`journey-phase-${phase.id}`}
                >
                  <div className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${getStatusColor(phase.status)} text-white`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0 pt-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{phase.name}</span>
                      <Badge {...badgeProps} className={`text-xs ${badgeProps.className}`}>
                        {phase.status === "completed" ? "Done" : 
                         phase.status === "in-progress" ? "In Progress" : "Upcoming"}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{phase.description}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
