import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  GraduationCap,
  Play,
  CheckCircle,
  Clock,
  Award,
  BookOpen,
  Video,
  FileText,
  ChevronRight,
  Lock,
  Star,
  Trophy,
  Target,
  Zap,
  BarChart3,
  Database,
  Shield,
  Code2,
  Users,
  Sparkles,
} from "lucide-react";

interface Module {
  id: string;
  title: string;
  description: string;
  duration: string;
  lessons: number;
  completed: number;
  level: "beginner" | "intermediate" | "advanced";
  category: string;
  icon: React.ComponentType<{ className?: string }>;
  locked?: boolean;
}

interface Lesson {
  id: string;
  title: string;
  type: "video" | "reading" | "quiz" | "exercise";
  duration: string;
  completed: boolean;
}

const modules: Module[] = [
  {
    id: "1",
    title: "Getting Started with Power BI",
    description: "Learn the basics of Power BI Desktop, including interface navigation, connecting to data, and creating your first report.",
    duration: "2 hours",
    lessons: 8,
    completed: 8,
    level: "beginner",
    category: "Fundamentals",
    icon: BookOpen,
  },
  {
    id: "2",
    title: "DAX Fundamentals",
    description: "Master the basics of Data Analysis Expressions (DAX) for creating calculated columns, measures, and tables.",
    duration: "3 hours",
    lessons: 12,
    completed: 10,
    level: "beginner",
    category: "DAX",
    icon: Code2,
  },
  {
    id: "3",
    title: "Data Modeling Best Practices",
    description: "Learn star schema design, relationships, and optimization techniques for performant Power BI models.",
    duration: "2.5 hours",
    lessons: 10,
    completed: 5,
    level: "intermediate",
    category: "Data Modeling",
    icon: Database,
  },
  {
    id: "4",
    title: "Advanced DAX Patterns",
    description: "Deep dive into time intelligence, context transition, CALCULATE, and advanced filtering patterns.",
    duration: "4 hours",
    lessons: 15,
    completed: 0,
    level: "advanced",
    category: "DAX",
    icon: Sparkles,
  },
  {
    id: "5",
    title: "Row-Level Security (RLS)",
    description: "Implement security in Power BI with dynamic RLS, roles, and Azure AD integration.",
    duration: "1.5 hours",
    lessons: 6,
    completed: 0,
    level: "intermediate",
    category: "Security",
    icon: Shield,
  },
  {
    id: "6",
    title: "Power BI Service & Workspaces",
    description: "Publish, share, and collaborate on reports in the Power BI Service with workspaces and apps.",
    duration: "2 hours",
    lessons: 8,
    completed: 0,
    level: "beginner",
    category: "Deployment",
    icon: Users,
  },
  {
    id: "7",
    title: "Performance Optimization",
    description: "Optimize report performance with best practices for queries, visuals, and data refresh.",
    duration: "2.5 hours",
    lessons: 10,
    completed: 0,
    level: "advanced",
    category: "Performance",
    icon: Zap,
    locked: true,
  },
  {
    id: "8",
    title: "Qlik to Power BI Migration",
    description: "Specialized course on converting Qlik applications to Power BI, including expression mapping and data model translation.",
    duration: "3 hours",
    lessons: 12,
    completed: 0,
    level: "intermediate",
    category: "Migration",
    icon: BarChart3,
    locked: true,
  },
];

const currentLessons: Lesson[] = [
  { id: "1", title: "Introduction to Star Schema", type: "video", duration: "12 min", completed: true },
  { id: "2", title: "Fact vs Dimension Tables", type: "reading", duration: "8 min", completed: true },
  { id: "3", title: "Creating Relationships", type: "video", duration: "15 min", completed: true },
  { id: "4", title: "Relationship Types Quiz", type: "quiz", duration: "10 min", completed: true },
  { id: "5", title: "Building a Star Schema", type: "exercise", duration: "20 min", completed: true },
  { id: "6", title: "Many-to-Many Relationships", type: "video", duration: "18 min", completed: false },
  { id: "7", title: "Role-Playing Dimensions", type: "reading", duration: "10 min", completed: false },
  { id: "8", title: "Slowly Changing Dimensions", type: "video", duration: "15 min", completed: false },
  { id: "9", title: "Data Model Optimization", type: "video", duration: "20 min", completed: false },
  { id: "10", title: "Final Assessment", type: "quiz", duration: "30 min", completed: false },
];

const achievements = [
  { id: "1", title: "First Steps", description: "Complete your first lesson", icon: Star, earned: true },
  { id: "2", title: "Module Master", description: "Complete an entire module", icon: Trophy, earned: true },
  { id: "3", title: "DAX Apprentice", description: "Complete DAX Fundamentals", icon: Code2, earned: false },
  { id: "4", title: "Security Expert", description: "Complete RLS module", icon: Shield, earned: false },
  { id: "5", title: "Speedrunner", description: "Complete 5 lessons in one day", icon: Zap, earned: true },
  { id: "6", title: "Perfectionist", description: "Score 100% on a quiz", icon: Target, earned: true },
];

