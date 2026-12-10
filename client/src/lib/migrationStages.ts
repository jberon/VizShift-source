// Single source of truth for the canonical migration journey.
//
// VizShift has exactly ONE user-facing migration journey: the 7-stage
// Migration Command Center (`client/src/pages/MigrationCommandCenter.tsx`).
// Any UI that renders "migration progress" MUST derive its stage identity,
// order, and count from this list so the app can never present two conflicting
// progress models. Presentation-only concerns (icons, colors, per-stage tool
// links) are layered on top of these definitions by each consumer, keyed by id.
//
// Historically two orphaned components carried divergent stage models
// (MigrationJourneyTracker's 5 phases and GuidedConversionFlow's 4 steps).
// They are retired; if revived they must render off this canonical list.

export type MigrationStageId =
  | "discovery"
  | "assessment"
  | "planning"
  | "conversion"
  | "validation"
  | "deployment"
  | "adoption";

export interface CanonicalMigrationStage {
  id: MigrationStageId;
  name: string;
  description: string;
}

export const CANONICAL_MIGRATION_STAGES: CanonicalMigrationStage[] = [
  {
    id: "discovery",
    name: "Discovery",
    description: "Import apps, analyze complexity, map dependencies",
  },
  {
    id: "assessment",
    name: "Assessment",
    description: "Evaluate readiness, identify risks, calculate ROI",
  },
  {
    id: "planning",
    name: "Planning",
    description: "Organize waves, generate runbooks, define success criteria",
  },
  {
    id: "conversion",
    name: "Conversion",
    description: "Convert expressions, transform data models, map visuals",
  },
  {
    id: "validation",
    name: "Validation",
    description: "Test outputs, run regression tests, verify data accuracy",
  },
  {
    id: "deployment",
    name: "Deployment",
    description: "Publish to Power BI, configure refresh, set up governance",
  },
  {
    id: "adoption",
    name: "Adoption",
    description: "Track usage, optimize licenses, ensure user success",
  },
];

export const MIGRATION_STAGE_COUNT = CANONICAL_MIGRATION_STAGES.length;

export const MIGRATION_STAGE_IDS: MigrationStageId[] =
  CANONICAL_MIGRATION_STAGES.map((s) => s.id);

// The 7 stages are grouped into 3 user-facing phases so the front door reads
// as a simple three-act journey (Understand → Convert → Prove it works) while
// the detailed stages live underneath. The phases MUST partition the canonical
// stage list exactly once, in order — asserted by routeRegistry.test.ts.
export type MigrationPhaseId = "understand" | "convert" | "prove";

export interface CanonicalMigrationPhase {
  id: MigrationPhaseId;
  name: string;
  description: string;
  stageIds: MigrationStageId[];
}

export const CANONICAL_MIGRATION_PHASES: CanonicalMigrationPhase[] = [
  {
    id: "understand",
    name: "Understand",
    description: "Know what you have and decide the order",
    stageIds: ["discovery", "assessment", "planning"],
  },
  {
    id: "convert",
    name: "Convert",
    description: "Turn Qlik into Power BI",
    stageIds: ["conversion"],
  },
  {
    id: "prove",
    name: "Prove it works",
    description: "Validate, ship, and make it stick",
    stageIds: ["validation", "deployment", "adoption"],
  },
];

export function phaseForStage(stageId: MigrationStageId): CanonicalMigrationPhase {
  const phase = CANONICAL_MIGRATION_PHASES.find((p) =>
    p.stageIds.includes(stageId)
  );
  // Partition invariant: every canonical stage belongs to exactly one phase.
  if (!phase) throw new Error(`Stage ${stageId} is not assigned to a phase`);
  return phase;
}
