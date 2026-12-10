import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  CheckCircle,
  Circle,
  AlertTriangle,
  XCircle,
  Rocket,
  Shield,
  Database,
  Users,
  Eye,
  FileCheck,
  Clock,
  MessageSquare,
  Download,
  RefreshCw,
  ChevronRight,
  Zap,
  Lock,
  BarChart3,
  TestTube,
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

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

interface ChecklistItem {
  id: string;
  title: string;
  description: string;
  category: string;
  status: "completed" | "in-progress" | "pending" | "blocked";
  priority: "critical" | "high" | "medium" | "low";
  assignee?: string;
  notes?: string;
  completedAt?: string;
}

interface ChecklistCategory {
  id: string;
  name: string;
  icon: React.ElementType;
  items: ChecklistItem[];
}

const initialChecklist: ChecklistCategory[] = [
  {
    id: "data-validation",
    name: "Data Validation",
    icon: Database,
    items: [
      { id: "dv-1", title: "Row counts match between source and target", description: "Verify all tables have identical row counts", category: "data-validation", status: "completed", priority: "critical" },
      { id: "dv-2", title: "Aggregated values match within tolerance", description: "Sum, count, and average calculations match", category: "data-validation", status: "completed", priority: "critical" },
      { id: "dv-3", title: "Date ranges are consistent", description: "Min/max dates align across systems", category: "data-validation", status: "in-progress", priority: "high" },
      { id: "dv-4", title: "NULL handling verified", description: "NULL values treated consistently", category: "data-validation", status: "pending", priority: "medium" },
      { id: "dv-5", title: "Data types preserved correctly", description: "No truncation or conversion errors", category: "data-validation", status: "pending", priority: "high" },
    ],
  },
  {
    id: "security",
    name: "Security & Access",
    icon: Shield,
    items: [
      { id: "sec-1", title: "RLS policies configured and tested", description: "Row-level security matches Qlik Section Access", category: "security", status: "completed", priority: "critical" },
      { id: "sec-2", title: "User groups mapped correctly", description: "AD groups translated to Power BI workspace roles", category: "security", status: "completed", priority: "critical" },
      { id: "sec-3", title: "Sensitive data masked appropriately", description: "PHI/PII columns protected", category: "security", status: "in-progress", priority: "critical" },
      { id: "sec-4", title: "Audit logging enabled", description: "All access and modifications tracked", category: "security", status: "pending", priority: "high" },
      { id: "sec-5", title: "Service account permissions reviewed", description: "Least privilege principle applied", category: "security", status: "pending", priority: "high" },
    ],
  },
  {
    id: "performance",
    name: "Performance",
    icon: Zap,
    items: [
      { id: "perf-1", title: "Report load time under 5 seconds", description: "Initial render completes quickly", category: "performance", status: "completed", priority: "high" },
      { id: "perf-2", title: "Incremental refresh configured", description: "Large datasets use partitioned refresh", category: "performance", status: "in-progress", priority: "medium" },
      { id: "perf-3", title: "Aggregations optimized", description: "Pre-aggregated tables for common queries", category: "performance", status: "pending", priority: "medium" },
      { id: "perf-4", title: "DAX queries optimized", description: "No expensive iterator functions", category: "performance", status: "pending", priority: "medium" },
      { id: "perf-5", title: "Concurrent user load tested", description: "System handles expected user volume", category: "performance", status: "blocked", priority: "high" },
    ],
  },
  {
    id: "testing",
    name: "Testing",
    icon: TestTube,
    items: [
      { id: "test-1", title: "Unit tests passed", description: "All DAX measures return expected values", category: "testing", status: "completed", priority: "critical" },
      { id: "test-2", title: "Visual regression tests passed", description: "Charts and tables render correctly", category: "testing", status: "completed", priority: "high" },
      { id: "test-3", title: "Cross-browser testing completed", description: "Works in Chrome, Edge, Safari", category: "testing", status: "in-progress", priority: "medium" },
      { id: "test-4", title: "Mobile responsiveness verified", description: "Reports display correctly on mobile", category: "testing", status: "pending", priority: "low" },
      { id: "test-5", title: "User acceptance testing signed off", description: "Business users approved functionality", category: "testing", status: "pending", priority: "critical" },
    ],
  },
  {
    id: "documentation",
    name: "Documentation",
    icon: FileCheck,
    items: [
      { id: "doc-1", title: "Technical runbook completed", description: "All conversion details documented", category: "documentation", status: "completed", priority: "high" },
      { id: "doc-2", title: "User guide created", description: "End-user documentation for new reports", category: "documentation", status: "in-progress", priority: "medium" },
      { id: "doc-3", title: "Data dictionary updated", description: "All fields and calculations documented", category: "documentation", status: "pending", priority: "medium" },
      { id: "doc-4", title: "Change log maintained", description: "All modifications tracked", category: "documentation", status: "completed", priority: "low" },
      { id: "doc-5", title: "Rollback procedure documented", description: "Steps to revert if issues arise", category: "documentation", status: "pending", priority: "high" },
    ],
  },
  {
    id: "stakeholder",
    name: "Stakeholder Sign-off",
    icon: Users,
    items: [
      { id: "stake-1", title: "Business owner approval", description: "Primary stakeholder has reviewed and approved", category: "stakeholder", status: "pending", priority: "critical" },
      { id: "stake-2", title: "IT security approval", description: "Security team has signed off", category: "stakeholder", status: "pending", priority: "critical" },
      { id: "stake-3", title: "Compliance review completed", description: "Regulatory requirements met", category: "stakeholder", status: "in-progress", priority: "critical" },
      { id: "stake-4", title: "Training completed for key users", description: "Power users trained on new system", category: "stakeholder", status: "pending", priority: "high" },
      { id: "stake-5", title: "Go-live date confirmed", description: "Deployment schedule agreed", category: "stakeholder", status: "pending", priority: "high" },
    ],
  },
];

