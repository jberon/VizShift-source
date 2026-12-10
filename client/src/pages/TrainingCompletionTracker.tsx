import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  ClipboardCheck,
  Users,
  BookOpen,
  Award,
  Clock,
  CheckCircle,
  AlertCircle,
  Calendar,
  TrendingUp,
  Building2,
  Mail,
  Download,
  Search,
  Filter,
  Target,
  GraduationCap,
  FileText,
  Play,
  Star,
  Trophy,
  ExternalLink,
  Gift,
  Shield,
  Zap,
  BarChart3,
} from "lucide-react";

interface UserProgress {
  id: string;
  name: string;
  department: string;
  role: string;
  coursesCompleted: number;
  totalCourses: number;
  progressPercent: number;
  status: "completed" | "in-progress" | "not-started" | "overdue";
  lastActivity: string;
  email: string;
}

interface Course {
  id: string;
  title: string;
  duration: string;
  level: "beginner" | "intermediate" | "advanced";
  prerequisite: string | null;
  assignedRoles: string[];
  requiredFor: string[];
  completionRate: number;
  nextSession: string;
  isRequired: boolean;
}

interface DepartmentProgress {
  department: string;
  totalUsers: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  overdue: number;
  completionRate: number;
}

interface Certification {
  id: string;
  name: string;
  provider: string;
  level: string;
  requirements: string[];
  examCost: string;
  validityPeriod: string;
  registrationUrl: string;
  usersAchieved: number;
  totalEligible: number;
}

interface UserCertification {
  id: string;
  userName: string;
  certification: string;
  achievedDate: string;
  expiryDate: string;
  status: "active" | "expiring-soon" | "expired";
}

const userProgressData: UserProgress[] = [
  { id: "1", name: "Sarah Chen", department: "Finance", role: "Analyst", coursesCompleted: 8, totalCourses: 8, progressPercent: 100, status: "completed", lastActivity: "2 days ago", email: "sarah.chen@company.com" },
  { id: "2", name: "Michael Rodriguez", department: "Sales", role: "Manager", coursesCompleted: 6, totalCourses: 8, progressPercent: 75, status: "in-progress", lastActivity: "1 day ago", email: "m.rodriguez@company.com" },
  { id: "3", name: "Emily Watson", department: "Marketing", role: "Specialist", coursesCompleted: 4, totalCourses: 8, progressPercent: 50, status: "in-progress", lastActivity: "3 days ago", email: "e.watson@company.com" },
  { id: "4", name: "David Kim", department: "Operations", role: "Director", coursesCompleted: 0, totalCourses: 8, progressPercent: 0, status: "not-started", lastActivity: "Never", email: "d.kim@company.com" },
  { id: "5", name: "Jennifer Lee", department: "Finance", role: "Senior Analyst", coursesCompleted: 2, totalCourses: 8, progressPercent: 25, status: "overdue", lastActivity: "14 days ago", email: "j.lee@company.com" },
  { id: "6", name: "Robert Taylor", department: "IT", role: "Developer", coursesCompleted: 8, totalCourses: 8, progressPercent: 100, status: "completed", lastActivity: "5 days ago", email: "r.taylor@company.com" },
  { id: "7", name: "Amanda White", department: "HR", role: "Coordinator", coursesCompleted: 5, totalCourses: 8, progressPercent: 63, status: "in-progress", lastActivity: "Today", email: "a.white@company.com" },
  { id: "8", name: "James Brown", department: "Sales", role: "Executive", coursesCompleted: 1, totalCourses: 8, progressPercent: 13, status: "overdue", lastActivity: "21 days ago", email: "j.brown@company.com" },
  { id: "9", name: "Lisa Martinez", department: "Marketing", role: "Manager", coursesCompleted: 7, totalCourses: 8, progressPercent: 88, status: "in-progress", lastActivity: "Yesterday", email: "l.martinez@company.com" },
  { id: "10", name: "Chris Johnson", department: "Operations", role: "Analyst", coursesCompleted: 3, totalCourses: 8, progressPercent: 38, status: "in-progress", lastActivity: "4 days ago", email: "c.johnson@company.com" },
];

