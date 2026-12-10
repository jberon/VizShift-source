import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  BarChart3,
  Users,
  Eye,
  Clock,
  TrendingUp,
  TrendingDown,
  Calendar,
  Search,
  Download,
  FileText,
  Activity,
  UserCheck,
  AlertTriangle,
  Star,
  ArrowUpRight,
  ArrowDownRight,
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

interface AppUsage {
  id: string;
  name: string;
  uniqueUsers: number;
  totalViews: number;
  avgSessionDuration: number;
  lastAccessed: string;
  trend: "up" | "down" | "stable";
  trendPercentage: number;
  status: "high" | "medium" | "low" | "inactive";
  department: string;
  owner: string;
}

interface UserActivity {
  id: string;
  name: string;
  email: string;
  department: string;
  appsAccessed: number;
  totalSessions: number;
  avgDuration: number;
  lastActive: string;
  role: string;
}

interface AccessLog {
  id: string;
  timestamp: string;
  user: string;
  app: string;
  action: string;
  duration: number;
}

const generateMockUsageData = (seed: number): { apps: AppUsage[]; users: UserActivity[]; logs: AccessLog[] } => {
  const random = seededRandom(seed);
  
  const appNames = [
    "Patient Outcomes Dashboard", "Financial Performance Report", "Clinical Operations Monitor",
    "Staff Scheduling Tracker", "Medication Inventory Analysis", "Emergency Response Metrics",
    "Quality Assurance Dashboard", "Patient Satisfaction Scores", "Revenue Cycle Analytics",
    "Compliance Monitoring Tool", "Population Health Trends", "Provider Performance Dashboard",
    "Bed Management System", "Lab Results Tracker", "Surgical Volume Report",
  ];
  
  const departments = ["Clinical", "Finance", "Operations", "HR", "IT", "Executive", "Quality"];
  const owners = ["Dr. Smith", "J. Williams", "M. Johnson", "S. Brown", "L. Davis", "R. Miller"];
  const userNames = ["Sarah Chen", "Michael Brown", "Emily Davis", "James Wilson", "Lisa Anderson", 
                     "Robert Taylor", "Jennifer Martinez", "David Lee", "Amanda White", "Christopher Harris"];
  
  const apps: AppUsage[] = appNames.map((name, i) => {
    const uniqueUsers = Math.floor(random() * 150) + 10;
    const trend = random() > 0.5 ? "up" : random() > 0.3 ? "down" : "stable";
    let status: AppUsage["status"];
    if (uniqueUsers > 100) status = "high";
    else if (uniqueUsers > 50) status = "medium";
    else if (uniqueUsers > 20) status = "low";
    else status = "inactive";
    
    return {
      id: `app-${i}`,
      name,
      uniqueUsers,
      totalViews: uniqueUsers * (Math.floor(random() * 10) + 5),
      avgSessionDuration: Math.floor(random() * 45) + 5,
      lastAccessed: new Date(Date.now() - Math.floor(random() * 7) * 24 * 60 * 60 * 1000).toISOString(),
      trend,
      trendPercentage: Math.floor(random() * 30) + 5,
      status,
      department: departments[Math.floor(random() * departments.length)],
      owner: owners[Math.floor(random() * owners.length)],
    };
  });
  
  const users: UserActivity[] = userNames.map((name, i) => ({
    id: `user-${i}`,
    name,
    email: `${name.toLowerCase().replace(' ', '.')}@hospital.org`,
    department: departments[Math.floor(random() * departments.length)],
    appsAccessed: Math.floor(random() * 12) + 1,
    totalSessions: Math.floor(random() * 100) + 10,
    avgDuration: Math.floor(random() * 30) + 5,
    lastActive: new Date(Date.now() - Math.floor(random() * 14) * 24 * 60 * 60 * 1000).toISOString(),
    role: ["Analyst", "Manager", "Director", "Staff", "Executive"][Math.floor(random() * 5)],
  }));
  
  const logs: AccessLog[] = [];
  for (let i = 0; i < 50; i++) {
    logs.push({
      id: `log-${i}`,
      timestamp: new Date(Date.now() - Math.floor(random() * 7) * 24 * 60 * 60 * 1000 - Math.floor(random() * 86400000)).toISOString(),
      user: userNames[Math.floor(random() * userNames.length)],
      app: appNames[Math.floor(random() * appNames.length)],
      action: ["View", "Export", "Filter", "Drill-down", "Print"][Math.floor(random() * 5)],
      duration: Math.floor(random() * 60) + 1,
    });
  }
  logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  
  return { apps, users, logs };
};

