import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  BookOpen, 
  Search, 
  Play, 
  Download, 
  CheckCircle,
  Circle,
  Cloud,
  Server,
  Layers,
  Clock,
  Users,
  FileText,
  ArrowRight,
  Copy,
  Sparkles
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { SampleDataBadge } from "@/components/SampleDataBadge";
import { DemoModeEmptyState } from "@/components/DemoModeEmptyState";

interface PlaybookTemplate {
  id: string;
  name: string;
  description: string;
  scenario: "cloud_to_cloud" | "on_prem_to_fabric" | "hybrid" | "qlik_sense" | "qlikview";
  estimatedDuration: string;
  complexity: "simple" | "moderate" | "complex";
  phases: PlaybookPhase[];
  tags: string[];
}

interface PlaybookPhase {
  id: string;
  name: string;
  duration: string;
  tasks: PlaybookTask[];
}

interface PlaybookTask {
  id: string;
  title: string;
  description: string;
  assignee: string;
  completed: boolean;
}

const demoPlaybooks: PlaybookTemplate[] = [
  {
    id: "1",
    name: "Qlik Cloud to Power BI Service",
    description: "Complete migration from Qlik Cloud to Power BI Service with automated metadata extraction and deployment.",
    scenario: "cloud_to_cloud",
    estimatedDuration: "4-6 weeks",
    complexity: "moderate",
    tags: ["SaaS", "Cloud", "Automated"],
    phases: [
      {
        id: "p1",
        name: "Discovery & Assessment",
        duration: "1 week",
        tasks: [
          { id: "t1", title: "Connect to Qlik Cloud API", description: "Configure API credentials and establish connection", assignee: "Data Engineer", completed: true },
          { id: "t2", title: "Inventory all apps and data sources", description: "Extract complete list of Qlik Sense apps", assignee: "Analyst", completed: true },
          { id: "t3", title: "Document data refresh schedules", description: "Map existing refresh schedules for migration", assignee: "Analyst", completed: false },
          { id: "t4", title: "Identify user access patterns", description: "Review usage analytics and access logs", assignee: "Admin", completed: false }
        ]
      },
      {
        id: "p2",
        name: "Conversion & Testing",
        duration: "2-3 weeks",
        tasks: [
          { id: "t5", title: "Convert QVF to PBIX", description: "Run automated conversion for all apps", assignee: "Data Engineer", completed: false },
          { id: "t6", title: "Validate DAX translations", description: "Review and test converted expressions", assignee: "Analyst", completed: false },
          { id: "t7", title: "Reconcile data outputs", description: "Compare Qlik vs Power BI results", assignee: "QA", completed: false },
          { id: "t8", title: "User acceptance testing", description: "Stakeholder review and sign-off", assignee: "Business Owner", completed: false }
        ]
      },
      {
        id: "p3",
        name: "Deployment & Cutover",
        duration: "1 week",
        tasks: [
          { id: "t9", title: "Configure Power BI workspace", description: "Set up workspaces, roles, and permissions", assignee: "Admin", completed: false },
          { id: "t10", title: "Deploy PBIX files", description: "Publish reports to Power BI Service", assignee: "Data Engineer", completed: false },
          { id: "t11", title: "Configure gateway connections", description: "Set up on-premises data gateway if needed", assignee: "Data Engineer", completed: false },
          { id: "t12", title: "User training and cutover", description: "End-user training and production switch", assignee: "Training Lead", completed: false }
        ]
      }
    ]
  },
  {
    id: "2",
    name: "On-Premises to Microsoft Fabric",
    description: "Migrate from Qlik Sense Enterprise on-premises to Microsoft Fabric with lakehouse integration.",
    scenario: "on_prem_to_fabric",
    estimatedDuration: "8-12 weeks",
    complexity: "complex",
    tags: ["Enterprise", "Fabric", "Lakehouse"],
    phases: [
      {
        id: "p1",
        name: "Infrastructure Setup",
        duration: "2 weeks",
        tasks: [
          { id: "t1", title: "Provision Fabric capacity", description: "Set up Microsoft Fabric workspace and capacity", assignee: "Cloud Admin", completed: false },
          { id: "t2", title: "Configure Lakehouse", description: "Create and configure Fabric Lakehouse", assignee: "Data Engineer", completed: false },
          { id: "t3", title: "Set up data pipelines", description: "Create data movement pipelines from on-prem sources", assignee: "Data Engineer", completed: false },
          { id: "t4", title: "Network and security setup", description: "Configure ExpressRoute or VPN connectivity", assignee: "Network Admin", completed: false }
        ]
      },
      {
        id: "p2",
        name: "Data Migration",
        duration: "3-4 weeks",
        tasks: [
          { id: "t5", title: "Extract QVD files", description: "Export all QVD files from Qlik environment", assignee: "Data Engineer", completed: false },
          { id: "t6", title: "Convert to Delta tables", description: "Transform QVD data to Fabric Delta format", assignee: "Data Engineer", completed: false },
          { id: "t7", title: "Validate data integrity", description: "Row counts and checksums verification", assignee: "QA", completed: false },
          { id: "t8", title: "Optimize storage", description: "Partition and optimize Delta tables", assignee: "Data Engineer", completed: false }
        ]
      },
      {
        id: "p3",
        name: "Semantic Model Development",
        duration: "2-3 weeks",
        tasks: [
          { id: "t9", title: "Create semantic models", description: "Build Power BI semantic models from Lakehouse", assignee: "BI Developer", completed: false },
          { id: "t10", title: "Translate Qlik expressions", description: "Convert Qlik expressions to DAX/SQL", assignee: "BI Developer", completed: false },
          { id: "t11", title: "Build reports and dashboards", description: "Recreate visualizations in Power BI", assignee: "BI Developer", completed: false },
          { id: "t12", title: "Performance tuning", description: "Optimize query performance", assignee: "Data Engineer", completed: false }
        ]
      },
      {
        id: "p4",
        name: "Go-Live",
        duration: "1-2 weeks",
        tasks: [
          { id: "t13", title: "Parallel run validation", description: "Run both systems in parallel for comparison", assignee: "QA", completed: false },
          { id: "t14", title: "Stakeholder sign-off", description: "Obtain formal approval from business owners", assignee: "Project Manager", completed: false },
          { id: "t15", title: "Decommission Qlik", description: "Plan and execute Qlik decommissioning", assignee: "IT Admin", completed: false },
          { id: "t16", title: "Post-migration support", description: "Hypercare period and issue resolution", assignee: "Support Team", completed: false }
        ]
      }
    ]
  },
  {
    id: "3",
    name: "Hybrid Migration (Phased Approach)",
    description: "Gradual migration with both platforms running in parallel, suitable for risk-averse organizations.",
    scenario: "hybrid",
    estimatedDuration: "12-16 weeks",
    complexity: "complex",
    tags: ["Phased", "Low Risk", "Parallel"],
    phases: [
      {
        id: "p1",
        name: "Pilot Selection",
        duration: "1 week",
        tasks: [
          { id: "t1", title: "Identify pilot dashboards", description: "Select 3-5 low-risk dashboards for pilot", assignee: "Project Manager", completed: false },
          { id: "t2", title: "Document success criteria", description: "Define measurable success metrics", assignee: "Business Analyst", completed: false },
          { id: "t3", title: "Stakeholder alignment", description: "Get buy-in from pilot users", assignee: "Project Manager", completed: false }
        ]
      },
      {
        id: "p2",
        name: "Pilot Conversion",
        duration: "2-3 weeks",
        tasks: [
          { id: "t4", title: "Convert pilot dashboards", description: "Migrate selected dashboards to Power BI", assignee: "BI Developer", completed: false },
          { id: "t5", title: "Pilot user testing", description: "Gather feedback from pilot users", assignee: "QA", completed: false },
          { id: "t6", title: "Iterate and improve", description: "Address feedback and refine process", assignee: "BI Developer", completed: false }
        ]
      },
      {
        id: "p3",
        name: "Wave 1 Migration",
        duration: "3-4 weeks",
        tasks: [
          { id: "t7", title: "Migrate Wave 1 dashboards", description: "Convert next batch of dashboards", assignee: "BI Developer", completed: false },
          { id: "t8", title: "Update data sources", description: "Point Power BI to production data", assignee: "Data Engineer", completed: false },
          { id: "t9", title: "User training Wave 1", description: "Train Wave 1 users on Power BI", assignee: "Training Lead", completed: false }
        ]
      },
      {
        id: "p4",
        name: "Subsequent Waves",
        duration: "4-6 weeks",
        tasks: [
          { id: "t10", title: "Execute remaining waves", description: "Continue wave-based migration", assignee: "Migration Team", completed: false },
          { id: "t11", title: "Continuous monitoring", description: "Track adoption and issues", assignee: "Support Team", completed: false },
          { id: "t12", title: "Final cutover", description: "Complete migration and decommission Qlik", assignee: "IT Admin", completed: false }
        ]
      }
    ]
  },
  {
    id: "4",
    name: "QlikView Legacy Migration",
    description: "Specialized playbook for migrating legacy QlikView applications with complex scripting.",
    scenario: "qlikview",
    estimatedDuration: "6-10 weeks",
    complexity: "complex",
    tags: ["Legacy", "QlikView", "Script-Heavy"],
    phases: [
      {
        id: "p1",
        name: "Script Analysis",
        duration: "2 weeks",
        tasks: [
          { id: "t1", title: "Document QVW load scripts", description: "Extract and analyze all load scripts", assignee: "Data Engineer", completed: false },
          { id: "t2", title: "Map data transformations", description: "Document ETL logic in scripts", assignee: "Data Engineer", completed: false },
          { id: "t3", title: "Identify Section Access", description: "Document security model for RLS conversion", assignee: "Security Analyst", completed: false }
        ]
      },
      {
        id: "p2",
        name: "ETL Conversion",
        duration: "3-4 weeks",
        tasks: [
          { id: "t4", title: "Convert scripts to Dataflows", description: "Migrate load scripts to Power Query", assignee: "Data Engineer", completed: false },
          { id: "t5", title: "Implement RLS", description: "Convert Section Access to Power BI RLS", assignee: "BI Developer", completed: false },
          { id: "t6", title: "Test data loading", description: "Validate transformed data matches source", assignee: "QA", completed: false }
        ]
      },
      {
        id: "p3",
        name: "Report Migration",
        duration: "1-2 weeks",
        tasks: [
          { id: "t7", title: "Recreate visualizations", description: "Build Power BI reports matching QlikView", assignee: "BI Developer", completed: false },
          { id: "t8", title: "UAT and sign-off", description: "User acceptance testing", assignee: "Business Owner", completed: false }
        ]
      }
    ]
  }
];

