import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { TimelineGenerateResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Calendar,
  Download,
  Play,
  Clock,
  Users,
  Target,
  CheckCircle,
  ArrowRight,
  ChevronRight,
  Flag,
  Milestone,
  Settings,
} from "lucide-react";
import { exportToHTML } from "@/lib/exportUtils";

interface Phase {
  id: string;
  name: string;
  color: string;
  startWeek: number;
  duration: number;
  tasks: PhaseTask[];
  dependencies: string[];
}

interface PhaseTask {
  id: string;
  name: string;
  startWeek: number;
  duration: number;
  assigned: string;
  status: "not-started" | "in-progress" | "completed";
}

interface MilestoneItem {
  id: string;
  name: string;
  week: number;
  type: "decision" | "delivery" | "review" | "go-live";
}

interface TimelineConfig {
  projectName: string;
  startDate: string;
  totalApps: number;
  complexity: "low" | "medium" | "high";
  teamSize: number;
  parallelStreams: number;
}

const getDefaultPhases = (config: TimelineConfig): Phase[] => {
  const complexityMultiplier = config.complexity === "low" ? 0.7 : config.complexity === "high" ? 1.5 : 1;
  const teamMultiplier = Math.max(0.5, 1 - (config.teamSize - 4) * 0.05);
  const appsMultiplier = Math.max(1, config.totalApps / 100);
  
  const baseDuration = (weeks: number) => Math.ceil(weeks * complexityMultiplier * teamMultiplier * appsMultiplier);

  return [
    {
      id: "discovery",
      name: "Discovery & Assessment",
      color: "bg-blue-500",
      startWeek: 1,
      duration: baseDuration(3),
      dependencies: [],
      tasks: [
        { id: "d1", name: "Environment scanning", startWeek: 1, duration: 1, assigned: "Technical Lead", status: "not-started" },
        { id: "d2", name: "Metadata harvesting", startWeek: 1, duration: 2, assigned: "Data Team", status: "not-started" },
        { id: "d3", name: "Readiness assessment", startWeek: 2, duration: 1, assigned: "Migration Lead", status: "not-started" },
        { id: "d4", name: "Data quality analysis", startWeek: 2, duration: 2, assigned: "Data Team", status: "not-started" },
        { id: "d5", name: "Stakeholder interviews", startWeek: 1, duration: 2, assigned: "Project Manager", status: "not-started" },
      ],
    },
    {
      id: "planning",
      name: "Planning & Design",
      color: "bg-purple-500",
      startWeek: baseDuration(3) + 1,
      duration: baseDuration(4),
      dependencies: ["discovery"],
      tasks: [
        { id: "p1", name: "App rationalization", startWeek: baseDuration(3) + 1, duration: 2, assigned: "Business Analyst", status: "not-started" },
        { id: "p2", name: "Tier management", startWeek: baseDuration(3) + 1, duration: 1, assigned: "Migration Lead", status: "not-started" },
        { id: "p3", name: "Architecture design", startWeek: baseDuration(3) + 2, duration: 2, assigned: "Technical Lead", status: "not-started" },
        { id: "p4", name: "Security planning", startWeek: baseDuration(3) + 2, duration: 2, assigned: "Security Team", status: "not-started" },
        { id: "p5", name: "Resource allocation", startWeek: baseDuration(3) + 3, duration: 1, assigned: "Project Manager", status: "not-started" },
        { id: "p6", name: "Timeline finalization", startWeek: baseDuration(3) + 4, duration: 1, assigned: "Migration Lead", status: "not-started" },
      ],
    },
    {
      id: "infrastructure",
      name: "Infrastructure Setup",
      color: "bg-cyan-500",
      startWeek: baseDuration(7) + 1,
      duration: baseDuration(2),
      dependencies: ["planning"],
      tasks: [
        { id: "i1", name: "Power BI tenant config", startWeek: baseDuration(7) + 1, duration: 1, assigned: "IT Admin", status: "not-started" },
        { id: "i2", name: "Gateway installation", startWeek: baseDuration(7) + 1, duration: 1, assigned: "Infrastructure", status: "not-started" },
        { id: "i3", name: "Workspace creation", startWeek: baseDuration(7) + 2, duration: 1, assigned: "IT Admin", status: "not-started" },
        { id: "i4", name: "Security group setup", startWeek: baseDuration(7) + 2, duration: 1, assigned: "Security Team", status: "not-started" },
      ],
    },
    {
      id: "wave1",
      name: "Wave 1: Pilot Migration",
      color: "bg-green-500",
      startWeek: baseDuration(9) + 1,
      duration: baseDuration(4),
      dependencies: ["infrastructure"],
      tasks: [
        { id: "w1-1", name: "Pilot app selection (5-10 apps)", startWeek: baseDuration(9) + 1, duration: 1, assigned: "Business Analyst", status: "not-started" },
        { id: "w1-2", name: "ETL conversion", startWeek: baseDuration(9) + 1, duration: 2, assigned: "Data Team", status: "not-started" },
        { id: "w1-3", name: "Report conversion", startWeek: baseDuration(9) + 2, duration: 2, assigned: "Report Developers", status: "not-started" },
        { id: "w1-4", name: "UAT testing", startWeek: baseDuration(9) + 3, duration: 2, assigned: "QA Team", status: "not-started" },
        { id: "w1-5", name: "User training", startWeek: baseDuration(9) + 3, duration: 1, assigned: "Training Team", status: "not-started" },
      ],
    },
    {
      id: "wave2",
      name: "Wave 2: Core Migration",
      color: "bg-orange-500",
      startWeek: baseDuration(13) + 1,
      duration: baseDuration(8),
      dependencies: ["wave1"],
      tasks: [
        { id: "w2-1", name: "High-priority apps conversion", startWeek: baseDuration(13) + 1, duration: 4, assigned: "Report Developers", status: "not-started" },
        { id: "w2-2", name: "Data model optimization", startWeek: baseDuration(13) + 2, duration: 3, assigned: "Data Team", status: "not-started" },
        { id: "w2-3", name: "RLS implementation", startWeek: baseDuration(13) + 4, duration: 2, assigned: "Security Team", status: "not-started" },
        { id: "w2-4", name: "Performance tuning", startWeek: baseDuration(13) + 5, duration: 2, assigned: "Technical Lead", status: "not-started" },
        { id: "w2-5", name: "UAT testing", startWeek: baseDuration(13) + 6, duration: 2, assigned: "QA Team", status: "not-started" },
        { id: "w2-6", name: "User training", startWeek: baseDuration(13) + 7, duration: 2, assigned: "Training Team", status: "not-started" },
      ],
    },
    {
      id: "wave3",
      name: "Wave 3: Complete Migration",
      color: "bg-amber-500",
      startWeek: baseDuration(21) + 1,
      duration: baseDuration(6),
      dependencies: ["wave2"],
      tasks: [
        { id: "w3-1", name: "Remaining apps conversion", startWeek: baseDuration(21) + 1, duration: 4, assigned: "Report Developers", status: "not-started" },
        { id: "w3-2", name: "Legacy cleanup", startWeek: baseDuration(21) + 3, duration: 2, assigned: "Data Team", status: "not-started" },
        { id: "w3-3", name: "Final UAT", startWeek: baseDuration(21) + 4, duration: 2, assigned: "QA Team", status: "not-started" },
        { id: "w3-4", name: "Documentation update", startWeek: baseDuration(21) + 5, duration: 1, assigned: "Technical Writer", status: "not-started" },
      ],
    },
    {
      id: "golive",
      name: "Go-Live & Stabilization",
      color: "bg-red-500",
      startWeek: baseDuration(27) + 1,
      duration: baseDuration(3),
      dependencies: ["wave3"],
      tasks: [
        { id: "g1", name: "Final cutover", startWeek: baseDuration(27) + 1, duration: 1, assigned: "Migration Lead", status: "not-started" },
        { id: "g2", name: "Qlik decommission", startWeek: baseDuration(27) + 2, duration: 1, assigned: "IT Admin", status: "not-started" },
        { id: "g3", name: "Hypercare support", startWeek: baseDuration(27) + 1, duration: 3, assigned: "Support Team", status: "not-started" },
        { id: "g4", name: "Knowledge transfer", startWeek: baseDuration(27) + 2, duration: 2, assigned: "Training Team", status: "not-started" },
        { id: "g5", name: "Project closeout", startWeek: baseDuration(27) + 3, duration: 1, assigned: "Project Manager", status: "not-started" },
      ],
    },
  ];
};

