import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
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
  Zap,
  TrendingUp,
  Clock,
  CheckCircle,
  AlertTriangle,
  XCircle,
  BarChart3,
  PieChart,
  Activity,
  Target,
  Gauge,
  Download,
  RefreshCw,
  Calendar,
  FileText,
  Code2,
  Database,
  Layers,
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

interface ConversionStat {
  category: string;
  total: number;
  automated: number;
  manual: number;
  automationRate: number;
}

interface TimelinePoint {
  date: string;
  completed: number;
  automated: number;
  manual: number;
}

const generateMockMetrics = (seed: number) => {
  const random = seededRandom(seed);
  
  const overallStats = {
    totalApps: 156,
    completedApps: 98,
    inProgressApps: 42,
    pendingApps: 16,
    automationRate: 72,
    avgConversionTime: 4.2,
    totalExpressions: 2847,
    convertedExpressions: 2134,
    manualExpressions: 456,
    failedExpressions: 257,
    totalDataSources: 89,
    mappedDataSources: 82,
    totalVisuals: 1234,
    convertedVisuals: 1089,
  };
  
  const conversionStats: ConversionStat[] = [
    { category: "Expressions", total: 2847, automated: 2134, manual: 456, automationRate: 75 },
    { category: "Data Sources", total: 89, automated: 78, manual: 11, automationRate: 88 },
    { category: "Visuals", total: 1234, automated: 1089, manual: 145, automationRate: 88 },
    { category: "Variables", total: 456, automated: 389, manual: 67, automationRate: 85 },
    { category: "Scripts", total: 234, automated: 156, manual: 78, automationRate: 67 },
    { category: "Security Rules", total: 67, automated: 52, manual: 15, automationRate: 78 },
  ];
  
  const timeline: TimelinePoint[] = [];
  let cumCompleted = 0;
  let cumAutomated = 0;
  let cumManual = 0;
  
  for (let i = 30; i >= 0; i--) {
    const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    const dailyCompleted = Math.floor(random() * 5) + 1;
    const dailyAutomated = Math.floor(dailyCompleted * (0.6 + random() * 0.3));
    const dailyManual = dailyCompleted - dailyAutomated;
    
    cumCompleted += dailyCompleted;
    cumAutomated += dailyAutomated;
    cumManual += dailyManual;
    
    timeline.push({
      date: date.toISOString().split('T')[0],
      completed: cumCompleted,
      automated: cumAutomated,
      manual: cumManual,
    });
  }
  
  const recentConversions = [
    { id: "1", name: "Patient Outcomes Dashboard", status: "completed", automationRate: 82, time: "3.2 hrs", expressions: 45, visuals: 12 },
    { id: "2", name: "Financial Performance Report", status: "completed", automationRate: 68, time: "5.1 hrs", expressions: 78, visuals: 24 },
    { id: "3", name: "Clinical Operations Monitor", status: "in-progress", automationRate: 75, time: "2.8 hrs", expressions: 34, visuals: 8 },
    { id: "4", name: "Staff Scheduling Tracker", status: "completed", automationRate: 91, time: "1.5 hrs", expressions: 23, visuals: 6 },
    { id: "5", name: "Medication Inventory Analysis", status: "failed", automationRate: 45, time: "4.0 hrs", expressions: 56, visuals: 15 },
    { id: "6", name: "Emergency Response Metrics", status: "completed", automationRate: 78, time: "2.9 hrs", expressions: 38, visuals: 10 },
  ];
  
  return { overallStats, conversionStats, timeline, recentConversions };
};