const coursesData: Course[] = [
  { id: "1", title: "Power BI Fundamentals", duration: "4 hours", level: "beginner", prerequisite: null, assignedRoles: ["All"], requiredFor: ["All Departments"], completionRate: 78, nextSession: "Feb 5, 2026", isRequired: true },
  { id: "2", title: "Data Modeling Essentials", duration: "6 hours", level: "intermediate", prerequisite: "Power BI Fundamentals", assignedRoles: ["Analyst", "Developer"], requiredFor: ["Finance", "IT"], completionRate: 65, nextSession: "Feb 10, 2026", isRequired: true },
  { id: "3", title: "DAX Formulas & Calculations", duration: "8 hours", level: "intermediate", prerequisite: "Data Modeling Essentials", assignedRoles: ["Analyst", "Developer", "Senior Analyst"], requiredFor: ["Finance"], completionRate: 52, nextSession: "Feb 15, 2026", isRequired: true },
  { id: "4", title: "Report Design Best Practices", duration: "3 hours", level: "beginner", prerequisite: "Power BI Fundamentals", assignedRoles: ["All"], requiredFor: ["All Departments"], completionRate: 71, nextSession: "Feb 8, 2026", isRequired: true },
  { id: "5", title: "Power BI Service Administration", duration: "5 hours", level: "advanced", prerequisite: "Data Modeling Essentials", assignedRoles: ["Developer", "Admin"], requiredFor: ["IT"], completionRate: 34, nextSession: "Feb 20, 2026", isRequired: false },
  { id: "6", title: "Row-Level Security Implementation", duration: "4 hours", level: "advanced", prerequisite: "DAX Formulas & Calculations", assignedRoles: ["Developer", "Admin", "Senior Analyst"], requiredFor: ["IT", "Finance"], completionRate: 28, nextSession: "Feb 25, 2026", isRequired: false },
  { id: "7", title: "Advanced Visualization Techniques", duration: "4 hours", level: "intermediate", prerequisite: "Report Design Best Practices", assignedRoles: ["Analyst", "Specialist", "Manager"], requiredFor: ["Marketing", "Sales"], completionRate: 45, nextSession: "Feb 12, 2026", isRequired: false },
  { id: "8", title: "Qlik to Power BI Migration", duration: "6 hours", level: "intermediate", prerequisite: "Power BI Fundamentals", assignedRoles: ["Analyst", "Developer"], requiredFor: ["All Migrating Teams"], completionRate: 38, nextSession: "Feb 18, 2026", isRequired: true },
];

const departmentProgressData: DepartmentProgress[] = [
  { department: "Finance", totalUsers: 48, completed: 32, inProgress: 12, notStarted: 2, overdue: 2, completionRate: 67 },
  { department: "Sales", totalUsers: 85, completed: 45, inProgress: 28, notStarted: 8, overdue: 4, completionRate: 53 },
  { department: "Marketing", totalUsers: 42, completed: 28, inProgress: 10, notStarted: 3, overdue: 1, completionRate: 67 },
  { department: "Operations", totalUsers: 65, completed: 35, inProgress: 20, notStarted: 6, overdue: 4, completionRate: 54 },
  { department: "IT", totalUsers: 38, completed: 30, inProgress: 6, notStarted: 1, overdue: 1, completionRate: 79 },
  { department: "HR", totalUsers: 25, completed: 18, inProgress: 5, notStarted: 1, overdue: 1, completionRate: 72 },
];

const certificationsData: Certification[] = [
  { id: "1", name: "Microsoft Certified: Power BI Data Analyst Associate", provider: "Microsoft", level: "Associate", requirements: ["Complete PL-300 Exam", "Experience with data visualization", "DAX proficiency"], examCost: "$165", validityPeriod: "2 years", registrationUrl: "https://learn.microsoft.com/certifications/power-bi-data-analyst-associate", usersAchieved: 24, totalEligible: 120 },
  { id: "2", name: "Microsoft Certified: Azure Enterprise Data Analyst Associate", provider: "Microsoft", level: "Associate", requirements: ["Complete DP-500 Exam", "Azure experience", "Power BI expertise"], examCost: "$165", validityPeriod: "2 years", registrationUrl: "https://learn.microsoft.com/certifications/azure-enterprise-data-analyst-associate", usersAchieved: 8, totalEligible: 45 },
  { id: "3", name: "Microsoft Certified: Fabric Analytics Engineer Associate", provider: "Microsoft", level: "Associate", requirements: ["Complete DP-600 Exam", "Fabric experience", "Data engineering skills"], examCost: "$165", validityPeriod: "2 years", registrationUrl: "https://learn.microsoft.com/certifications/fabric-analytics-engineer-associate", usersAchieved: 3, totalEligible: 30 },
];

