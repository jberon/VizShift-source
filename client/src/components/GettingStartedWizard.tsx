import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { 
  Upload, 
  ArrowRight, 
  CheckCircle, 
  FileText, 
  BarChart3, 
  Rocket,
  X,
  Sparkles
} from "lucide-react";
import { Link } from "wouter";

interface WizardStep {
  id: number;
  title: string;
  description: string;
  icon: React.ElementType;
  action: string;
  link: string;
}

const wizardSteps: WizardStep[] = [
  {
    id: 1,
    title: "Upload Your First Qlik File",
    description: "Start by uploading a QVD, QVW, or QVF file from your Qlik environment. Our system will automatically analyze the structure and prepare it for conversion.",
    icon: Upload,
    action: "Go to Upload",
    link: "/upload"
  },
  {
    id: 2,
    title: "Review Conversion Results",
    description: "After conversion, review the detailed report showing field mappings, expression translations, and any items that need attention.",
    icon: FileText,
    action: "View Reports",
    link: "/reports"
  },
  {
    id: 3,
    title: "Explore Analytics & Insights",
    description: "Use the dashboard to track your migration progress, view adoption metrics, and access powerful analytics to guide your migration strategy.",
    icon: BarChart3,
    action: "Open Dashboard",
    link: "/command-center"
  },
  {
    id: 4,
    title: "Plan Your Migration",
    description: "Use our assessment tools to analyze your Qlik environment, calculate ROI, and create a comprehensive migration roadmap.",
    icon: Rocket,
    action: "Start Planning",
    link: "/readiness-assessment"
  }
];

interface GettingStartedWizardProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function GettingStartedWizard({ open, onOpenChange }: GettingStartedWizardProps = {}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<number[]>([]);

  // Controlled or uncontrolled mode
  const isOpen = open !== undefined ? open : internalOpen;
  const setIsOpen = (value: boolean) => {
    if (onOpenChange) {
      onOpenChange(value);
    } else {
      setInternalOpen(value);
    }
  };

  // No auto-popup - user must explicitly trigger the wizard

  const handleStepComplete = (stepId: number) => {
    if (!completedSteps.includes(stepId)) {
      setCompletedSteps([...completedSteps, stepId]);
    }
    if (currentStep < wizardSteps.length - 1) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handleDismiss = () => {
    localStorage.setItem("vizshift-wizard-dismissed", "true");
    setIsOpen(false);
  };

  const progress = (completedSteps.length / wizardSteps.length) * 100;

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="max-w-2xl" data-testid="dialog-getting-started">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              <DialogTitle>Welcome to VizShift</DialogTitle>
            </div>
            <Button 
              variant="ghost" 
              size="icon" 
              onClick={handleDismiss}
              data-testid="button-dismiss-wizard"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <DialogDescription>
            Let's get you started with your Qlik to Power BI migration journey
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Getting Started Progress</span>
              <span className="font-medium">{completedSteps.length} of {wizardSteps.length} steps</span>
            </div>
            <Progress value={progress} className="h-2" data-testid="progress-wizard" />
          </div>

          <div className="grid gap-3">
            {wizardSteps.map((step, index) => {
              const isCompleted = completedSteps.includes(step.id);
              const isCurrent = index === currentStep;
              const Icon = step.icon;

              return (
                <Card 
                  key={step.id}
                  className={`transition-all ${isCurrent ? "border-primary shadow-sm" : ""} ${isCompleted ? "bg-muted/50" : ""}`}
                  data-testid={`card-step-${step.id}`}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start gap-4">
                      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${isCompleted ? "bg-green-500 text-white" : isCurrent ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                        {isCompleted ? (
                          <CheckCircle className="h-5 w-5" />
                        ) : (
                          <Icon className="h-5 w-5" />
                        )}
                      </div>
                      <div className="flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium">{step.title}</h4>
                          {isCompleted && (
                            <Badge variant="secondary" className="text-xs bg-green-100 text-green-700">
                              Completed
                            </Badge>
                          )}
                          {isCurrent && !isCompleted && (
                            <Badge className="text-xs">Current Step</Badge>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground">{step.description}</p>
                        {isCurrent && !isCompleted && (
                          <div className="pt-2">
                            <Link href={step.link}>
                              <Button 
                                size="sm" 
                                className="gap-2"
                                onClick={() => handleStepComplete(step.id)}
                                data-testid={`button-step-${step.id}`}
                              >
                                {step.action}
                                <ArrowRight className="h-4 w-4" />
                              </Button>
                            </Link>
                          </div>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2 border-t">
            <Button variant="ghost" onClick={handleDismiss} data-testid="button-skip-wizard">
              Skip for now
            </Button>
            <p className="text-xs text-muted-foreground">
              You can access this guide anytime from the Help menu
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
