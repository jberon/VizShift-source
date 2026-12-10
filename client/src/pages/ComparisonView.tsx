import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TrendingUp,
  TrendingDown,
  ArrowRight,
  DollarSign,
  Zap,
  Layers,
  CheckCircle,
  FileText,
  RefreshCw,
  Download,
  SplitSquareVertical,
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

interface DashboardComparison {
  id: string;
  name: string;
  qlik: {
    sheets: number;
    objects: number;
    loadTime: number;
    expressions: number;
  };
  powerBI: {
    pages: number;
    visuals: number;
    loadTime: number;
    measures: number;
  };
  conversionStatus: "completed" | "in-progress" | "pending";
  preservedElements: number;
  totalElements: number;
}

const generateDashboardComparisons = (jobs: ConversionJob[], seed: number): DashboardComparison[] => {
  const random = seededRandom(seed);
  
  return jobs.slice(0, 10).map(job => {
    const qlikSheets = Math.floor(random() * 5 + 2);
    const qlikObjects = qlikSheets * Math.floor(random() * 6 + 4);
    const totalElements = qlikObjects + Math.floor(random() * 10 + 5);
    
    return {
      id: job.id,
      name: job.name,
      qlik: {
        sheets: qlikSheets,
        objects: qlikObjects,
        loadTime: Math.round((random() * 8 + 4) * 10) / 10,
        expressions: Math.floor(random() * 30 + 10),
      },
      powerBI: {
        pages: qlikSheets,
        visuals: Math.floor(qlikObjects * (0.9 + random() * 0.1)),
        loadTime: Math.round((random() * 2 + 0.8) * 10) / 10,
        measures: Math.floor(random() * 25 + 8),
      },
      conversionStatus: job.status === "completed" ? "completed" : job.status === "converting" ? "in-progress" : "pending",
      preservedElements: Math.floor(totalElements * (0.85 + random() * 0.12)),
      totalElements,
    };
  });
};

const comparisonMetrics = [
  {
    category: "License Cost (Annual)",
    qlik: "$450K",
    powerBI: "$180K",
    savings: "$270K",
    trend: "down" as const,
  },
  {
    category: "Avg Report Load Time",
    qlik: "8.2s",
    powerBI: "2.1s",
    savings: "75% faster",
    trend: "up" as const,
  },
  {
    category: "Concurrent Users",
    qlik: "25",
    powerBI: "500+",
    savings: "20x capacity",
    trend: "up" as const,
  },
  {
    category: "Mobile Support",
    qlik: "Limited",
    powerBI: "Full Native",
    savings: "Enhanced",
    trend: "up" as const,
  },
  {
    category: "Integration Options",
    qlik: "8 connectors",
    powerBI: "400+ connectors",
    savings: "50x more",
    trend: "up" as const,
  },
  {
    category: "AI/ML Features",
    qlik: "Basic",
    powerBI: "Copilot + AutoML",
    savings: "Advanced",
    trend: "up" as const,
  },
  {
    category: "Cloud Native",
    qlik: "Partial",
    powerBI: "Full Fabric",
    savings: "Complete",
    trend: "up" as const,
  },
];