const getDefaultMilestones = (phases: Phase[]): MilestoneItem[] => {
  const milestones: MilestoneItem[] = [];
  
  phases.forEach((phase, idx) => {
    if (phase.id === "discovery") {
      milestones.push({ id: "m1", name: "Assessment Complete", week: phase.startWeek + phase.duration, type: "review" });
    } else if (phase.id === "planning") {
      milestones.push({ id: "m2", name: "Planning Approved", week: phase.startWeek + phase.duration, type: "decision" });
    } else if (phase.id === "infrastructure") {
      milestones.push({ id: "m3", name: "Environment Ready", week: phase.startWeek + phase.duration, type: "delivery" });
    } else if (phase.id === "wave1") {
      milestones.push({ id: "m4", name: "Pilot Go-Live", week: phase.startWeek + phase.duration, type: "go-live" });
    } else if (phase.id === "wave2") {
      milestones.push({ id: "m5", name: "Core Migration Complete", week: phase.startWeek + phase.duration, type: "delivery" });
    } else if (phase.id === "wave3") {
      milestones.push({ id: "m6", name: "Full Migration Complete", week: phase.startWeek + phase.duration, type: "delivery" });
    } else if (phase.id === "golive") {
      milestones.push({ id: "m7", name: "Project Complete", week: phase.startWeek + phase.duration, type: "go-live" });
    }
  });

  return milestones;
};

