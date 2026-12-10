import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Flag,
  CheckCircle,
  Clock,
  AlertTriangle,
  User,
  Calendar,
  ArrowRight,
  ListChecks,
  Wrench,
  FileCheck,
  Eye,
  Play,
  RefreshCw,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

interface LastMileTask {
  id: string;
  category: "visual" | "data" | "security" | "performance" | "testing";
  title: string;
  description: string;
  assignee: string;
  status: "completed" | "in-progress" | "pending" | "blocked";
  priority: "high" | "medium" | "low";
  estimatedHours: number;
  actualHours?: number;
  dueDate: string;
}

interface ProjectStatus {
  name: string;
  automatedPercent: number;
  lastMilePercent: number;
  tasks: LastMileTask[];
  status: "completed" | "in-progress" | "pending";
}

const taskTemplates = [
  { category: "visual" as const, title: "Custom Visual Adjustments", description: "Fine-tune chart formatting and colors to match brand guidelines" },
  { category: "visual" as const, title: "Layout Optimization", description: "Adjust visual positioning for optimal dashboard layout" },
  { category: "visual" as const, title: "Mobile View Configuration", description: "Configure responsive layouts for mobile devices" },
  { category: "data" as const, title: "Data Type Corrections", description: "Fix data type mismatches from automatic conversion" },
  { category: "data" as const, title: "Calculated Column Review", description: "Validate and adjust DAX calculated columns" },
  { category: "data" as const, title: "Relationship Verification", description: "Verify data model relationships are correct" },
  { category: "security" as const, title: "RLS Configuration", description: "Configure Row-Level Security roles and rules" },
  { category: "security" as const, title: "Workspace Permissions", description: "Set up workspace access permissions" },
  { category: "performance" as const, title: "Query Optimization", description: "Optimize slow-running DAX queries" },
  { category: "performance" as const, title: "Aggregation Setup", description: "Configure aggregations for large datasets" },
  { category: "testing" as const, title: "Data Validation", description: "Compare data accuracy with source system" },
  { category: "testing" as const, title: "User Acceptance Testing", description: "Coordinate UAT with business stakeholders" },
];

const assignees = ["Sarah Chen", "Mike Johnson", "Emily Davis", "James Wilson", "Anna Martinez"];

const generateProjectStatus = (jobs: ConversionJob[], seed: number): ProjectStatus[] => {
  const random = seededRandom(seed);
  
  return jobs.slice(0, 6).map(job => {
    const automatedPercent = Math.floor(random() * 20 + 65);
    const numTasks = Math.floor(random() * 5 + 3);
    
    const tasks: LastMileTask[] = [];
    const usedTemplates = new Set<number>();
    
    for (let i = 0; i < numTasks; i++) {
      let templateIdx: number;
      do {
        templateIdx = Math.floor(random() * taskTemplates.length);
      } while (usedTemplates.has(templateIdx) && usedTemplates.size < taskTemplates.length);
      usedTemplates.add(templateIdx);
      
      const template = taskTemplates[templateIdx];
      const statusRoll = random();
      const status = statusRoll < 0.3 ? "completed" : statusRoll < 0.6 ? "in-progress" : statusRoll < 0.9 ? "pending" : "blocked";
      
      tasks.push({
        id: `${job.id}-${i}`,
        category: template.category,
        title: template.title,
        description: template.description,
        assignee: assignees[Math.floor(random() * assignees.length)],
        status,
        priority: random() < 0.3 ? "high" : random() < 0.7 ? "medium" : "low",
        estimatedHours: Math.floor(random() * 8 + 2),
        actualHours: status === "completed" ? Math.floor(random() * 10 + 1) : undefined,
        dueDate: new Date(Date.now() + Math.floor(random() * 14) * 86400000).toISOString().split("T")[0],
      });
    }
    
    const completedTasks = tasks.filter(t => t.status === "completed").length;
    const lastMilePercent = Math.round((completedTasks / tasks.length) * (100 - automatedPercent));
    
    return {
      name: job.name.replace(/\.(qvd|qvw|qvf)$/i, ""),
      automatedPercent,
      lastMilePercent,
      tasks,
      status: completedTasks === tasks.length ? "completed" : completedTasks > 0 ? "in-progress" : "pending",
    };
  });
};

