import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { downloadResource } from "@/lib/exportUtils";
import { useToast } from "@/hooks/use-toast";
import {
  BookOpen,
  FileText,
  Video,
  Download,
  Search,
  Filter,
  ExternalLink,
  Clock,
  Eye,
  Star,
  ChevronRight,
  FileCode,
  Shield,
  Database,
  BarChart3,
  Zap,
  Users,
  HelpCircle,
  CheckCircle,
  Play,
} from "lucide-react";

interface Resource {
  id: string;
  title: string;
  description: string;
  type: "guide" | "whitepaper" | "video" | "faq" | "template";
  category: string;
  readTime?: string;
  duration?: string;
  downloads?: number;
  views?: number;
  rating?: number;
  featured?: boolean;
  tags: string[];
}

const resources: Resource[] = [
  {
    id: "1",
    title: "Complete Qlik to Power BI Migration Guide",
    description: "Comprehensive 50-page guide covering every aspect of migrating from Qlik to Power BI, including data model conversion, expression mapping, and security considerations.",
    type: "whitepaper",
    category: "Migration",
    readTime: "45 min",
    downloads: 2847,
    rating: 4.9,
    featured: true,
    tags: ["Migration", "Best Practices", "Enterprise"],
  },
  {
    id: "2",
    title: "DAX Expression Conversion Cheat Sheet",
    description: "Quick reference guide mapping 50+ Qlik expressions to their DAX equivalents with examples and edge case handling.",
    type: "template",
    category: "Expressions",
    readTime: "10 min",
    downloads: 5234,
    rating: 4.8,
    tags: ["DAX", "Expressions", "Reference"],
  },
  {
    id: "3",
    title: "Video: Setting Up Your First Migration Project",
    description: "Step-by-step video walkthrough of uploading Qlik files, configuring conversion settings, and generating your first Power BI output.",
    type: "video",
    category: "Getting Started",
    duration: "12:34",
    views: 8923,
    rating: 4.7,
    featured: true,
    tags: ["Tutorial", "Beginner", "Setup"],
  },
  {
    id: "4",
    title: "Section Access to RLS Migration Playbook",
    description: "Detailed guide on converting Qlik Section Access security to Power BI Row-Level Security with real-world examples.",
    type: "guide",
    category: "Security",
    readTime: "25 min",
    downloads: 1892,
    rating: 4.9,
    tags: ["Security", "RLS", "Section Access"],
  },
  {
    id: "5",
    title: "Video: Understanding the Migration Calculator",
    description: "Learn how to use the Migration Calculator to estimate effort, costs, and timeline for your migration project.",
    type: "video",
    category: "Planning",
    duration: "8:45",
    views: 4521,
    rating: 4.6,
    tags: ["Calculator", "Planning", "ROI"],
  },
  {
    id: "6",
    title: "Data Model Optimization Best Practices",
    description: "How to restructure Qlik data models for optimal Power BI performance, including star schema conversion and relationship optimization.",
    type: "guide",
    category: "Data Model",
    readTime: "30 min",
    downloads: 3156,
    rating: 4.8,
    tags: ["Data Model", "Performance", "Star Schema"],
  },
  {
    id: "7",
    title: "Compliance Checklist for BI Migration",
    description: "Essential compliance requirements for healthcare organizations migrating analytics platforms, with audit trail and data protection guidelines.",
    type: "template",
    category: "Compliance",
    readTime: "15 min",
    downloads: 1234,
    rating: 4.9,
    featured: true,
    tags: ["Healthcare", "Security", "Compliance"],
  },
  {
    id: "8",
    title: "Video: Batch Processing 500+ Dashboards",
    description: "Advanced tutorial on using VizShift's batch processing capabilities for large-scale enterprise migrations.",
    type: "video",
    category: "Advanced",
    duration: "18:22",
    views: 2341,
    rating: 4.7,
    tags: ["Batch", "Enterprise", "Advanced"],
  },
  {
    id: "9",
    title: "Incremental Refresh Configuration Guide",
    description: "How to set up Power BI incremental refresh for large datasets migrated from Qlik QVD files.",
    type: "guide",
    category: "Performance",
    readTime: "20 min",
    downloads: 2678,
    rating: 4.6,
    tags: ["Incremental Refresh", "Performance", "Large Data"],
  },
  {
    id: "10",
    title: "Migration Project Template (Excel)",
    description: "Ready-to-use Excel template for tracking migration progress, resource allocation, and timeline management.",
    type: "template",
    category: "Project Management",
    downloads: 4123,
    rating: 4.5,
    tags: ["Template", "Project Management", "Tracking"],
  },
];

