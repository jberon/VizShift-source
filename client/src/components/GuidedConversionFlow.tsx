/**
 * @deprecated RETIRED — rendered only by the retired `Dashboard.tsx`, which
 * redirects to `/command-center`. This is a legacy 4-step onboarding flow
 * (Upload → Convert → Review → Deploy) that predates and is NOT the canonical
 * migration journey. The single, user-facing journey is the 7-stage Migration
 * Command Center (`client/src/pages/MigrationCommandCenter.tsx`), whose stages
 * live in `@/lib/migrationStages`.
 *
 * Do NOT revive this as a "migration progress" model — the 4 steps below are a
 * task-action shortcut list, not migration stages, and reusing them elsewhere
 * would reintroduce a progress model that conflicts with the canonical 7 stages.
 * If a stage tracker is needed, derive it from CANONICAL_MIGRATION_STAGES.
 */
import { Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Upload,
  Zap,
  CheckSquare,
  Rocket,
  ArrowRight,
  ChevronRight,
  Check,
  type LucideIcon,
} from "lucide-react";
import type { DashboardStats, ConversionJob } from "@shared/schema";

interface FlowStep {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  href: string;
  cta: string;
}

const STEPS: FlowStep[] = [
  {
    id: "upload",
    title: "Upload",
    description: "Add your Qlik QVD, QVW, or QVF files.",
    icon: Upload,
    href: "/upload",
    cta: "Upload Qlik files",
  },
  {
    id: "convert",
    title: "Convert",
    description: "We translate Qlik script and expressions to Power BI DAX.",
    icon: Zap,
    href: "/queue",
    cta: "Watch conversions",
  },
  {
    id: "review",
    title: "Review",
    description: "Check the results and anything flagged for a human.",
    icon: CheckSquare,
    href: "/reports",
    cta: "Review results",
  },
  {
    id: "deploy",
    title: "Deploy",
    description: "Publish to Power BI or Microsoft Fabric.",
    icon: Rocket,
    href: "/pbi-deployment",
    cta: "Deploy to Power BI",
  },
];

const ACTIVE_STATUSES = ["pending", "parsing", "converting", "generating"];

function useCurrentStep(): number {
  const { data: jobs } = useQuery<ConversionJob[]>({ queryKey: ["/api/jobs"] });
  const { data: stats } = useQuery<DashboardStats>({ queryKey: ["/api/stats"] });

  const jobList = jobs ?? [];
  const total = jobList.length || (stats?.totalJobs ?? 0);
  const active = jobList.filter((j) => ACTIVE_STATUSES.includes(j.status)).length;
  const completed =
    stats?.completedJobs ?? jobList.filter((j) => j.status === "completed").length;

  if (total === 0) return 0; // Upload
  if (active > 0) return 1; // Convert
  if (completed > 0) return 2; // Review
  return 1; // Jobs exist but none active/complete (e.g. all failed) — back to the queue
}

type StepState = "done" | "current" | "upcoming";

function stepStateFor(index: number, current: number): StepState {
  if (index < current) return "done";
  if (index === current) return "current";
  return "upcoming";
}

export function GuidedConversionFlow({ compact = false }: { compact?: boolean }) {
  const current = useCurrentStep();
  const currentStep = STEPS[current];

  if (compact) {
    return (
      <div
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        data-testid="guided-flow-compact"
      >
        <div className="flex items-center gap-1 flex-wrap">
          {STEPS.map((step, i) => {
            const state = stepStateFor(i, current);
            const Icon = step.icon;
            return (
              <Fragment key={step.id}>
                <div
                  className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${
                    state === "current"
                      ? "bg-primary/10 text-primary"
                      : state === "done"
                        ? "text-green-600 dark:text-green-400"
                        : "text-muted-foreground"
                  }`}
                  title={step.description}
                  data-testid={`flow-pill-${step.id}`}
                >
                  {state === "done" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" />
                  )}
                  <span>{step.title}</span>
                </div>
                {i < STEPS.length - 1 && (
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/40" />
                )}
              </Fragment>
            );
          })}
        </div>
        <Link href={currentStep.href}>
          <Button
            variant="outline"
            size="sm"
            className="gap-2 shrink-0"
            data-testid="button-flow-cta"
          >
            {currentStep.cta}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <Card data-testid="guided-flow">
      <CardContent className="p-8 md:p-10">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-medium text-primary" data-testid="text-flow-eyebrow">
            Get started
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight" data-testid="text-flow-title">
            Convert Qlik to Power BI in four steps
          </h2>
          <p className="mt-2 text-muted-foreground" data-testid="text-flow-subtitle">
            Upload your dashboards and VizShift handles the translation. Follow the
            path below — we'll show you the next step every time.
          </p>
        </div>

        <div className="mx-auto mt-10 flex max-w-4xl flex-col md:flex-row md:items-start">
          {STEPS.map((step, i) => {
            const state = stepStateFor(i, current);
            const Icon = step.icon;
            return (
              <div key={step.id} className="contents md:flex md:flex-1 md:items-start">
                <div
                  className="flex items-start gap-4 py-3 md:flex-col md:items-center md:gap-2 md:py-0 md:text-center"
                  data-testid={`flow-step-${step.id}`}
                >
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                      state === "done"
                        ? "bg-green-600 text-white"
                        : state === "current"
                          ? "bg-primary text-primary-foreground ring-4 ring-primary/20"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {state === "done" ? (
                      <Check className="h-5 w-5" />
                    ) : (
                      <Icon className="h-5 w-5" />
                    )}
                  </div>
                  <div className="md:mt-1 md:px-2">
                    <div className="flex items-center gap-2 md:justify-center">
                      <span className="font-semibold">{step.title}</span>
                      {state === "current" && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                          You're here
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {step.description}
                    </p>
                  </div>
                </div>
                {i < STEPS.length - 1 && (
                  <div
                    className={`ml-[21px] my-1 h-6 w-0.5 md:mx-0 md:mt-[22px] md:h-0.5 md:w-auto md:flex-1 ${
                      i < current ? "bg-green-600" : "bg-border"
                    }`}
                  />
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-10 flex justify-center">
          <Link href={currentStep.href}>
            <Button size="lg" className="gap-2" data-testid="button-flow-cta">
              {currentStep.cta}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