export default function LastMileDevelopment() {
  const { isDemoMode } = useDemoMode();
  const [selectedProject, setSelectedProject] = useState<string>("");
  const [activeTab, setActiveTab] = useState("overview");
  
  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <Flag className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Last-Mile Development</h1>
            <p className="text-muted-foreground">Track and manage the final 30% of manual work after automation</p>
          </div>
        </div>
        
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Flag className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see last-mile development tracking for converted projects.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  const projects = generateProjectStatus(jobs, 33333);
  const selectedProjectData = projects.find(p => p.name === selectedProject) || projects[0];
  
  const totalTasks = projects.reduce((sum, p) => sum + p.tasks.length, 0);
  const completedTasks = projects.reduce((sum, p) => sum + p.tasks.filter(t => t.status === "completed").length, 0);
  const inProgressTasks = projects.reduce((sum, p) => sum + p.tasks.filter(t => t.status === "in-progress").length, 0);
  const blockedTasks = projects.reduce((sum, p) => sum + p.tasks.filter(t => t.status === "blocked").length, 0);
  
  const avgAutomation = Math.round(projects.reduce((sum, p) => sum + p.automatedPercent, 0) / projects.length);
  
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Flag className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Last-Mile Development</h1>
            <p className="text-muted-foreground">Track and manage the final 30% of manual work after automation</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" data-testid="button-refresh">
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          <Button size="sm" data-testid="button-assign-tasks">
            <User className="h-4 w-4 mr-2" />
            Assign Tasks
          </Button>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Avg Automation</p>
                <p className="text-3xl font-bold text-green-600" data-testid="text-automation-rate">{avgAutomation}%</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <Wrench className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Tasks</p>
                <p className="text-3xl font-bold">{totalTasks}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <ListChecks className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Completed</p>
                <p className="text-3xl font-bold text-green-600">{completedTasks}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <CheckCircle className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">In Progress</p>
                <p className="text-3xl font-bold text-blue-600">{inProgressTasks}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Clock className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Blocked</p>
                <p className="text-3xl font-bold text-red-600">{blockedTasks}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-red-500/10 flex items-center justify-center">
                <AlertTriangle className="h-6 w-6 text-red-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Project Overview</TabsTrigger>
          <TabsTrigger value="tasks" data-testid="tab-tasks">Task Details</TabsTrigger>
          <TabsTrigger value="timeline" data-testid="tab-timeline">Timeline</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Project Completion Status</CardTitle>
              <CardDescription>Automation vs Last-Mile work breakdown</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-6">
                {projects.map((project) => (
                  <div 
                    key={project.name} 
                    className={`p-4 border rounded-lg cursor-pointer transition-colors ${selectedProject === project.name ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}
                    onClick={() => setSelectedProject(project.name)}
                    data-testid={`project-${project.name}`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <span className="font-semibold">{project.name}</span>
                        <Badge className={
                          project.status === "completed" ? "bg-green-500/10 text-green-600" :
                          project.status === "in-progress" ? "bg-blue-500/10 text-blue-600" :
                          "bg-muted"
                        }>
                          {project.status === "completed" ? "Complete" : 
                           project.status === "in-progress" ? "In Progress" : "Pending"}
                        </Badge>
                      </div>
                      <span className="text-sm text-muted-foreground">
                        {project.tasks.filter(t => t.status === "completed").length}/{project.tasks.length} tasks
                      </span>
                    </div>
                    
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="w-24">Automated:</span>
                        <Progress value={project.automatedPercent} className="flex-1 h-2" />
                        <span className="w-12 text-right text-green-600">{project.automatedPercent}%</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <span className="w-24">Last Mile:</span>
                        <Progress value={project.lastMilePercent} className="flex-1 h-2" />
                        <span className="w-12 text-right text-blue-600">{project.lastMilePercent}%</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <span className="w-24">Total:</span>
                        <Progress value={project.automatedPercent + project.lastMilePercent} className="flex-1 h-2" />
                        <span className="w-12 text-right font-semibold">{project.automatedPercent + project.lastMilePercent}%</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="tasks" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Last-Mile Tasks: {selectedProjectData?.name}</CardTitle>
                  <CardDescription>Individual tasks requiring manual attention</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12"></TableHead>
                    <TableHead>Task</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Assignee</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Est. Hours</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selectedProjectData?.tasks.map((task) => (
                    <TableRow key={task.id}>
                      <TableCell>
                        <Checkbox checked={task.status === "completed"} disabled />
                      </TableCell>
                      <TableCell>
                        <div>
                          <div className="font-medium">{task.title}</div>
                          <div className="text-sm text-muted-foreground">{task.description}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">{task.category}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <User className="h-4 w-4 text-muted-foreground" />
                          {task.assignee}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge className={
                          task.priority === "high" ? "bg-red-500/10 text-red-600" :
                          task.priority === "medium" ? "bg-amber-500/10 text-amber-600" :
                          "bg-muted"
                        }>
                          {task.priority}
                        </Badge>
                      </TableCell>
                      <TableCell>{task.estimatedHours}h</TableCell>
                      <TableCell>{task.dueDate}</TableCell>
                      <TableCell>
                        {task.status === "completed" ? (
                          <Badge className="bg-green-500/10 text-green-600">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Done
                          </Badge>
                        ) : task.status === "in-progress" ? (
                          <Badge className="bg-blue-500/10 text-blue-600">
                            <Play className="h-3 w-3 mr-1" />
                            Active
                          </Badge>
                        ) : task.status === "blocked" ? (
                          <Badge className="bg-red-500/10 text-red-600">
                            <AlertTriangle className="h-3 w-3 mr-1" />
                            Blocked
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Pending</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="timeline" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Development Timeline</CardTitle>
              <CardDescription>Last-mile task schedule overview</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {projects.map((project) => {
                  const projectTasks = project.tasks.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
                  return (
                    <div key={project.name} className="border rounded-lg p-4">
                      <div className="flex items-center justify-between mb-4">
                        <h4 className="font-semibold">{project.name}</h4>
                        <Badge className={
                          project.status === "completed" ? "bg-green-500/10 text-green-600" :
                          project.status === "in-progress" ? "bg-blue-500/10 text-blue-600" :
                          "bg-muted"
                        }>
                          {project.status}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto pb-2">
                        {projectTasks.map((task, i) => (
                          <div key={task.id} className="flex items-center">
                            <div className={`px-3 py-2 rounded-lg text-sm whitespace-nowrap ${
                              task.status === "completed" ? "bg-green-100 dark:bg-green-900/30 border-green-200 dark:border-green-800" :
                              task.status === "in-progress" ? "bg-blue-100 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800" :
                              task.status === "blocked" ? "bg-red-100 dark:bg-red-900/30 border-red-200 dark:border-red-800" :
                              "bg-muted"
                            } border`}>
                              <div className="font-medium">{task.title}</div>
                              <div className="text-xs text-muted-foreground">{task.dueDate}</div>
                            </div>
                            {i < projectTasks.length - 1 && (
                              <ArrowRight className="h-4 w-4 mx-2 text-muted-foreground flex-shrink-0" />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