const faqs = [
  {
    question: "What file formats does VizShift support?",
    answer: "VizShift converts Qlik files (QVD, QVW, QVF) to Power BI PBIX. The platform is Qlik-only by design — other source platforms (Tableau, MicroStrategy, etc.) are out of scope.",
  },
  {
    question: "How long does a typical migration take?",
    answer: "Migration time varies based on complexity. Simple dashboards can be converted in minutes, while complex enterprise environments with 500+ dashboards typically take 4-6 months with our 70% automation rate.",
  },
  {
    question: "Is my data secure during migration?",
    answer: "Yes. VizShift only processes metadata - your actual data never leaves your environment. All metadata is encrypted in transit and at rest, with enterprise audit logging.",
  },
  {
    question: "What percentage of expressions can be auto-converted?",
    answer: "On average, 70-85% of Qlik expressions can be automatically converted to DAX. Complex Set Analysis and Qlik-specific functions may require manual review.",
  },
  {
    question: "Do you support Section Access?",
    answer: "Yes. VizShift analyzes Section Access rules and generates equivalent Power BI Row-Level Security (RLS) configurations, though manual validation is recommended for complex security models.",
  },
  {
    question: "Can I try before committing to a full migration?",
    answer: "Absolutely. We offer a free pilot program where you can convert 5-10 representative dashboards to evaluate conversion quality and automation rates.",
  },
  {
    question: "What support is available during migration?",
    answer: "We offer three engagement models: Self-Service (documentation + tools), Expert-Assisted (dedicated migration consultant), and Partner Program (for system integrators).",
  },
  {
    question: "How do I handle QVD files in Power BI?",
    answer: "QVD data models are converted to Power BI datasets. For ongoing data loads, we recommend converting to Power BI dataflows or using our dbt conversion for SQL-based ETL.",
  },
];

const categories = [
  { name: "All", icon: BookOpen, count: 10 },
  { name: "Migration", icon: Zap, count: 3 },
  { name: "Security", icon: Shield, count: 2 },
  { name: "Data Model", icon: Database, count: 2 },
  { name: "Performance", icon: BarChart3, count: 2 },
  { name: "Getting Started", icon: Users, count: 1 },
];

function getTypeIcon(type: Resource["type"]) {
  switch (type) {
    case "video": return Video;
    case "whitepaper": return FileText;
    case "guide": return BookOpen;
    case "template": return FileCode;
    case "faq": return HelpCircle;
    default: return FileText;
  }
}

function getTypeBadgeColor(type: Resource["type"]) {
  switch (type) {
    case "video": return "bg-red-500/10 text-red-500 border-red-500/20";
    case "whitepaper": return "bg-blue-500/10 text-blue-500 border-blue-500/20";
    case "guide": return "bg-green-500/10 text-green-500 border-green-500/20";
    case "template": return "bg-purple-500/10 text-purple-500 border-purple-500/20";
    default: return "bg-muted";
  }
}