const userCertificationsData: UserCertification[] = [
  { id: "1", userName: "Sarah Chen", certification: "PL-300", achievedDate: "Nov 15, 2025", expiryDate: "Nov 15, 2027", status: "active" },
  { id: "2", userName: "Robert Taylor", certification: "PL-300", achievedDate: "Oct 20, 2025", expiryDate: "Oct 20, 2027", status: "active" },
  { id: "3", userName: "Michael Rodriguez", certification: "PL-300", achievedDate: "Aug 10, 2024", expiryDate: "Aug 10, 2026", status: "expiring-soon" },
  { id: "4", userName: "Lisa Martinez", certification: "DP-500", achievedDate: "Dec 5, 2025", expiryDate: "Dec 5, 2027", status: "active" },
  { id: "5", userName: "Amanda White", certification: "PL-300", achievedDate: "Jan 15, 2024", expiryDate: "Jan 15, 2026", status: "expired" },
];

function getStatusBadge(status: UserProgress["status"]) {
  switch (status) {
    case "completed":
      return <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Completed</Badge>;
    case "in-progress":
      return <Badge className="bg-blue-500/10 text-blue-600 border-blue-500/20">In Progress</Badge>;
    case "not-started":
      return <Badge variant="secondary">Not Started</Badge>;
    case "overdue":
      return <Badge variant="destructive">Overdue</Badge>;
  }
}

function getLevelBadge(level: Course["level"]) {
  switch (level) {
    case "beginner":
      return <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Beginner</Badge>;
    case "intermediate":
      return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Intermediate</Badge>;
    case "advanced":
      return <Badge className="bg-red-500/10 text-red-600 border-red-500/20">Advanced</Badge>;
  }
}

function getCertStatusBadge(status: UserCertification["status"]) {
  switch (status) {
    case "active":
      return <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Active</Badge>;
    case "expiring-soon":
      return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Expiring Soon</Badge>;
    case "expired":
      return <Badge variant="destructive">Expired</Badge>;
  }
}