export default function UsageAnalytics() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("overview");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [dateRange, setDateRange] = useState("7d");
  
  const seed = hashString("usage-analytics");
  const { apps, users, logs } = generateMockUsageData(seed);
  
  const filteredApps = apps.filter(app => {
    const matchesSearch = app.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === "all" || app.status === statusFilter;
    return matchesSearch && matchesStatus;
  });
  
  const totalUsers = new Set(apps.map(a => a.uniqueUsers)).size > 0 ? 
    apps.reduce((sum, a) => sum + a.uniqueUsers, 0) / apps.length : 0;
  const totalViews = apps.reduce((sum, a) => sum + a.totalViews, 0);
  const avgDuration = apps.length > 0 ? 
    Math.round(apps.reduce((sum, a) => sum + a.avgSessionDuration, 0) / apps.length) : 0;
  const activeApps = apps.filter(a => a.status !== "inactive").length;
  
  const getStatusBadge = (status: AppUsage["status"]) => {
    switch (status) {
      case "high": return <Badge className="bg-green-500/10 text-green-600 border-green-500/20">High Usage</Badge>;
      case "medium": return <Badge className="bg-blue-500/10 text-blue-600 border-blue-500/20">Medium</Badge>;
      case "low": return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Low</Badge>;
      case "inactive": return <Badge className="bg-red-500/10 text-red-600 border-red-500/20">Inactive</Badge>;
    }
  };
  
  const getTrendIcon = (trend: AppUsage["trend"], percentage: number) => {
    if (trend === "up") {
      return (
        <span className="flex items-center gap-1 text-green-600 text-sm">
          <ArrowUpRight className="h-4 w-4" />
          +{percentage}%
        </span>
      );
    } else if (trend === "down") {
      return (
        <span className="flex items-center gap-1 text-red-600 text-sm">
          <ArrowDownRight className="h-4 w-4" />
          -{percentage}%
        </span>
      );
    }
    return <span className="text-muted-foreground text-sm">Stable</span>;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Usage Analytics</h1>
        </div>
        <p className="text-muted-foreground">
          Track report usage, access frequency, and user engagement metrics
        </p>
      </div>
      
      {!isDemoMode ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Activity className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see sample usage analytics data.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <Select value={dateRange} onValueChange={setDateRange}>
              <SelectTrigger className="w-[150px]" data-testid="select-date-range">
                <Calendar className="h-4 w-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="24h">Last 24 Hours</SelectItem>
                <SelectItem value="7d">Last 7 Days</SelectItem>
                <SelectItem value="30d">Last 30 Days</SelectItem>
                <SelectItem value="90d">Last 90 Days</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline">
              <Download className="h-4 w-4 mr-2" />
              Export Report
            </Button>
          </div>
          
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Users className="h-4 w-4 text-blue-500" />
                  Avg. Unique Users
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{Math.round(totalUsers)}</div>
                <p className="text-xs text-muted-foreground">per application</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Eye className="h-4 w-4 text-green-500" />
                  Total Views
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{totalViews.toLocaleString()}</div>
                <p className="text-xs text-muted-foreground">across all apps</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Clock className="h-4 w-4 text-purple-500" />
                  Avg. Session
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{avgDuration} min</div>
                <p className="text-xs text-muted-foreground">average duration</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-orange-500" />
                  Active Apps
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{activeApps} / {apps.length}</div>
                <p className="text-xs text-muted-foreground">with recent activity</p>
              </CardContent>
            </Card>
          </div>
          
          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList>
              <TabsTrigger value="overview" data-testid="tab-overview">App Usage</TabsTrigger>
              <TabsTrigger value="users" data-testid="tab-users">User Activity</TabsTrigger>
              <TabsTrigger value="logs" data-testid="tab-logs">Access Logs</TabsTrigger>
              <TabsTrigger value="insights" data-testid="tab-insights">Insights</TabsTrigger>
            </TabsList>
            
            <TabsContent value="overview" className="space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <CardTitle>Application Usage</CardTitle>
                      <CardDescription>Track engagement across all Qlik applications</CardDescription>
                    </div>
                    <div className="flex gap-2">
                      <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder="Search apps..."
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          className="pl-8 w-[200px]"
                          data-testid="input-search-apps"
                        />
                      </div>
                      <Select value={statusFilter} onValueChange={setStatusFilter}>
                        <SelectTrigger className="w-[140px]" data-testid="select-status-filter">
                          <SelectValue placeholder="All Status" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Status</SelectItem>
                          <SelectItem value="high">High Usage</SelectItem>
                          <SelectItem value="medium">Medium</SelectItem>
                          <SelectItem value="low">Low</SelectItem>
                          <SelectItem value="inactive">Inactive</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Application</TableHead>
                          <TableHead>Unique Users</TableHead>
                          <TableHead>Total Views</TableHead>
                          <TableHead>Avg. Session</TableHead>
                          <TableHead>Trend</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Last Accessed</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredApps.map((app) => (
                          <TableRow key={app.id}>
                            <TableCell>
                              <div>
                                <div className="font-medium">{app.name}</div>
                                <div className="text-xs text-muted-foreground">{app.department} • {app.owner}</div>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Users className="h-4 w-4 text-muted-foreground" />
                                {app.uniqueUsers}
                              </div>
                            </TableCell>
                            <TableCell>{app.totalViews.toLocaleString()}</TableCell>
                            <TableCell>{app.avgSessionDuration} min</TableCell>
                            <TableCell>{getTrendIcon(app.trend, app.trendPercentage)}</TableCell>
                            <TableCell>{getStatusBadge(app.status)}</TableCell>
                            <TableCell className="text-muted-foreground text-sm">
                              {new Date(app.lastAccessed).toLocaleDateString()}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="users" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>User Activity</CardTitle>
                  <CardDescription>Track individual user engagement across applications</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>User</TableHead>
                          <TableHead>Department</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Apps Accessed</TableHead>
                          <TableHead>Total Sessions</TableHead>
                          <TableHead>Avg. Duration</TableHead>
                          <TableHead>Last Active</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {users.map((user) => (
                          <TableRow key={user.id}>
                            <TableCell>
                              <div>
                                <div className="font-medium">{user.name}</div>
                                <div className="text-xs text-muted-foreground">{user.email}</div>
                              </div>
                            </TableCell>
                            <TableCell>{user.department}</TableCell>
                            <TableCell><Badge variant="outline">{user.role}</Badge></TableCell>
                            <TableCell>{user.appsAccessed}</TableCell>
                            <TableCell>{user.totalSessions}</TableCell>
                            <TableCell>{user.avgDuration} min</TableCell>
                            <TableCell className="text-muted-foreground text-sm">
                              {new Date(user.lastActive).toLocaleDateString()}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="logs" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Access Logs</CardTitle>
                  <CardDescription>Detailed log of all application access events</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Timestamp</TableHead>
                          <TableHead>User</TableHead>
                          <TableHead>Application</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead>Duration</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {logs.slice(0, 20).map((log) => (
                          <TableRow key={log.id}>
                            <TableCell className="text-muted-foreground text-sm">
                              {new Date(log.timestamp).toLocaleString()}
                            </TableCell>
                            <TableCell className="font-medium">{log.user}</TableCell>
                            <TableCell>{log.app}</TableCell>
                            <TableCell><Badge variant="outline">{log.action}</Badge></TableCell>
                            <TableCell>{log.duration} min</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="insights" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Star className="h-5 w-5 text-yellow-500" />
                      Top Performing Apps
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {apps
                        .sort((a, b) => b.uniqueUsers - a.uniqueUsers)
                        .slice(0, 5)
                        .map((app, i) => (
                          <div key={app.id} className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <span className="text-lg font-bold text-muted-foreground w-6">{i + 1}</span>
                              <div>
                                <div className="font-medium">{app.name}</div>
                                <div className="text-xs text-muted-foreground">{app.uniqueUsers} users</div>
                              </div>
                            </div>
                            {getTrendIcon(app.trend, app.trendPercentage)}
                          </div>
                        ))}
                    </div>
                  </CardContent>
                </Card>
                
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <AlertTriangle className="h-5 w-5 text-yellow-500" />
                      Underutilized Apps
                    </CardTitle>
                    <CardDescription>Consider for retirement or consolidation</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {apps
                        .filter(a => a.status === "low" || a.status === "inactive")
                        .slice(0, 5)
                        .map((app) => (
                          <div key={app.id} className="flex items-center justify-between">
                            <div>
                              <div className="font-medium">{app.name}</div>
                              <div className="text-xs text-muted-foreground">
                                {app.uniqueUsers} users • Last accessed {new Date(app.lastAccessed).toLocaleDateString()}
                              </div>
                            </div>
                            {getStatusBadge(app.status)}
                          </div>
                        ))}
                    </div>
                  </CardContent>
                </Card>
                
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <UserCheck className="h-5 w-5 text-green-500" />
                      Power Users
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {users
                        .sort((a, b) => b.totalSessions - a.totalSessions)
                        .slice(0, 5)
                        .map((user) => (
                          <div key={user.id} className="flex items-center justify-between">
                            <div>
                              <div className="font-medium">{user.name}</div>
                              <div className="text-xs text-muted-foreground">{user.department} • {user.role}</div>
                            </div>
                            <Badge variant="outline">{user.totalSessions} sessions</Badge>
                          </div>
                        ))}
                    </div>
                  </CardContent>
                </Card>
                
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="h-5 w-5 text-blue-500" />
                      Usage by Department
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {["Clinical", "Finance", "Operations", "Executive", "IT"].map((dept) => {
                        const deptApps = apps.filter(a => a.department === dept);
                        const deptUsers = deptApps.reduce((sum, a) => sum + a.uniqueUsers, 0);
                        const maxUsers = 200;
                        return (
                          <div key={dept} className="space-y-1">
                            <div className="flex justify-between text-sm">
                              <span>{dept}</span>
                              <span className="text-muted-foreground">{deptUsers} users</span>
                            </div>
                            <Progress value={(deptUsers / maxUsers) * 100} className="h-2" />
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