export default function ResourceLibrary() {
  const { isDemoMode } = useDemoMode();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [expandedFaq, setExpandedFaq] = useState<number | null>(null);

  const filteredResources = resources.filter((resource) => {
    const matchesSearch = resource.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      resource.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      resource.tags.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesCategory = selectedCategory === "All" || resource.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const featuredResources = resources.filter((r) => r.featured);

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <BookOpen className="w-8 h-8 text-primary" />
            </div>
            <CardTitle>Resource Library</CardTitle>
            <CardDescription>
              Enable Demo Mode to browse our comprehensive library of guides, whitepapers, videos, and templates.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Access 50+ resources covering every aspect of Qlik to Power BI migration, from beginner tutorials to advanced enterprise guides.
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
          <BookOpen className="w-6 h-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Resource Library</h1>
          <p className="text-muted-foreground">Guides, whitepapers, videos, and templates for your migration</p>
        </div>
      </div>

      <Tabs defaultValue="browse">
        <TabsList>
          <TabsTrigger value="browse" data-testid="tab-browse">
            <BookOpen className="w-4 h-4 mr-2" />
            Browse
          </TabsTrigger>
          <TabsTrigger value="videos" data-testid="tab-videos">
            <Video className="w-4 h-4 mr-2" />
            Videos
          </TabsTrigger>
          <TabsTrigger value="faqs" data-testid="tab-faqs">
            <HelpCircle className="w-4 h-4 mr-2" />
            FAQs
          </TabsTrigger>
        </TabsList>

        <TabsContent value="browse" className="mt-6">
          <div className="mb-6">
            <h2 className="text-lg font-semibold mb-4">Featured Resources</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {featuredResources.map((resource) => {
                const TypeIcon = getTypeIcon(resource.type);
                return (
                  <Card key={resource.id} className="hover-elevate cursor-pointer border-primary/20">
                    <CardHeader>
                      <div className="flex items-center gap-2 mb-2">
                        <Badge variant="outline" className={getTypeBadgeColor(resource.type)}>
                          <TypeIcon className="w-3 h-3 mr-1" />
                          {resource.type}
                        </Badge>
                        <Badge variant="outline" className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">
                          <Star className="w-3 h-3 mr-1" />
                          Featured
                        </Badge>
                      </div>
                      <CardTitle className="text-base">{resource.title}</CardTitle>
                      <CardDescription className="line-clamp-2">{resource.description}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="flex items-center justify-between text-sm text-muted-foreground">
                        <div className="flex items-center gap-2">
                          {resource.readTime && (
                            <>
                              <Clock className="w-4 h-4" />
                              <span>{resource.readTime}</span>
                            </>
                          )}
                          {resource.duration && (
                            <>
                              <Play className="w-4 h-4" />
                              <span>{resource.duration}</span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <Star className="w-4 h-4 text-yellow-500" />
                          <span>{resource.rating}</span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col md:flex-row gap-6">
            <div className="w-full md:w-64 space-y-4">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Search resources..."
                  className="pl-10"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  data-testid="input-search"
                />
              </div>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Filter className="w-4 h-4" />
                    Categories
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1">
                  {categories.map((cat) => (
                    <Button
                      key={cat.name}
                      variant={selectedCategory === cat.name ? "secondary" : "ghost"}
                      size="sm"
                      className="w-full justify-between"
                      onClick={() => setSelectedCategory(cat.name)}
                      data-testid={`category-${cat.name.toLowerCase()}`}
                    >
                      <div className="flex items-center gap-2">
                        <cat.icon className="w-4 h-4" />
                        <span>{cat.name}</span>
                      </div>
                      <Badge variant="outline" className="text-xs">{cat.count}</Badge>
                    </Button>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Quick Stats</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total Resources</span>
                    <span className="font-medium">54</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Video Tutorials</span>
                    <span className="font-medium">12</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Templates</span>
                    <span className="font-medium">8</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Whitepapers</span>
                    <span className="font-medium">6</span>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="flex-1 space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  Showing {filteredResources.length} resources
                </p>
              </div>

              <div className="space-y-3">
                {filteredResources.map((resource) => {
                  const TypeIcon = getTypeIcon(resource.type);
                  return (
                    <Card key={resource.id} className="hover-elevate cursor-pointer" data-testid={`resource-card-${resource.id}`}>
                      <CardContent className="p-4">
                        <div className="flex items-start gap-4">
                          <div className={`p-3 rounded-lg ${getTypeBadgeColor(resource.type).split(" ")[0]}`}>
                            <TypeIcon className="w-5 h-5" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <h3 className="font-medium text-sm">{resource.title}</h3>
                              <Badge variant="outline" className={`text-xs ${getTypeBadgeColor(resource.type)}`}>
                                {resource.type}
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground line-clamp-2 mb-2">
                              {resource.description}
                            </p>
                            <div className="flex items-center gap-4 text-xs text-muted-foreground">
                              {resource.readTime && (
                                <div className="flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {resource.readTime}
                                </div>
                              )}
                              {resource.duration && (
                                <div className="flex items-center gap-1">
                                  <Play className="w-3 h-3" />
                                  {resource.duration}
                                </div>
                              )}
                              {resource.downloads && (
                                <div className="flex items-center gap-1">
                                  <Download className="w-3 h-3" />
                                  {resource.downloads.toLocaleString()} downloads
                                </div>
                              )}
                              {resource.views && (
                                <div className="flex items-center gap-1">
                                  <Eye className="w-3 h-3" />
                                  {resource.views.toLocaleString()} views
                                </div>
                              )}
                              {resource.rating && (
                                <div className="flex items-center gap-1">
                                  <Star className="w-3 h-3 text-yellow-500" />
                                  {resource.rating}
                                </div>
                              )}
                            </div>
                          </div>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            data-testid={`download-${resource.id}`}
                            onClick={() => {
                              downloadResource(resource.id, resource.title, resource.type);
                            }}
                          >
                            {resource.type === "video" ? (
                              <>
                                <Play className="w-4 h-4 mr-1" />
                                Watch
                              </>
                            ) : (
                              <>
                                <Download className="w-4 h-4 mr-1" />
                                Download
                              </>
                            )}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="videos" className="mt-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {resources.filter((r) => r.type === "video").map((video) => (
              <Card key={video.id} className="hover-elevate cursor-pointer" data-testid={`video-card-${video.id}`}>
                <div 
                  className="aspect-video bg-muted rounded-t-lg flex items-center justify-center relative"
                  onClick={() => downloadResource(video.id, video.title, video.type)}
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-primary/20 to-primary/5 rounded-t-lg" />
                  <div className="w-16 h-16 bg-primary/90 rounded-full flex items-center justify-center z-10">
                    <Play className="w-8 h-8 text-primary-foreground ml-1" />
                  </div>
                  <Badge className="absolute bottom-2 right-2 bg-black/70 text-white border-0">
                    {video.duration}
                  </Badge>
                </div>
                <CardHeader>
                  <CardTitle className="text-base">{video.title}</CardTitle>
                  <CardDescription className="line-clamp-2">{video.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center justify-between text-sm text-muted-foreground">
                    <div className="flex items-center gap-1">
                      <Eye className="w-4 h-4" />
                      <span>{video.views?.toLocaleString()} views</span>
                    </div>
                    <Button 
                      variant="outline" 
                      size="sm"
                      data-testid={`video-download-${video.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        downloadResource(video.id, video.title, video.type);
                      }}
                    >
                      <Download className="w-4 h-4 mr-1" />
                      Transcript
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="faqs" className="mt-6">
          <div className="max-w-3xl mx-auto">
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold mb-2">Frequently Asked Questions</h2>
              <p className="text-muted-foreground">
                Find answers to common questions about VizShift and BI migration
              </p>
            </div>

            <div className="space-y-3">
              {faqs.map((faq, index) => (
                <Card
                  key={index}
                  className={`cursor-pointer transition-all ${expandedFaq === index ? "ring-2 ring-primary" : ""}`}
                  onClick={() => setExpandedFaq(expandedFaq === index ? null : index)}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3">
                      <div className={`p-2 rounded-lg ${expandedFaq === index ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                        <HelpCircle className="w-4 h-4" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <h3 className="font-medium">{faq.question}</h3>
                          <ChevronRight className={`w-5 h-5 transition-transform ${expandedFaq === index ? "rotate-90" : ""}`} />
                        </div>
                        {expandedFaq === index && (
                          <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
                            {faq.answer}
                          </p>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card className="mt-8">
              <CardContent className="p-6 text-center">
                <HelpCircle className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                <h3 className="font-semibold mb-2">Still have questions?</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Our migration experts are here to help with your specific needs.
                </p>
                <Button data-testid="btn-contact-support">
                  <ExternalLink className="w-4 h-4 mr-2" />
                  Contact Support
                </Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