export default function TrainingCompletionTracker() {
  const { isDemoMode } = useDemoMode();
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const totalUsers = userProgressData.length;
  const completedUsers = userProgressData.filter(u => u.status === "completed").length;
  const overdueUsers = userProgressData.filter(u => u.status === "overdue").length;
  const inProgressUsers = userProgressData.filter(u => u.status === "in-progress").length;
  const overallCompletion = Math.round((completedUsers / totalUsers) * 100);

  const filteredUsers = userProgressData.filter(user => {
    const matchesDepartment = departmentFilter === "all" || user.department === departmentFilter;
    const matchesStatus = statusFilter === "all" || user.status === statusFilter;
    const matchesSearch = user.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                         user.email.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesDepartment && matchesStatus && matchesSearch;
  });

  const departments = Array.from(new Set(userProgressData.map(u => u.department)));

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-blue-500/10 rounded-full flex items-center justify-center mb-4">
              <ClipboardCheck className="w-8 h-8 text-blue-500" />
            </div>
            <CardTitle>Training Completion Tracker</CardTitle>
            <CardDescription>
              Enable Demo Mode to access the training completion tracker for Power BI adoption monitoring.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Track training progress, manage courses, monitor certifications, and ensure successful Power BI adoption across your organization.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-blue-500/10 rounded-lg">
          <ClipboardCheck className="w-6 h-6 text-blue-500" />
        </div>
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Training Completion Tracker</h1>
          <p className="text-muted-foreground" data-testid="text-page-description">Track and manage Power BI training progress for your organization</p>
        </div>
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">
            <BarChart3 className="w-4 h-4 mr-2" />
            Training Overview
          </TabsTrigger>
          <TabsTrigger value="users" data-testid="tab-users">
            <Users className="w-4 h-4 mr-2" />
            User Progress
          </TabsTrigger>
          <TabsTrigger value="courses" data-testid="tab-courses">
            <BookOpen className="w-4 h-4 mr-2" />
            Course Management
          </TabsTrigger>
          <TabsTrigger value="certifications" data-testid="tab-certifications">
            <Award className="w-4 h-4 mr-2" />
            Certifications
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card data-testid="card-overall-progress">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-blue-500/10 rounded-lg">
                    <Target className="w-5 h-5 text-blue-500" />
                  </div>
                  <div className="flex-1">
                    <p className="text-2xl font-bold">{overallCompletion}%</p>
                    <p className="text-xs text-muted-foreground">Overall Completion</p>
                  </div>
                </div>
                <Progress value={overallCompletion} className="mt-3 h-2" />
              </CardContent>
            </Card>
            <Card data-testid="card-completed-users">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-green-500/10 rounded-lg">
                    <CheckCircle className="w-5 h-5 text-green-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{completedUsers}/{totalUsers}</p>
                    <p className="text-xs text-muted-foreground">Users Completed</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-in-progress">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-blue-500/10 rounded-lg">
                    <Play className="w-5 h-5 text-blue-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{inProgressUsers}</p>
                    <p className="text-xs text-muted-foreground">In Progress</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-overdue">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-red-500/10 rounded-lg">
                    <AlertCircle className="w-5 h-5 text-red-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{overdueUsers}</p>
                    <p className="text-xs text-muted-foreground">Overdue</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card data-testid="card-department-completion">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-blue-500" />
                  Completion by Department
                </CardTitle>
                <CardDescription>Training completion rates across departments</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px] pr-4">
                  <div className="space-y-4">
                    {departmentProgressData.map((dept) => (
                      <div key={dept.department} className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-medium">{dept.department}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-sm text-muted-foreground">
                              {dept.completed}/{dept.totalUsers} users
                            </span>
                            <Badge variant="outline" className={
                              dept.completionRate >= 70 ? "bg-green-500/10 text-green-600 border-green-500/20" :
                              dept.completionRate >= 50 ? "bg-yellow-500/10 text-yellow-600 border-yellow-500/20" :
                              "bg-red-500/10 text-red-600 border-red-500/20"
                            }>
                              {dept.completionRate}%
                            </Badge>
                          </div>
                        </div>
                        <Progress value={dept.completionRate} className="h-2" />
                        <div className="flex gap-4 text-xs text-muted-foreground">
                          <span className="text-green-600">{dept.completed} completed</span>
                          <span className="text-blue-600">{dept.inProgress} in progress</span>
                          <span className="text-gray-500">{dept.notStarted} not started</span>
                          {dept.overdue > 0 && <span className="text-red-600">{dept.overdue} overdue</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card data-testid="card-training-summary">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-blue-500" />
                  Training Program Summary
                </CardTitle>
                <CardDescription>Required vs optional training overview</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 bg-blue-500/5 rounded-lg border border-blue-500/20">
                      <div className="flex items-center gap-2 mb-2">
                        <Shield className="w-4 h-4 text-blue-500" />
                        <span className="font-medium">Required Courses</span>
                      </div>
                      <p className="text-2xl font-bold">{coursesData.filter(c => c.isRequired).length}</p>
                      <p className="text-xs text-muted-foreground">Must complete by deadline</p>
                    </div>
                    <div className="p-4 bg-purple-500/5 rounded-lg border border-purple-500/20">
                      <div className="flex items-center gap-2 mb-2">
                        <Star className="w-4 h-4 text-purple-500" />
                        <span className="font-medium">Optional Courses</span>
                      </div>
                      <p className="text-2xl font-bold">{coursesData.filter(c => !c.isRequired).length}</p>
                      <p className="text-xs text-muted-foreground">Recommended for advancement</p>
                    </div>
                  </div>

                  <div className="p-4 bg-muted/50 rounded-lg">
                    <div className="flex items-center gap-2 mb-3">
                      <Calendar className="w-4 h-4 text-blue-500" />
                      <span className="font-medium">Upcoming Deadlines</span>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm">
                        <span>Phase 1 Training (Fundamentals)</span>
                        <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Completed</Badge>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span>Phase 2 Training (Intermediate)</span>
                        <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Feb 28, 2026</Badge>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span>Phase 3 Training (Advanced)</span>
                        <Badge variant="outline">Mar 31, 2026</Badge>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 p-3 bg-green-500/5 rounded-lg border border-green-500/20">
                    <TrendingUp className="w-5 h-5 text-green-500" />
                    <div>
                      <p className="font-medium text-sm">Trending Up</p>
                      <p className="text-xs text-muted-foreground">12% increase in completions this month</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="users" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="w-5 h-5 text-blue-500" />
                    Individual User Progress
                  </CardTitle>
                  <CardDescription>Track training status for each team member</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" data-testid="btn-send-bulk-reminder">
                    <Mail className="w-4 h-4 mr-2" />
                    Send Bulk Reminder
                  </Button>
                  <Button variant="outline" size="sm" data-testid="btn-export-progress">
                    <Download className="w-4 h-4 mr-2" />
                    Export Report
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-4 mb-4 flex-wrap">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Search by name or email..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9"
                    data-testid="input-search-users"
                  />
                </div>
                <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                  <SelectTrigger className="w-[180px]" data-testid="select-department-filter">
                    <Filter className="w-4 h-4 mr-2" />
                    <SelectValue placeholder="Department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Departments</SelectItem>
                    {departments.map(dept => (
                      <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[150px]" data-testid="select-status-filter">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="in-progress">In Progress</SelectItem>
                    <SelectItem value="not-started">Not Started</SelectItem>
                    <SelectItem value="overdue">Overdue</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Courses Completed</TableHead>
                      <TableHead>Progress</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Last Activity</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredUsers.map((user) => (
                      <TableRow key={user.id} data-testid={`row-user-${user.id}`}>
                        <TableCell className="font-medium">{user.name}</TableCell>
                        <TableCell>{user.department}</TableCell>
                        <TableCell>{user.role}</TableCell>
                        <TableCell>{user.coursesCompleted}/{user.totalCourses}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Progress value={user.progressPercent} className="w-20 h-2" />
                            <span className="text-sm text-muted-foreground">{user.progressPercent}%</span>
                          </div>
                        </TableCell>
                        <TableCell>{getStatusBadge(user.status)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{user.lastActivity}</TableCell>
                        <TableCell>
                          <Button 
                            variant="ghost" 
                            size="sm"
                            data-testid={`btn-remind-${user.id}`}
                            disabled={user.status === "completed"}
                          >
                            <Mail className="w-4 h-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="courses" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <BookOpen className="w-5 h-5 text-blue-500" />
                    Available Courses
                  </CardTitle>
                  <CardDescription>Manage training courses and assignments</CardDescription>
                </div>
                <Button data-testid="btn-add-course">
                  <BookOpen className="w-4 h-4 mr-2" />
                  Add New Course
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <div className="space-y-4">
                  {coursesData.map((course) => (
                    <Card key={course.id} className="hover-elevate" data-testid={`card-course-${course.id}`}>
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-2">
                              <h3 className="font-semibold">{course.title}</h3>
                              {course.isRequired && (
                                <Badge className="bg-blue-500/10 text-blue-600 border-blue-500/20">Required</Badge>
                              )}
                              {getLevelBadge(course.level)}
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                              <div>
                                <p className="text-muted-foreground">Duration</p>
                                <p className="font-medium flex items-center gap-1">
                                  <Clock className="w-3 h-3" /> {course.duration}
                                </p>
                              </div>
                              <div>
                                <p className="text-muted-foreground">Prerequisite</p>
                                <p className="font-medium">{course.prerequisite || "None"}</p>
                              </div>
                              <div>
                                <p className="text-muted-foreground">Assigned Roles</p>
                                <p className="font-medium">{course.assignedRoles.join(", ")}</p>
                              </div>
                              <div>
                                <p className="text-muted-foreground">Next Session</p>
                                <p className="font-medium flex items-center gap-1">
                                  <Calendar className="w-3 h-3" /> {course.nextSession}
                                </p>
                              </div>
                            </div>
                            <div className="mt-3">
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-xs text-muted-foreground">Completion Rate</span>
                                <span className="text-xs font-medium">{course.completionRate}%</span>
                              </div>
                              <Progress value={course.completionRate} className="h-2" />
                            </div>
                          </div>
                          <div className="flex flex-col gap-2">
                            <Button variant="outline" size="sm" data-testid={`btn-edit-course-${course.id}`}>
                              <FileText className="w-4 h-4 mr-1" />
                              Details
                            </Button>
                            <Button variant="outline" size="sm" data-testid={`btn-schedule-course-${course.id}`}>
                              <Calendar className="w-4 h-4 mr-1" />
                              Schedule
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="certifications" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card data-testid="card-total-certified">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-blue-500/10 rounded-lg">
                    <Award className="w-5 h-5 text-blue-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">35</p>
                    <p className="text-xs text-muted-foreground">Total Certified</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-expiring-soon">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-yellow-500/10 rounded-lg">
                    <Clock className="w-5 h-5 text-yellow-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">5</p>
                    <p className="text-xs text-muted-foreground">Expiring Soon</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card data-testid="card-rewards-earned">
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-purple-500/10 rounded-lg">
                    <Trophy className="w-5 h-5 text-purple-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">12</p>
                    <p className="text-xs text-muted-foreground">Rewards Earned</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card data-testid="card-available-certifications">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-blue-500" />
                Available Power BI Certifications
              </CardTitle>
              <CardDescription>Microsoft certifications for Power BI professionals</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {certificationsData.map((cert) => (
                  <Card key={cert.id} className="bg-muted/30" data-testid={`card-cert-${cert.id}`}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <Award className="w-5 h-5 text-blue-500" />
                            <h3 className="font-semibold">{cert.name}</h3>
                            <Badge variant="outline">{cert.level}</Badge>
                          </div>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm mb-3">
                            <div>
                              <p className="text-muted-foreground">Provider</p>
                              <p className="font-medium">{cert.provider}</p>
                            </div>
                            <div>
                              <p className="text-muted-foreground">Exam Cost</p>
                              <p className="font-medium">{cert.examCost}</p>
                            </div>
                            <div>
                              <p className="text-muted-foreground">Validity</p>
                              <p className="font-medium">{cert.validityPeriod}</p>
                            </div>
                            <div>
                              <p className="text-muted-foreground">Achieved</p>
                              <p className="font-medium">{cert.usersAchieved}/{cert.totalEligible} users</p>
                            </div>
                          </div>
                          <div>
                            <p className="text-sm text-muted-foreground mb-1">Requirements:</p>
                            <div className="flex flex-wrap gap-2">
                              {cert.requirements.map((req, idx) => (
                                <Badge key={idx} variant="secondary" className="text-xs">{req}</Badge>
                              ))}
                            </div>
                          </div>
                        </div>
                        <Button variant="outline" size="sm" data-testid={`btn-register-${cert.id}`}>
                          <ExternalLink className="w-4 h-4 mr-1" />
                          Register
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card data-testid="card-certification-tracking">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-blue-500" />
                  Certification Tracking
                </CardTitle>
                <CardDescription>Monitor team certification status and expiry</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[250px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>User</TableHead>
                        <TableHead>Certification</TableHead>
                        <TableHead>Achieved</TableHead>
                        <TableHead>Expiry</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {userCertificationsData.map((userCert) => (
                        <TableRow key={userCert.id} data-testid={`row-cert-${userCert.id}`}>
                          <TableCell className="font-medium">{userCert.userName}</TableCell>
                          <TableCell>{userCert.certification}</TableCell>
                          <TableCell className="text-sm">{userCert.achievedDate}</TableCell>
                          <TableCell className="text-sm">{userCert.expiryDate}</TableCell>
                          <TableCell>{getCertStatusBadge(userCert.status)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card data-testid="card-rewards-program">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gift className="w-5 h-5 text-purple-500" />
                  Rewards & Recognition Program
                </CardTitle>
                <CardDescription>Incentives for certification and training completion</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 bg-gradient-to-r from-yellow-500/10 to-orange-500/10 rounded-lg border border-yellow-500/20">
                    <div className="flex items-center gap-3 mb-2">
                      <Trophy className="w-6 h-6 text-yellow-500" />
                      <div>
                        <p className="font-semibold">Certification Bonus</p>
                        <p className="text-sm text-muted-foreground">$500 bonus for PL-300 certification</p>
                      </div>
                    </div>
                  </div>
                  <div className="p-4 bg-gradient-to-r from-blue-500/10 to-cyan-500/10 rounded-lg border border-blue-500/20">
                    <div className="flex items-center gap-3 mb-2">
                      <Star className="w-6 h-6 text-blue-500" />
                      <div>
                        <p className="font-semibold">Training Champion</p>
                        <p className="text-sm text-muted-foreground">Recognition for completing all courses</p>
                      </div>
                    </div>
                  </div>
                  <div className="p-4 bg-gradient-to-r from-purple-500/10 to-pink-500/10 rounded-lg border border-purple-500/20">
                    <div className="flex items-center gap-3 mb-2">
                      <Zap className="w-6 h-6 text-purple-500" />
                      <div>
                        <p className="font-semibold">Fast Learner Award</p>
                        <p className="text-sm text-muted-foreground">Complete training 2 weeks early</p>
                      </div>
                    </div>
                  </div>
                  <Button className="w-full" variant="outline" data-testid="btn-view-all-rewards">
                    View All Rewards
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