const scenarioIcons = {
  cloud_to_cloud: Cloud,
  on_prem_to_fabric: Layers,
  hybrid: Server,
  qlik_sense: Sparkles,
  qlikview: FileText
};

const scenarioLabels = {
  cloud_to_cloud: "Cloud to Cloud",
  on_prem_to_fabric: "On-Prem to Fabric",
  hybrid: "Hybrid",
  qlik_sense: "Qlik Sense",
  qlikview: "QlikView"
};

const complexityColors = {
  simple: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  moderate: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  complex: "bg-red-500/10 text-red-700 dark:text-red-400"
};

export default function MigrationPlaybooks() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedPlaybook, setSelectedPlaybook] = useState<PlaybookTemplate | null>(null);
  const [taskStatus, setTaskStatus] = useState<Record<string, boolean>>({});

  const playbooks = isDemoMode ? demoPlaybooks : [];

  const filteredPlaybooks = playbooks.filter((playbook) =>
    playbook.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    playbook.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
    playbook.tags.some(tag => tag.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const getPlaybookProgress = (playbook: PlaybookTemplate) => {
    const allTasks = playbook.phases.flatMap(p => p.tasks);
    const completedTasks = allTasks.filter(t => taskStatus[t.id] ?? t.completed);
    return Math.round((completedTasks.length / allTasks.length) * 100);
  };

  const toggleTask = (taskId: string, currentStatus: boolean) => {
    setTaskStatus(prev => ({ ...prev, [taskId]: !currentStatus }));
  };

  const handleExportPlaybook = (playbook: PlaybookTemplate) => {
    const content = playbook.phases.map(phase => 
      `## ${phase.name} (${phase.duration})\n` +
      phase.tasks.map(task => 
        `- [ ] ${task.title}\n  - ${task.description}\n  - Assignee: ${task.assignee}`
      ).join("\n")
    ).join("\n\n");
    
    const blob = new Blob([`# ${playbook.name}\n\n${playbook.description}\n\n${content}`], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${playbook.name.replace(/\s+/g, "_")}_playbook.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <BookOpen className="h-8 w-8 text-primary" />
            Migration Playbook Templates
            <SampleDataBadge />
          </h1>
          <p className="text-muted-foreground mt-1">
            Pre-built migration checklists for different scenarios
          </p>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search playbooks..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 w-64"
            data-testid="input-search-playbooks"
          />
        </div>
      </div>

      {!selectedPlaybook ? (
        playbooks.length === 0 ? (
          <DemoModeEmptyState
            title="No playbooks yet"
            featureName="migration playbooks"
            description="Migration playbooks will appear here once configured for your environment. Until then this view stays empty."
          />
        ) : filteredPlaybooks.length === 0 ? (
          <div
            className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground"
            data-testid="text-no-playbook-matches"
          >
            No playbooks match your search.
          </div>
        ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {filteredPlaybooks.map((playbook) => {
            const ScenarioIcon = scenarioIcons[playbook.scenario];
            const progress = getPlaybookProgress(playbook);
            const totalTasks = playbook.phases.reduce((sum, p) => sum + p.tasks.length, 0);
            
            return (
              <Card 
                key={playbook.id} 
                className="hover-elevate cursor-pointer"
                onClick={() => setSelectedPlaybook(playbook)}
                data-testid={`card-playbook-${playbook.id}`}
              >
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-primary/10 rounded-lg">
                        <ScenarioIcon className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <CardTitle className="text-lg">{playbook.name}</CardTitle>
                        <div className="flex items-center gap-2 mt-1">
                          <Badge variant="outline">{scenarioLabels[playbook.scenario]}</Badge>
                          <Badge className={complexityColors[playbook.complexity]}>
                            {playbook.complexity}
                          </Badge>
                        </div>
                      </div>
                    </div>
                    <SampleDataBadge testId={`badge-sample-data-${playbook.id}`} />
                  </div>
                  <CardDescription className="mt-2">{playbook.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground flex items-center gap-1">
                        <Clock className="h-4 w-4" />
                        {playbook.estimatedDuration}
                      </span>
                      <span className="text-muted-foreground flex items-center gap-1">
                        <Layers className="h-4 w-4" />
                        {playbook.phases.length} phases, {totalTasks} tasks
                      </span>
                    </div>
                    {progress > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Progress</span>
                          <span className="font-medium">{progress}%</span>
                        </div>
                        <Progress value={progress} className="h-2" />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1">
                      {playbook.tags.map((tag) => (
                        <Badge key={tag} variant="secondary" className="text-xs">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </CardContent>
                <CardFooter>
                  <Button className="w-full" data-testid={`button-start-${playbook.id}`}>
                    <Play className="h-4 w-4 mr-2" />
                    View Playbook
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
        )
      ) : (
        <div className="space-y-6">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-4">
              <Button variant="outline" onClick={() => setSelectedPlaybook(null)} data-testid="button-back">
                ← Back to Templates
              </Button>
              <div>
                <h2 className="text-xl font-bold flex items-center gap-2">
                  {selectedPlaybook.name}
                  <SampleDataBadge />
                </h2>
                <p className="text-muted-foreground text-sm">{selectedPlaybook.description}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => handleExportPlaybook(selectedPlaybook)} data-testid="button-export-playbook">
                <Download className="h-4 w-4 mr-2" />
                Export Checklist
              </Button>
              <Button variant="outline" data-testid="button-copy-playbook">
                <Copy className="h-4 w-4 mr-2" />
                Duplicate
              </Button>
            </div>
          </div>

          <div className="grid gap-4">
            {selectedPlaybook.phases.map((phase, phaseIndex) => {
              const completedInPhase = phase.tasks.filter(t => taskStatus[t.id] ?? t.completed).length;
              const phaseProgress = Math.round((completedInPhase / phase.tasks.length) * 100);
              
              return (
                <Card key={phase.id} data-testid={`phase-${phase.id}`}>
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                          {phaseIndex + 1}
                        </div>
                        <div>
                          <CardTitle className="text-lg">{phase.name}</CardTitle>
                          <p className="text-sm text-muted-foreground">{phase.duration}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm text-muted-foreground">
                          {completedInPhase}/{phase.tasks.length} tasks
                        </span>
                        <Progress value={phaseProgress} className="w-24 h-2" />
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {phase.tasks.map((task) => {
                        const isCompleted = taskStatus[task.id] ?? task.completed;
                        return (
                          <div 
                            key={task.id} 
                            className={`p-3 border rounded-lg flex items-start gap-3 ${isCompleted ? 'bg-muted/50' : ''}`}
                            data-testid={`task-${task.id}`}
                          >
                            <Checkbox 
                              checked={isCompleted}
                              onCheckedChange={() => toggleTask(task.id, isCompleted)}
                              data-testid={`checkbox-${task.id}`}
                            />
                            <div className="flex-1">
                              <p className={`font-medium ${isCompleted ? 'line-through text-muted-foreground' : ''}`}>
                                {task.title}
                              </p>
                              <p className="text-sm text-muted-foreground">{task.description}</p>
                              <Badge variant="outline" className="mt-2 text-xs">
                                <Users className="h-3 w-3 mr-1" />
                                {task.assignee}
                              </Badge>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