export default function ConversionMetrics() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("overview");
  const [dateRange, setDateRange] = useState("30d");
  
  const seed = hashString("conversion-metrics");
  const { overallStats, conversionStats, timeline, recentConversions } = isDemoMode 
    ? generateMockMetrics(seed) 
    : { overallStats: null, conversionStats: [], timeline: [], recentConversions: [] };
  
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed": return <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Completed</Badge>;
      case "in-progress": return <Badge className="bg-blue-500/10 text-blue-600 border-blue-500/20">In Progress</Badge>;
      case "failed": return <Badge className="bg-red-500/10 text-red-600 border-red-500/20">Failed</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  };
  
  const getAutomationColor = (rate: number) => {
    if (rate >= 80) return "text-green-600";
    if (rate >= 60) return "text-blue-600";
    if (rate >= 40) return "text-yellow-600";
    return "text-red-600";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Conversion Metrics</h1>
        </div>
        <p className="text-muted-foreground">
          Track automation rates, conversion progress, and performance statistics
        </p>
      </div>
      
      {!isDemoMode || !overallStats ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Gauge className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see conversion metrics and automation statistics.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <Select value={dateRange} onValueChange={setDateRange}>
              <SelectTrigger className="w-[150px]" data-testid="select-date-range">
                <Calendar className="h-4 w-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">Last 7 Days</SelectItem>
                <SelectItem value="30d">Last 30 Days</SelectItem>
                <SelectItem value="90d">Last 90 Days</SelectItem>
                <SelectItem value="all">All Time</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline">
              <Download className="h-4 w-4 mr-2" />
              Export Report
            </Button>
          </div>
          
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card className="bg-gradient-to-br from-primary/10 to-primary/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Zap className="h-4 w-4 text-primary" />
                  Automation Rate
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-4xl font-bold text-primary">{overallStats.automationRate}%</div>
                <p className="text-xs text-muted-foreground mt-1">of conversions automated</p>
                <Progress value={overallStats.automationRate} className="mt-2 h-2" />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-green-500" />
                  Apps Completed
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overallStats.completedApps} / {overallStats.totalApps}</div>
                <p className="text-xs text-muted-foreground">
                  {overallStats.inProgressApps} in progress, {overallStats.pendingApps} pending
                </p>
                <Progress value={(overallStats.completedApps / overallStats.totalApps) * 100} className="mt-2 h-2" />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Clock className="h-4 w-4 text-blue-500" />
                  Avg. Conversion Time
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overallStats.avgConversionTime} hrs</div>
                <p className="text-xs text-muted-foreground">per application</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-purple-500" />
                  Expressions Converted
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overallStats.convertedExpressions.toLocaleString()}</div>
                <p className="text-xs text-muted-foreground">
                  of {overallStats.totalExpressions.toLocaleString()} total
                </p>
                <Progress value={(overallStats.convertedExpressions / overallStats.totalExpressions) * 100} className="mt-2 h-2" />
              </CardContent>
            </Card>
          </div>
          
          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList>
              <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
              <TabsTrigger value="breakdown" data-testid="tab-breakdown">Category Breakdown</TabsTrigger>
              <TabsTrigger value="recent" data-testid="tab-recent">Recent Conversions</TabsTrigger>
              <TabsTrigger value="trends" data-testid="tab-trends">Trends</TabsTrigger>
            </TabsList>
            
            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <PieChart className="h-5 w-5" />
                      Conversion Distribution
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-green-500" />
                          <span>Automated</span>
                        </div>
                        <span className="font-medium">{overallStats.automationRate}%</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-blue-500" />
                          <span>Semi-Automated</span>
                        </div>
                        <span className="font-medium">18%</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-yellow-500" />
                          <span>Manual</span>
                        </div>
                        <span className="font-medium">10%</span>
                      </div>
                      <div className="h-4 rounded-full overflow-hidden flex bg-muted">
                        <div className="bg-green-500" style={{ width: `${overallStats.automationRate}%` }} />
                        <div className="bg-blue-500" style={{ width: "18%" }} />
                        <div className="bg-yellow-500" style={{ width: "10%" }} />
                      </div>
                    </div>
                  </CardContent>
                </Card>
                
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Target className="h-5 w-5" />
                      Conversion Quality
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <span>First-Pass Success Rate</span>
                        <span className="font-medium text-green-600">94%</span>
                      </div>
                      <Progress value={94} className="h-2" />
                      
                      <div className="flex items-center justify-between">
                        <span>Data Accuracy</span>
                        <span className="font-medium text-green-600">99.2%</span>
                      </div>
                      <Progress value={99.2} className="h-2" />
                      
                      <div className="flex items-center justify-between">
                        <span>Visual Fidelity</span>
                        <span className="font-medium text-blue-600">87%</span>
                      </div>
                      <Progress value={87} className="h-2" />
                    </div>
                  </CardContent>
                </Card>
              </div>
              
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BarChart3 className="h-5 w-5" />
                    Automation by Category
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {conversionStats.map((stat) => (
                      <div key={stat.category} className="space-y-2">
                        <div className="flex items-center justify-between text-sm">
                          <span>{stat.category}</span>
                          <div className="flex items-center gap-4">
                            <span className="text-muted-foreground">
                              {stat.automated.toLocaleString()} / {stat.total.toLocaleString()}
                            </span>
                            <span className={`font-medium ${getAutomationColor(stat.automationRate)}`}>
                              {stat.automationRate}%
                            </span>
                          </div>
                        </div>
                        <div className="h-2 rounded-full overflow-hidden flex bg-muted">
                          <div 
                            className="bg-green-500" 
                            style={{ width: `${(stat.automated / stat.total) * 100}%` }} 
                          />
                          <div 
                            className="bg-yellow-500" 
                            style={{ width: `${(stat.manual / stat.total) * 100}%` }} 
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="breakdown" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Detailed Category Breakdown</CardTitle>
                  <CardDescription>Automation rates and conversion counts by category</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Category</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead className="text-right">Automated</TableHead>
                          <TableHead className="text-right">Manual</TableHead>
                          <TableHead className="text-right">Automation Rate</TableHead>
                          <TableHead>Progress</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {conversionStats.map((stat) => (
                          <TableRow key={stat.category}>
                            <TableCell className="font-medium">{stat.category}</TableCell>
                            <TableCell className="text-right">{stat.total.toLocaleString()}</TableCell>
                            <TableCell className="text-right text-green-600">{stat.automated.toLocaleString()}</TableCell>
                            <TableCell className="text-right text-yellow-600">{stat.manual.toLocaleString()}</TableCell>
                            <TableCell className={`text-right font-medium ${getAutomationColor(stat.automationRate)}`}>
                              {stat.automationRate}%
                            </TableCell>
                            <TableCell className="w-[150px]">
                              <Progress value={stat.automationRate} className="h-2" />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="recent" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Recent Conversions</CardTitle>
                  <CardDescription>Latest application conversions with automation details</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Application</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Automation Rate</TableHead>
                          <TableHead className="text-right">Time</TableHead>
                          <TableHead className="text-right">Expressions</TableHead>
                          <TableHead className="text-right">Visuals</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {recentConversions.map((conversion) => (
                          <TableRow key={conversion.id}>
                            <TableCell className="font-medium">{conversion.name}</TableCell>
                            <TableCell>{getStatusBadge(conversion.status)}</TableCell>
                            <TableCell className="text-right">
                              <span className={`font-medium ${getAutomationColor(conversion.automationRate)}`}>
                                {conversion.automationRate}%
                              </span>
                            </TableCell>
                            <TableCell className="text-right">{conversion.time}</TableCell>
                            <TableCell className="text-right">{conversion.expressions}</TableCell>
                            <TableCell className="text-right">{conversion.visuals}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="trends" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5" />
                    Conversion Trends
                  </CardTitle>
                  <CardDescription>Cumulative conversion progress over time</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="grid grid-cols-3 gap-4 text-center">
                      <div className="p-4 rounded-lg bg-green-500/10">
                        <div className="text-2xl font-bold text-green-600">
                          {timeline[timeline.length - 1]?.automated || 0}
                        </div>
                        <div className="text-sm text-muted-foreground">Automated</div>
                      </div>
                      <div className="p-4 rounded-lg bg-yellow-500/10">
                        <div className="text-2xl font-bold text-yellow-600">
                          {timeline[timeline.length - 1]?.manual || 0}
                        </div>
                        <div className="text-sm text-muted-foreground">Manual</div>
                      </div>
                      <div className="p-4 rounded-lg bg-blue-500/10">
                        <div className="text-2xl font-bold text-blue-600">
                          {timeline[timeline.length - 1]?.completed || 0}
                        </div>
                        <div className="text-sm text-muted-foreground">Total Completed</div>
                      </div>
                    </div>
                    
                    <div className="border rounded-lg p-4">
                      <h4 className="font-medium mb-4">Daily Progress (Last 30 Days)</h4>
                      <div className="flex items-end gap-1 h-32">
                        {timeline.slice(-30).map((point, i) => {
                          const height = (point.completed / (timeline[timeline.length - 1]?.completed || 1)) * 100;
                          return (
                            <div 
                              key={i} 
                              className="flex-1 bg-primary/20 hover:bg-primary/40 transition-colors rounded-t"
                              style={{ height: `${height}%` }}
                              title={`${point.date}: ${point.completed} completed`}
                            />
                          );
                        })}
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground mt-2">
                        <span>{timeline[0]?.date}</span>
                        <span>{timeline[timeline.length - 1]?.date}</span>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