export default function ProductionReadiness() {
  const { isDemoMode } = useDemoMode();
  const [checklist, setChecklist] = useState<ChecklistCategory[]>(initialChecklist);
  const [selectedApp, setSelectedApp] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  
  const apps = [
    { id: "app-1", name: "Patient Outcomes Dashboard" },
    { id: "app-2", name: "Financial Performance Report" },
    { id: "app-3", name: "Clinical Operations Monitor" },
  ];
  
  const allItems = checklist.flatMap(c => c.items);
  const completedCount = allItems.filter(i => i.status === "completed").length;
  const inProgressCount = allItems.filter(i => i.status === "in-progress").length;
  const blockedCount = allItems.filter(i => i.status === "blocked").length;
  const pendingCount = allItems.filter(i => i.status === "pending").length;
  const totalCount = allItems.length;
  const completionPercentage = Math.round((completedCount / totalCount) * 100);
  
  const criticalIncomplete = allItems.filter(i => i.priority === "critical" && i.status !== "completed").length;
  
  const toggleItemStatus = (categoryId: string, itemId: string) => {
    setChecklist(prev => prev.map(cat => {
      if (cat.id === categoryId) {
        return {
          ...cat,
          items: cat.items.map(item => {
            if (item.id === itemId) {
              const newStatus = item.status === "completed" ? "pending" : "completed";
              return { 
                ...item, 
                status: newStatus,
                completedAt: newStatus === "completed" ? new Date().toISOString() : undefined,
              };
            }
            return item;
          }),
        };
      }
      return cat;
    }));
  };
  
  const getStatusIcon = (status: ChecklistItem["status"]) => {
    switch (status) {
      case "completed": return <CheckCircle className="h-5 w-5 text-green-500" />;
      case "in-progress": return <RefreshCw className="h-5 w-5 text-blue-500" />;
      case "pending": return <Circle className="h-5 w-5 text-muted-foreground" />;
      case "blocked": return <XCircle className="h-5 w-5 text-red-500" />;
    }
  };
  
  const getPriorityBadge = (priority: ChecklistItem["priority"]) => {
    switch (priority) {
      case "critical": return <Badge className="bg-red-500/10 text-red-600 border-red-500/20">Critical</Badge>;
      case "high": return <Badge className="bg-orange-500/10 text-orange-600 border-orange-500/20">High</Badge>;
      case "medium": return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Medium</Badge>;
      case "low": return <Badge className="bg-gray-500/10 text-gray-600 border-gray-500/20">Low</Badge>;
    }
  };
  
  const getReadinessStatus = () => {
    if (criticalIncomplete > 0) return { label: "Not Ready", color: "text-red-600", bg: "bg-red-500/10" };
    if (blockedCount > 0) return { label: "Blocked", color: "text-orange-600", bg: "bg-orange-500/10" };
    if (completionPercentage < 80) return { label: "In Progress", color: "text-yellow-600", bg: "bg-yellow-500/10" };
    if (completionPercentage < 100) return { label: "Almost Ready", color: "text-blue-600", bg: "bg-blue-500/10" };
    return { label: "Ready for Launch", color: "text-green-600", bg: "bg-green-500/10" };
  };
  
  const readinessStatus = getReadinessStatus();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Rocket className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Production Readiness</h1>
        </div>
        <p className="text-muted-foreground">
          Pre-go-live validation checklist for migrated applications
        </p>
      </div>
      
      {!isDemoMode ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Rocket className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see the production readiness checklist.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
            <Card className={readinessStatus.bg}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Readiness Status</CardTitle>
              </CardHeader>
              <CardContent>
                <div className={`text-xl font-bold ${readinessStatus.color}`}>{readinessStatus.label}</div>
                <p className="text-xs text-muted-foreground">{completionPercentage}% complete</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-green-500" />
                  Completed
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-green-600">{completedCount}</div>
                <p className="text-xs text-muted-foreground">of {totalCount} items</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-blue-500" />
                  In Progress
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-blue-600">{inProgressCount}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <XCircle className="h-4 w-4 text-red-500" />
                  Blocked
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-red-600">{blockedCount}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-orange-500" />
                  Critical Incomplete
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-orange-600">{criticalIncomplete}</div>
              </CardContent>
            </Card>
          </div>
          
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <CardTitle>Overall Progress</CardTitle>
                  <CardDescription>Complete all critical items before go-live</CardDescription>
                </div>
                <div className="flex gap-2">
                  <Select value={selectedApp} onValueChange={setSelectedApp}>
                    <SelectTrigger className="w-[200px]" data-testid="select-app">
                      <SelectValue placeholder="All Applications" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Applications</SelectItem>
                      {apps.map(app => (
                        <SelectItem key={app.id} value={app.id}>{app.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button variant="outline">
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span>Completion Progress</span>
                  <span className="font-medium">{completedCount} / {totalCount}</span>
                </div>
                <Progress value={completionPercentage} className="h-3" />
              </div>
            </CardContent>
          </Card>
          
          <Accordion type="multiple" defaultValue={checklist.map(c => c.id)} className="space-y-4">
            {checklist.map((category) => {
              const catCompleted = category.items.filter(i => i.status === "completed").length;
              const catTotal = category.items.length;
              const Icon = category.icon;
              
              return (
                <AccordionItem key={category.id} value={category.id} className="border rounded-lg px-4">
                  <AccordionTrigger className="hover:no-underline">
                    <div className="flex items-center gap-3">
                      <Icon className="h-5 w-5 text-primary" />
                      <span className="font-medium">{category.name}</span>
                      <Badge variant="outline">{catCompleted} / {catTotal}</Badge>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="space-y-3 pt-2">
                      {category.items.map((item) => (
                        <div 
                          key={item.id} 
                          className={`flex items-start gap-3 p-3 rounded-lg border ${
                            item.status === "completed" ? "bg-green-500/5 border-green-500/20" :
                            item.status === "blocked" ? "bg-red-500/5 border-red-500/20" :
                            "bg-card"
                          }`}
                        >
                          <button
                            onClick={() => toggleItemStatus(category.id, item.id)}
                            className="mt-0.5"
                            data-testid={`checkbox-${item.id}`}
                          >
                            {getStatusIcon(item.status)}
                          </button>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`font-medium ${item.status === "completed" ? "line-through text-muted-foreground" : ""}`}>
                                {item.title}
                              </span>
                              {getPriorityBadge(item.priority)}
                            </div>
                            <p className="text-sm text-muted-foreground mt-1">{item.description}</p>
                            {item.completedAt && (
                              <p className="text-xs text-muted-foreground mt-1">
                                Completed: {new Date(item.completedAt).toLocaleString()}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
          
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5" />
                Sign-off Notes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Textarea 
                placeholder="Add notes about the production readiness status, any concerns, or approval comments..."
                className="min-h-[100px]"
                data-testid="textarea-signoff-notes"
              />
              <div className="flex gap-2">
                <Button data-testid="button-request-approval">
                  Request Final Approval
                </Button>
                <Button variant="outline">
                  Save Notes
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