function getLevelBadgeColor(level: Module["level"]) {
  switch (level) {
    case "beginner": return "bg-green-500/10 text-green-600 border-green-500/20";
    case "intermediate": return "bg-yellow-500/10 text-yellow-600 border-yellow-500/20";
    case "advanced": return "bg-red-500/10 text-red-600 border-red-500/20";
  }
}

function getLessonIcon(type: Lesson["type"]) {
  switch (type) {
    case "video": return Video;
    case "reading": return FileText;
    case "quiz": return Target;
    case "exercise": return Code2;
  }
}

export default function TrainingModules() {
  const { isDemoMode } = useDemoMode();
  const [selectedModule, setSelectedModule] = useState<Module | null>(null);

  const totalLessons = modules.reduce((acc, m) => acc + m.lessons, 0);
  const completedLessons = modules.reduce((acc, m) => acc + m.completed, 0);
  const overallProgress = Math.round((completedLessons / totalLessons) * 100);

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <GraduationCap className="w-8 h-8 text-primary" />
            </div>
            <CardTitle>Training Modules</CardTitle>
            <CardDescription>
              Enable Demo Mode to access interactive Power BI training courses with video lessons, quizzes, and certifications.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Learn Power BI from beginner to advanced with specialized migration training for Qlik users.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2 bg-primary/10 rounded-lg">
          <GraduationCap className="w-6 h-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Training Modules</h1>
          <p className="text-muted-foreground">Interactive Power BI courses for your migration team</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <BookOpen className="w-5 h-5 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{modules.length}</p>
                <p className="text-xs text-muted-foreground">Modules Available</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <CheckCircle className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{completedLessons}/{totalLessons}</p>
                <p className="text-xs text-muted-foreground">Lessons Completed</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <Clock className="w-5 h-5 text-purple-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">8.5h</p>
                <p className="text-xs text-muted-foreground">Learning Time</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-yellow-500/10 rounded-lg">
                <Award className="w-5 h-5 text-yellow-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{achievements.filter(a => a.earned).length}/{achievements.length}</p>
                <p className="text-xs text-muted-foreground">Achievements</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="modules">
        <TabsList>
          <TabsTrigger value="modules" data-testid="tab-modules">
            <BookOpen className="w-4 h-4 mr-2" />
            All Modules
          </TabsTrigger>
          <TabsTrigger value="current" data-testid="tab-current">
            <Play className="w-4 h-4 mr-2" />
            Continue Learning
          </TabsTrigger>
          <TabsTrigger value="achievements" data-testid="tab-achievements">
            <Trophy className="w-4 h-4 mr-2" />
            Achievements
          </TabsTrigger>
        </TabsList>

        <TabsContent value="modules" className="mt-4">
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">Overall Progress</span>
              <span className="text-sm text-muted-foreground">{overallProgress}%</span>
            </div>
            <Progress value={overallProgress} className="h-2" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {modules.map((module) => {
              const progress = Math.round((module.completed / module.lessons) * 100);
              const ModuleIcon = module.icon;
              return (
                <Card
                  key={module.id}
                  className={`cursor-pointer hover-elevate ${module.locked ? "opacity-60" : ""}`}
                  onClick={() => !module.locked && setSelectedModule(module)}
                  data-testid={`module-card-${module.id}`}
                >
                  <CardHeader>
                    <div className="flex items-center justify-between mb-2">
                      <div className={`p-2 rounded-lg ${module.locked ? "bg-muted" : "bg-primary/10"}`}>
                        {module.locked ? <Lock className="w-5 h-5 text-muted-foreground" /> : <ModuleIcon className="w-5 h-5 text-primary" />}
                      </div>
                      <Badge variant="outline" className={getLevelBadgeColor(module.level)}>
                        {module.level}
                      </Badge>
                    </div>
                    <CardTitle className="text-lg">{module.title}</CardTitle>
                    <CardDescription className="line-clamp-2">{module.description}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-sm text-muted-foreground">
                        <div className="flex items-center gap-1">
                          <Clock className="w-4 h-4" />
                          {module.duration}
                        </div>
                        <div className="flex items-center gap-1">
                          <FileText className="w-4 h-4" />
                          {module.lessons} lessons
                        </div>
                      </div>
                      {!module.locked && (
                        <>
                          <Progress value={progress} className="h-2" />
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-muted-foreground">
                              {module.completed}/{module.lessons} completed
                            </span>
                            {progress === 100 && (
                              <Badge className="bg-green-500/10 text-green-600 border-0">
                                <CheckCircle className="w-3 h-3 mr-1" />
                                Completed
                              </Badge>
                            )}
                          </div>
                        </>
                      )}
                      {module.locked && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Lock className="w-4 h-4" />
                          Complete prerequisites to unlock
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="current" className="mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <Card>
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-primary/10 rounded-lg">
                      <Database className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <CardTitle>Data Modeling Best Practices</CardTitle>
                      <CardDescription>Continue where you left off</CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="mb-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm">Progress</span>
                      <span className="text-sm font-medium">50%</span>
                    </div>
                    <Progress value={50} className="h-2" />
                  </div>

                  <div className="space-y-2">
                    {currentLessons.map((lesson, index) => {
                      const LessonIcon = getLessonIcon(lesson.type);
                      const isNext = !lesson.completed && (index === 0 || currentLessons[index - 1].completed);
                      return (
                        <div
                          key={lesson.id}
                          className={`flex items-center gap-3 p-3 rounded-lg border ${
                            lesson.completed ? "bg-green-500/5 border-green-500/20" :
                            isNext ? "bg-primary/5 border-primary/20" : "border-border"
                          }`}
                        >
                          <div className={`p-2 rounded-lg ${
                            lesson.completed ? "bg-green-500/10" :
                            isNext ? "bg-primary/10" : "bg-muted"
                          }`}>
                            {lesson.completed ? (
                              <CheckCircle className="w-4 h-4 text-green-500" />
                            ) : (
                              <LessonIcon className={`w-4 h-4 ${isNext ? "text-primary" : "text-muted-foreground"}`} />
                            )}
                          </div>
                          <div className="flex-1">
                            <p className="font-medium text-sm">{lesson.title}</p>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span className="capitalize">{lesson.type}</span>
                              <span>•</span>
                              <span>{lesson.duration}</span>
                            </div>
                          </div>
                          {isNext && (
                            <Button size="sm" data-testid={`btn-start-${lesson.id}`}>
                              <Play className="w-4 h-4 mr-1" />
                              Start
                            </Button>
                          )}
                          {lesson.completed && (
                            <Button variant="ghost" size="sm" data-testid={`btn-review-${lesson.id}`}>
                              Review
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Up Next</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {modules.filter(m => m.completed < m.lessons && !m.locked).slice(0, 3).map((module) => {
                    const ModuleIcon = module.icon;
                    return (
                      <div key={module.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50 cursor-pointer">
                        <div className="p-2 bg-primary/10 rounded-lg">
                          <ModuleIcon className="w-4 h-4 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm truncate">{module.title}</p>
                          <p className="text-xs text-muted-foreground">{module.completed}/{module.lessons} lessons</p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-muted-foreground" />
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Learning Stats</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">This Week</span>
                    <span className="font-medium">3.5 hours</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Streak</span>
                    <span className="font-medium">5 days</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Quiz Average</span>
                    <span className="font-medium">92%</span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Certificates</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-3 p-3 bg-green-500/10 rounded-lg border border-green-500/20">
                    <Award className="w-8 h-8 text-green-600" />
                    <div>
                      <p className="font-medium text-sm">Power BI Fundamentals</p>
                      <p className="text-xs text-muted-foreground">Earned Jan 15, 2024</p>
                    </div>
                  </div>
                  <Button variant="outline" className="w-full mt-3" data-testid="btn-view-certificates">
                    View All Certificates
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="achievements" className="mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {achievements.map((achievement) => {
              const AchievementIcon = achievement.icon;
              return (
                <Card key={achievement.id} className={achievement.earned ? "" : "opacity-50"}>
                  <CardContent className="p-6 text-center">
                    <div className={`mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4 ${
                      achievement.earned ? "bg-yellow-500/10" : "bg-muted"
                    }`}>
                      <AchievementIcon className={`w-8 h-8 ${achievement.earned ? "text-yellow-500" : "text-muted-foreground"}`} />
                    </div>
                    <h3 className="font-semibold mb-1">{achievement.title}</h3>
                    <p className="text-sm text-muted-foreground">{achievement.description}</p>
                    {achievement.earned && (
                      <Badge className="mt-3 bg-yellow-500/10 text-yellow-600 border-0">
                        <Star className="w-3 h-3 mr-1" />
                        Earned
                      </Badge>
                    )}
                    {!achievement.earned && (
                      <Badge variant="outline" className="mt-3">
                        <Lock className="w-3 h-3 mr-1" />
                        Locked
                      </Badge>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Your Progress</CardTitle>
              <CardDescription>Track your learning journey achievements</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-6">
                <div className="relative">
                  <svg className="w-24 h-24 transform -rotate-90">
                    <circle
                      cx="48"
                      cy="48"
                      r="40"
                      stroke="currentColor"
                      strokeWidth="8"
                      fill="none"
                      className="text-muted"
                    />
                    <circle
                      cx="48"
                      cy="48"
                      r="40"
                      stroke="currentColor"
                      strokeWidth="8"
                      fill="none"
                      strokeDasharray={251}
                      strokeDashoffset={251 * (1 - achievements.filter(a => a.earned).length / achievements.length)}
                      className="text-yellow-500"
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Trophy className="w-8 h-8 text-yellow-500" />
                  </div>
                </div>
                <div>
                  <p className="text-3xl font-bold">{achievements.filter(a => a.earned).length}/{achievements.length}</p>
                  <p className="text-muted-foreground">Achievements Unlocked</p>
                  <p className="text-sm text-muted-foreground mt-2">
                    Complete more courses to earn all achievements!
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