export default function ComparisonView() {
  const { isDemoMode } = useDemoMode();
  const [selectedDashboard, setSelectedDashboard] = useState<string>("");
  const [activeTab, setActiveTab] = useState("overview");
  
  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <SplitSquareVertical className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Side-by-Side Comparison</h1>
            <p className="text-muted-foreground">Visual comparison of Qlik dashboards vs Power BI equivalents</p>
          </div>
        </div>
        
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <SplitSquareVertical className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see side-by-side comparisons of original Qlik dashboards and their Power BI conversions.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  const dashboardComparisons = generateDashboardComparisons(jobs, 12345);
  const selectedComparison = dashboardComparisons.find(d => d.id === selectedDashboard) || dashboardComparisons[0];
  
  const avgPreservation = dashboardComparisons.reduce((sum, d) => sum + (d.preservedElements / d.totalElements), 0) / Math.max(dashboardComparisons.length, 1);
  const avgSpeedImprovement = dashboardComparisons.reduce((sum, d) => sum + ((d.qlik.loadTime - d.powerBI.loadTime) / d.qlik.loadTime), 0) / Math.max(dashboardComparisons.length, 1);
  
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <SplitSquareVertical className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Side-by-Side Comparison</h1>
            <p className="text-muted-foreground">Visual comparison of Qlik dashboards vs Power BI equivalents</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" data-testid="button-refresh">
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          <Button variant="outline" size="sm" data-testid="button-export">
            <Download className="h-4 w-4 mr-2" />
            Export Report
          </Button>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Dashboards Compared</p>
                <p className="text-3xl font-bold" data-testid="text-dashboards-compared">{dashboardComparisons.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <FileText className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Layout Preservation</p>
                <p className="text-3xl font-bold text-green-600" data-testid="text-preservation-rate">{Math.round(avgPreservation * 100)}%</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <Layers className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Avg Speed Improvement</p>
                <p className="text-3xl font-bold text-blue-600" data-testid="text-speed-improvement">{Math.round(avgSpeedImprovement * 100)}%</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Zap className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Annual Savings</p>
                <p className="text-3xl font-bold text-green-600" data-testid="text-annual-savings">$270K</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <DollarSign className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Platform Comparison</TabsTrigger>
          <TabsTrigger value="visual" data-testid="tab-visual">Visual Comparison</TabsTrigger>
          <TabsTrigger value="details" data-testid="tab-details">Dashboard Details</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Qlik vs Power BI Platform Comparison</CardTitle>
              <CardDescription>Key differences and benefits of migration</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-center">Qlik</TableHead>
                    <TableHead className="text-center">Power BI</TableHead>
                    <TableHead className="text-center">Benefit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {comparisonMetrics.map((metric) => (
                    <TableRow key={metric.category}>
                      <TableCell className="font-medium">{metric.category}</TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline" className="bg-muted">{metric.qlik}</Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20">{metric.powerBI}</Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-1">
                          {metric.trend === "up" ? (
                            <TrendingUp className="h-4 w-4 text-green-500" />
                          ) : metric.trend === "down" ? (
                            <TrendingDown className="h-4 w-4 text-green-500" />
                          ) : null}
                          <span className="text-green-600 font-medium">{metric.savings}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="visual" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Visual Dashboard Comparison</CardTitle>
                  <CardDescription>Side-by-side view of original and converted dashboards</CardDescription>
                </div>
                <Select value={selectedDashboard || dashboardComparisons[0]?.id} onValueChange={setSelectedDashboard}>
                  <SelectTrigger className="w-[280px]" data-testid="select-dashboard">
                    <SelectValue placeholder="Select dashboard" />
                  </SelectTrigger>
                  <SelectContent>
                    {dashboardComparisons.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {selectedComparison && (
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-lg flex items-center gap-2">
                        <Badge variant="secondary">Original</Badge>
                        Qlik Dashboard
                      </h3>
                      <Badge variant="outline">{selectedComparison.qlik.loadTime}s load</Badge>
                    </div>
                    <div className="border rounded-lg bg-muted/30 p-4 min-h-[300px]">
                      <div className="grid grid-cols-2 gap-3">
                        {Array.from({ length: selectedComparison.qlik.sheets }).map((_, i) => (
                          <div key={i} className="space-y-2">
                            <div className="text-xs font-medium text-muted-foreground">Sheet {i + 1}</div>
                            <div className="grid grid-cols-2 gap-1">
                              {Array.from({ length: Math.min(4, Math.ceil(selectedComparison.qlik.objects / selectedComparison.qlik.sheets)) }).map((_, j) => (
                                <div key={j} className="h-12 bg-blue-200/50 dark:bg-blue-900/30 rounded border border-blue-300/50 dark:border-blue-700/50" />
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 pt-4 border-t space-y-1 text-sm text-muted-foreground">
                        <div className="flex justify-between">
                          <span>Sheets:</span>
                          <span className="font-medium">{selectedComparison.qlik.sheets}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Objects:</span>
                          <span className="font-medium">{selectedComparison.qlik.objects}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Expressions:</span>
                          <span className="font-medium">{selectedComparison.qlik.expressions}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-lg flex items-center gap-2">
                        <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Converted</Badge>
                        Power BI Report
                      </h3>
                      <Badge variant="outline" className="text-green-600">{selectedComparison.powerBI.loadTime}s load</Badge>
                    </div>
                    <div className="border rounded-lg bg-muted/30 p-4 min-h-[300px] border-green-500/20">
                      <div className="grid grid-cols-2 gap-3">
                        {Array.from({ length: selectedComparison.powerBI.pages }).map((_, i) => (
                          <div key={i} className="space-y-2">
                            <div className="text-xs font-medium text-muted-foreground">Page {i + 1}</div>
                            <div className="grid grid-cols-2 gap-1">
                              {Array.from({ length: Math.min(4, Math.ceil(selectedComparison.powerBI.visuals / selectedComparison.powerBI.pages)) }).map((_, j) => (
                                <div key={j} className="h-12 bg-green-200/50 dark:bg-green-900/30 rounded border border-green-300/50 dark:border-green-700/50" />
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 pt-4 border-t space-y-1 text-sm text-muted-foreground">
                        <div className="flex justify-between">
                          <span>Pages:</span>
                          <span className="font-medium">{selectedComparison.powerBI.pages}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Visuals:</span>
                          <span className="font-medium">{selectedComparison.powerBI.visuals}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Measures:</span>
                          <span className="font-medium">{selectedComparison.powerBI.measures}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              
              {selectedComparison && (
                <div className="mt-6 p-4 bg-muted/50 rounded-lg">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-5 w-5 text-green-500" />
                        <span className="font-medium">Layout Preserved:</span>
                        <span className="text-green-600">{Math.round((selectedComparison.preservedElements / selectedComparison.totalElements) * 100)}%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Zap className="h-5 w-5 text-blue-500" />
                        <span className="font-medium">Speed Improvement:</span>
                        <span className="text-blue-600">{Math.round(((selectedComparison.qlik.loadTime - selectedComparison.powerBI.loadTime) / selectedComparison.qlik.loadTime) * 100)}%</span>
                      </div>
                    </div>
                    <Badge 
                      className={
                        selectedComparison.conversionStatus === "completed" 
                          ? "bg-green-500/10 text-green-600" 
                          : selectedComparison.conversionStatus === "in-progress"
                          ? "bg-blue-500/10 text-blue-600"
                          : "bg-yellow-500/10 text-yellow-600"
                      }
                    >
                      {selectedComparison.conversionStatus === "completed" ? "Conversion Complete" : 
                       selectedComparison.conversionStatus === "in-progress" ? "Converting..." : "Pending"}
                    </Badge>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="details" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Dashboard Conversion Details</CardTitle>
              <CardDescription>Detailed comparison metrics for each converted dashboard</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Dashboard</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    <TableHead className="text-center">Qlik Objects</TableHead>
                    <TableHead className="text-center">PBI Visuals</TableHead>
                    <TableHead className="text-center">Preserved</TableHead>
                    <TableHead className="text-center">Load Time</TableHead>
                    <TableHead className="text-center">Improvement</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dashboardComparisons.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-medium">{d.name}</TableCell>
                      <TableCell className="text-center">
                        {d.conversionStatus === "completed" ? (
                          <Badge className="bg-green-500/10 text-green-600">Complete</Badge>
                        ) : d.conversionStatus === "in-progress" ? (
                          <Badge className="bg-blue-500/10 text-blue-600">Converting</Badge>
                        ) : (
                          <Badge variant="secondary">Pending</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-center">{d.qlik.objects}</TableCell>
                      <TableCell className="text-center">{d.powerBI.visuals}</TableCell>
                      <TableCell className="text-center">
                        <span className="text-green-600 font-medium">
                          {Math.round((d.preservedElements / d.totalElements) * 100)}%
                        </span>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-2">
                          <span className="text-muted-foreground">{d.qlik.loadTime}s</span>
                          <ArrowRight className="h-3 w-3" />
                          <span className="text-green-600">{d.powerBI.loadTime}s</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <span className="text-blue-600 font-medium">
                          {Math.round(((d.qlik.loadTime - d.powerBI.loadTime) / d.qlik.loadTime) * 100)}% faster
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