function getMilestoneColor(type: "decision" | "delivery" | "review" | "go-live") {
  switch (type) {
    case "decision": return "bg-purple-500";
    case "delivery": return "bg-blue-500";
    case "review": return "bg-yellow-500";
    case "go-live": return "bg-green-500";
  }
}

export default function TimelineGenerator() {
  const [config, setConfig] = useState<TimelineConfig>({
    projectName: "Qlik to Power BI Migration",
    startDate: new Date().toISOString().split("T")[0],
    totalApps: 100,
    complexity: "medium",
    teamSize: 6,
    parallelStreams: 2,
  });

  const [phases, setPhases] = useState<Phase[]>(getDefaultPhases(config));
  const [milestones, setMilestones] = useState<MilestoneItem[]>(getDefaultMilestones(phases));
  const [isGenerating, setIsGenerating] = useState(false);

  const totalWeeks = Math.max(...phases.map(p => p.startWeek + p.duration));
  const totalTasks = phases.reduce((acc, p) => acc + p.tasks.length, 0);

  const generateMutation = useMutation<TimelineGenerateResult, Error, TimelineConfig>({
    mutationFn: async (cfg) => {
      const res = await apiRequest("POST", "/api/analytics/timeline-generate", cfg);
      return (await res.json()) as TimelineGenerateResult;
    },
    onSuccess: (data) => {
      setPhases(
        data.phases.map((p) => ({
          ...p,
          tasks: p.tasks.map((t) => ({ ...t, status: "not-started" as const })),
        })),
      );
      setMilestones(data.milestones);
      setIsGenerating(false);
    },
    onError: () => {
      const newPhases = getDefaultPhases(config);
      setPhases(newPhases);
      setMilestones(getDefaultMilestones(newPhases));
      setIsGenerating(false);
    },
  });

  const handleGenerate = () => {
    setIsGenerating(true);
    generateMutation.mutate(config);
  };

  const handleExport = () => {
    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 1200px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #3182ce; padding-bottom: 10px;">Migration Timeline: ${config.projectName}</h1>
        <p style="color: #666;">Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; margin: 30px 0;">
          <div style="background: #ebf8ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #2b6cb0;">${totalWeeks}</div>
            <div style="color: #666;">Total Weeks</div>
          </div>
          <div style="background: #f0fff4; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #276749;">${phases.length}</div>
            <div style="color: #666;">Phases</div>
          </div>
          <div style="background: #faf5ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #6b46c1;">${totalTasks}</div>
            <div style="color: #666;">Tasks</div>
          </div>
          <div style="background: #fffaf0; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #c05621;">${milestones.length}</div>
            <div style="color: #666;">Milestones</div>
          </div>
        </div>

        <h2 style="color: #1a365d; margin-top: 40px;">Project Configuration</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr><td style="padding: 8px; border: 1px solid #e2e8f0;"><strong>Start Date</strong></td><td style="padding: 8px; border: 1px solid #e2e8f0;">${config.startDate}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #e2e8f0;"><strong>Total Applications</strong></td><td style="padding: 8px; border: 1px solid #e2e8f0;">${config.totalApps}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #e2e8f0;"><strong>Complexity</strong></td><td style="padding: 8px; border: 1px solid #e2e8f0;">${config.complexity.toUpperCase()}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #e2e8f0;"><strong>Team Size</strong></td><td style="padding: 8px; border: 1px solid #e2e8f0;">${config.teamSize} members</td></tr>
        </table>

        <h2 style="color: #1a365d; margin-top: 40px;">Phase Summary</h2>
        ${phases.map(phase => `
          <div style="background: #f7fafc; padding: 20px; border-radius: 8px; margin: 15px 0; border-left: 4px solid ${phase.color.replace('bg-', '#').replace('-500', '')};">
            <h3 style="margin: 0 0 10px 0; color: #2d3748;">${phase.name}</h3>
            <div style="color: #666; margin-bottom: 15px;">
              Week ${phase.startWeek} - Week ${phase.startWeek + phase.duration - 1} (${phase.duration} weeks)
            </div>
            <h4 style="margin: 10px 0 5px 0; color: #4a5568;">Tasks:</h4>
            <ul style="margin: 0; padding-left: 20px;">
              ${phase.tasks.map(t => `<li style="margin: 5px 0;">${t.name} - ${t.assigned} (Week ${t.startWeek}, ${t.duration}w)</li>`).join('')}
            </ul>
          </div>
        `).join('')}

        <h2 style="color: #1a365d; margin-top: 40px;">Key Milestones</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Milestone</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Week</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Type</th>
            </tr>
          </thead>
          <tbody>
            ${milestones.map(m => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${m.name}</td>
                <td style="padding: 12px;">Week ${m.week}</td>
                <td style="padding: 12px;">${m.type.toUpperCase()}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <div style="margin-top: 40px; text-align: center; color: #a0aec0; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, "migration-timeline.html");
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <Calendar className="h-8 w-8 text-primary" />
            Migration Timeline Generator
          </h1>
          <p className="text-muted-foreground mt-1">
            Generate visual Gantt-style timelines based on complexity and resources
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={handleGenerate}
            disabled={isGenerating}
            data-testid="button-generate-timeline"
          >
            {isGenerating ? (
              <>
                <Settings className="mr-2 h-4 w-4 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Play className="mr-2 h-4 w-4" />
                Generate Timeline
              </>
            )}
          </Button>
          <Button onClick={handleExport} data-testid="button-export-timeline">
            <Download className="mr-2 h-4 w-4" />
            Export Timeline
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-900/30">
                <Clock className="h-6 w-6 text-blue-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{totalWeeks}</div>
                <div className="text-sm text-muted-foreground">Total Weeks</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-100 dark:bg-purple-900/30">
                <Target className="h-6 w-6 text-purple-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{phases.length}</div>
                <div className="text-sm text-muted-foreground">Phases</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-green-100 dark:bg-green-900/30">
                <CheckCircle className="h-6 w-6 text-green-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{totalTasks}</div>
                <div className="text-sm text-muted-foreground">Tasks</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-100 dark:bg-orange-900/30">
                <Flag className="h-6 w-6 text-orange-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{milestones.length}</div>
                <div className="text-sm text-muted-foreground">Milestones</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5" />
            Timeline Configuration
          </CardTitle>
          <CardDescription>Adjust parameters to generate a customized migration timeline</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="projectName">Project Name</Label>
              <Input
                id="projectName"
                value={config.projectName}
                onChange={(e) => setConfig({ ...config, projectName: e.target.value })}
                data-testid="input-project-name"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="startDate">Start Date</Label>
              <Input
                id="startDate"
                type="date"
                value={config.startDate}
                onChange={(e) => setConfig({ ...config, startDate: e.target.value })}
                data-testid="input-start-date"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="totalApps">Total Applications</Label>
              <Input
                id="totalApps"
                type="number"
                value={config.totalApps}
                onChange={(e) => setConfig({ ...config, totalApps: parseInt(e.target.value) || 0 })}
                data-testid="input-total-apps"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="complexity">Overall Complexity</Label>
              <Select
                value={config.complexity}
                onValueChange={(value: "low" | "medium" | "high") => setConfig({ ...config, complexity: value })}
              >
                <SelectTrigger id="complexity" data-testid="select-complexity">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low - Simple apps, minimal ETL</SelectItem>
                  <SelectItem value="medium">Medium - Mixed complexity</SelectItem>
                  <SelectItem value="high">High - Complex ETL, custom logic</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Team Size: {config.teamSize} members</Label>
              <Slider
                value={[config.teamSize]}
                onValueChange={(value) => setConfig({ ...config, teamSize: value[0] })}
                min={2}
                max={20}
                step={1}
                data-testid="slider-team-size"
              />
            </div>

            <div className="space-y-2">
              <Label>Parallel Streams: {config.parallelStreams}</Label>
              <Slider
                value={[config.parallelStreams]}
                onValueChange={(value) => setConfig({ ...config, parallelStreams: value[0] })}
                min={1}
                max={5}
                step={1}
                data-testid="slider-parallel-streams"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Migration Timeline (Gantt View)</CardTitle>
          <CardDescription>Visual representation of phases and milestones</CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="w-full">
            <div className="min-w-[1200px]">
              <div className="flex items-center gap-2 mb-4 border-b pb-2">
                <div className="w-48 flex-shrink-0 font-medium text-sm">Phase</div>
                <div className="flex-1 flex">
                  {Array.from({ length: Math.ceil(totalWeeks / 4) }, (_, i) => (
                    <div key={i} className="flex-1 text-center text-xs text-muted-foreground border-l first:border-l-0 py-1">
                      Month {i + 1}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {phases.map((phase) => (
                  <div key={phase.id} className="flex items-center gap-2" data-testid={`phase-row-${phase.id}`}>
                    <div className="w-48 flex-shrink-0">
                      <div className="flex items-center gap-2">
                        <div className={`w-3 h-3 rounded-full ${phase.color}`} />
                        <span className="text-sm font-medium truncate">{phase.name}</span>
                      </div>
                      <div className="text-xs text-muted-foreground ml-5">
                        Week {phase.startWeek} - {phase.startWeek + phase.duration - 1}
                      </div>
                    </div>
                    <div className="flex-1 relative h-8">
                      <div className="absolute inset-0 flex">
                        {Array.from({ length: totalWeeks }, (_, i) => (
                          <div
                            key={i}
                            className={`flex-1 border-l first:border-l-0 ${
                              i % 4 === 0 ? "border-muted-foreground/30" : "border-muted/30"
                            }`}
                          />
                        ))}
                      </div>
                      <div
                        className={`absolute top-1 h-6 rounded ${phase.color} opacity-80`}
                        style={{
                          left: `${((phase.startWeek - 1) / totalWeeks) * 100}%`,
                          width: `${(phase.duration / totalWeeks) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}

                <div className="flex items-center gap-2 pt-4 border-t">
                  <div className="w-48 flex-shrink-0">
                    <span className="text-sm font-medium flex items-center gap-2">
                      <Milestone className="h-4 w-4" />
                      Milestones
                    </span>
                  </div>
                  <div className="flex-1 relative h-8">
                    <div className="absolute inset-0 flex">
                      {Array.from({ length: totalWeeks }, (_, i) => (
                        <div
                          key={i}
                          className={`flex-1 border-l first:border-l-0 ${
                            i % 4 === 0 ? "border-muted-foreground/30" : "border-muted/30"
                          }`}
                        />
                      ))}
                    </div>
                    {milestones.map((milestone) => (
                      <div
                        key={milestone.id}
                        className="absolute top-0 transform -translate-x-1/2"
                        style={{ left: `${((milestone.week - 0.5) / totalWeeks) * 100}%` }}
                        title={milestone.name}
                        data-testid={`milestone-${milestone.id}`}
                      >
                        <div className={`w-4 h-4 rotate-45 ${getMilestoneColor(milestone.type)}`} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-center gap-6 mt-6 pt-4 border-t">
                <div className="flex items-center gap-2 text-xs">
                  <div className="w-3 h-3 rotate-45 bg-purple-500" />
                  <span>Decision</span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <div className="w-3 h-3 rotate-45 bg-blue-500" />
                  <span>Delivery</span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <div className="w-3 h-3 rotate-45 bg-yellow-500" />
                  <span>Review</span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <div className="w-3 h-3 rotate-45 bg-green-500" />
                  <span>Go-Live</span>
                </div>
              </div>
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Phase Details</CardTitle>
          <CardDescription>Detailed breakdown of each migration phase</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {phases.map((phase) => (
              <details key={phase.id} className="group" data-testid={`phase-details-${phase.id}`}>
                <summary className="flex items-center justify-between p-4 rounded-lg border cursor-pointer hover-elevate">
                  <div className="flex items-center gap-3">
                    <div className={`w-4 h-4 rounded ${phase.color}`} />
                    <span className="font-medium">{phase.name}</span>
                    <Badge variant="outline">
                      Week {phase.startWeek} - {phase.startWeek + phase.duration - 1}
                    </Badge>
                    <Badge variant="secondary">{phase.tasks.length} tasks</Badge>
                  </div>
                  <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
                </summary>
                <div className="mt-2 ml-7 space-y-2">
                  {phase.tasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex items-center justify-between p-3 rounded-lg bg-muted/50"
                    >
                      <div className="flex items-center gap-3">
                        <CheckCircle className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm">{task.name}</span>
                      </div>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {task.assigned}
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          Week {task.startWeek}, {task.duration}w
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="bg-primary/5 border-primary/20">
        <CardContent className="pt-6">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
              <Target className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold">Ready to start your migration?</h3>
              <p className="text-sm text-muted-foreground">
                Use the Tier Management tool to organize your applications by migration priority.
              </p>
            </div>
            <Button asChild data-testid="button-go-to-tiers">
              <a href="/tiers">
                Manage Tiers
                <ArrowRight className="ml-2 h-4 w-4" />
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
