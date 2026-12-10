import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useToast } from "@/hooks/use-toast";
import {
  Bookmark,
  BookOpen,
  ArrowRight,
  Download,
  Upload,
  Plus,
  Trash2,
  FileText,
  Layers,
  Filter,
  Layout,
  Play,
  Image,
  AlertTriangle,
  CheckCircle,
  Info,
  Users,
  User,
  Presentation,
  Settings,
  RefreshCw,
  Copy,
  Eye,
} from "lucide-react";

interface QlikBookmark {
  id: string;
  name: string;
  selectionState: string;
  layoutState: string;
  associatedApp: string;
  type: "personal" | "shared";
  createdBy: string;
}

interface QlikStory {
  id: string;
  name: string;
  slides: number;
  narrativeText: string;
  mediaContent: string[];
  associatedApp: string;
  createdBy: string;
}

interface MigrationMapping {
  qlikType: string;
  powerbiEquivalent: string;
  preservationMethod: string;
  limitations: string;
}

const sampleBookmarks: QlikBookmark[] = [
  {
    id: "bm-1",
    name: "North America Regional Filter",
    selectionState: "Region='North America', Country IN ('USA', 'Canada', 'Mexico')",
    layoutState: "All charts expanded, KPI cards visible",
    associatedApp: "Sales Dashboard",
    type: "shared",
    createdBy: "John Smith",
  },
  {
    id: "bm-2",
    name: "YTD Comparison View",
    selectionState: "Year=2024, CompareYear=2023, ViewMode='YTD'",
    layoutState: "Comparison charts active, trend lines enabled",
    associatedApp: "Financial Analytics",
    type: "shared",
    createdBy: "Sarah Johnson",
  },
  {
    id: "bm-3",
    name: "Product Drill-Down State",
    selectionState: "Category='Electronics', SubCategory='Smartphones', Brand='TechCorp'",
    layoutState: "Hierarchy expanded to level 3, detail table visible",
    associatedApp: "Product Analysis",
    type: "personal",
    createdBy: "Mike Chen",
  },
  {
    id: "bm-4",
    name: "Q4 Executive Summary",
    selectionState: "Quarter='Q4', Year=2024, Department='All'",
    layoutState: "Executive view mode, summary KPIs only",
    associatedApp: "Executive Dashboard",
    type: "shared",
    createdBy: "Lisa Wong",
  },
  {
    id: "bm-5",
    name: "Customer Segment Analysis",
    selectionState: "Segment='Enterprise', Status='Active', Region='EMEA'",
    layoutState: "Segmentation chart focused, filters panel collapsed",
    associatedApp: "Customer Analytics",
    type: "personal",
    createdBy: "David Brown",
  },
];

const sampleStories: QlikStory[] = [
  {
    id: "st-1",
    name: "Executive Quarterly Review",
    slides: 4,
    narrativeText: "Overview of Q4 performance with key insights on revenue growth, market expansion, and operational efficiency improvements.",
    mediaContent: ["Revenue Chart Snapshot", "Market Share Comparison", "KPI Summary", "Trend Analysis"],
    associatedApp: "Executive Dashboard",
    createdBy: "Lisa Wong",
  },
  {
    id: "st-2",
    name: "Sales Performance Deep Dive",
    slides: 6,
    narrativeText: "Detailed analysis of sales performance across regions with drill-down capabilities and trend identification.",
    mediaContent: ["Regional Map", "Sales Funnel", "Top Products", "Team Performance", "Forecast Chart", "Action Items"],
    associatedApp: "Sales Dashboard",
    createdBy: "John Smith",
  },
  {
    id: "st-3",
    name: "Product Launch Analysis",
    slides: 5,
    narrativeText: "Post-launch performance metrics for new product line including adoption rates and customer feedback.",
    mediaContent: ["Launch Timeline", "Adoption Curve", "Customer Sentiment", "Competitive Position", "Next Steps"],
    associatedApp: "Product Analysis",
    createdBy: "Mike Chen",
  },
];

const migrationMappings: MigrationMapping[] = [
  {
    qlikType: "Personal Bookmark",
    powerbiEquivalent: "Personal Bookmark",
    preservationMethod: "Direct mapping - selections convert to Power BI filters",
    limitations: "User must recreate in Power BI; no automated migration",
  },
  {
    qlikType: "Shared Bookmark",
    powerbiEquivalent: "Report Bookmark",
    preservationMethod: "Convert to report-level bookmark with filter state",
    limitations: "Layout state may differ; visual positions need adjustment",
  },
  {
    qlikType: "Selection State",
    powerbiEquivalent: "Filter Context",
    preservationMethod: "Map field selections to slicer/filter values",
    limitations: "Complex set analysis requires DAX translation",
  },
  {
    qlikType: "Visual State",
    powerbiEquivalent: "Bookmark Visual State",
    preservationMethod: "Capture visibility and focus settings",
    limitations: "Drill-down states may not transfer directly",
  },
  {
    qlikType: "Story",
    powerbiEquivalent: "PowerPoint Export + Bookmarks",
    preservationMethod: "Export slides to PowerPoint, create bookmarks for each state",
    limitations: "Dynamic content becomes static; interactivity lost",
  },
  {
    qlikType: "Story Snapshot",
    powerbiEquivalent: "Static Image + Bookmark",
    preservationMethod: "Export as image, link to corresponding bookmark",
    limitations: "No live data refresh; snapshots are point-in-time",
  },
];

const limitations = [
  {
    title: "Snapshot Differences",
    description: "Qlik snapshots capture live data at a point in time, while Power BI bookmarks reference current data. Consider using paginated reports for historical snapshots.",
    workaround: "Export Qlik snapshots as images and include timestamps. Create Power BI bookmarks for equivalent filter states.",
    icon: Image,
  },
  {
    title: "Dynamic Content Handling",
    description: "Qlik stories with dynamic expressions and calculations may not translate directly to Power BI's static PowerPoint export.",
    workaround: "Document dynamic expressions and recreate as DAX measures. Use Power BI's publish to web for interactive presentations.",
    icon: Play,
  },
  {
    title: "User-Specific Bookmarks",
    description: "Personal bookmarks in Qlik are tied to individual users. Power BI personal bookmarks require users to recreate their views.",
    workaround: "Export bookmark definitions for users to manually recreate. Provide documentation with filter settings.",
    icon: User,
  },
  {
    title: "Layout State Preservation",
    description: "Visual positions and container states in Qlik may not map exactly to Power BI page layouts.",
    workaround: "Document the intended layout and manually adjust visual positions in Power BI. Use bookmark spotlighting.",
    icon: Layout,
  },
];

export default function BookmarkStoryMigration() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("bookmarks");
  const [selectedBookmarks, setSelectedBookmarks] = useState<string[]>([]);
  const [selectedStories, setSelectedStories] = useState<string[]>([]);
  const [isAddBookmarkOpen, setIsAddBookmarkOpen] = useState(false);
  const [isAddStoryOpen, setIsAddStoryOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<QlikBookmark[]>(sampleBookmarks);
  const [stories, setStories] = useState<QlikStory[]>(sampleStories);

  const [newBookmark, setNewBookmark] = useState({
    name: "",
    selectionState: "",
    layoutState: "",
    associatedApp: "",
    type: "personal" as "personal" | "shared",
  });

  const [newStory, setNewStory] = useState({
    name: "",
    slides: 1,
    narrativeText: "",
    mediaContent: "",
    associatedApp: "",
  });

  const handleSelectAllBookmarks = (checked: boolean) => {
    if (checked) {
      setSelectedBookmarks(bookmarks.map((b) => b.id));
    } else {
      setSelectedBookmarks([]);
    }
  };

  const handleSelectBookmark = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedBookmarks([...selectedBookmarks, id]);
    } else {
      setSelectedBookmarks(selectedBookmarks.filter((b) => b !== id));
    }
  };

  const handleSelectAllStories = (checked: boolean) => {
    if (checked) {
      setSelectedStories(stories.map((s) => s.id));
    } else {
      setSelectedStories([]);
    }
  };

  const handleSelectStory = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedStories([...selectedStories, id]);
    } else {
      setSelectedStories(selectedStories.filter((s) => s !== id));
    }
  };

  const handleAddBookmark = () => {
    if (!newBookmark.name || !newBookmark.associatedApp) {
      toast({ title: "Please fill in required fields", variant: "destructive" });
      return;
    }
    const bookmark: QlikBookmark = {
      id: `bm-${Date.now()}`,
      name: newBookmark.name,
      selectionState: newBookmark.selectionState,
      layoutState: newBookmark.layoutState,
      associatedApp: newBookmark.associatedApp,
      type: newBookmark.type,
      createdBy: "Current User",
    };
    setBookmarks([...bookmarks, bookmark]);
    setNewBookmark({ name: "", selectionState: "", layoutState: "", associatedApp: "", type: "personal" });
    setIsAddBookmarkOpen(false);
    toast({ title: "Bookmark added successfully" });
  };

  const handleAddStory = () => {
    if (!newStory.name || !newStory.associatedApp) {
      toast({ title: "Please fill in required fields", variant: "destructive" });
      return;
    }
    const story: QlikStory = {
      id: `st-${Date.now()}`,
      name: newStory.name,
      slides: newStory.slides,
      narrativeText: newStory.narrativeText,
      mediaContent: newStory.mediaContent.split(",").map((m) => m.trim()).filter(Boolean),
      associatedApp: newStory.associatedApp,
      createdBy: "Current User",
    };
    setStories([...stories, story]);
    setNewStory({ name: "", slides: 1, narrativeText: "", mediaContent: "", associatedApp: "" });
    setIsAddStoryOpen(false);
    toast({ title: "Story added successfully" });
  };

  const handleDeleteBookmark = (id: string) => {
    setBookmarks(bookmarks.filter((b) => b.id !== id));
    setSelectedBookmarks(selectedBookmarks.filter((b) => b !== id));
    toast({ title: "Bookmark deleted" });
  };

  const handleDeleteStory = (id: string) => {
    setStories(stories.filter((s) => s.id !== id));
    setSelectedStories(selectedStories.filter((s) => s !== id));
    toast({ title: "Story deleted" });
  };

  const handleExportBookmarks = () => {
    const toExport = bookmarks.filter((b) => selectedBookmarks.includes(b.id));
    if (toExport.length === 0) {
      toast({ title: "Please select bookmarks to export", variant: "destructive" });
      return;
    }
    const exportData = {
      exportDate: new Date().toISOString(),
      bookmarks: toExport.map((b) => ({
        name: b.name,
        selectionState: b.selectionState,
        layoutState: b.layoutState,
        associatedApp: b.associatedApp,
        type: b.type,
        powerbiMapping: {
          bookmarkType: b.type === "shared" ? "Report Bookmark" : "Personal Bookmark",
          filters: b.selectionState,
          notes: "Review and adjust filter syntax for Power BI compatibility",
        },
      })),
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bookmark-migration-export.json";
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: `Exported ${toExport.length} bookmark(s)` });
  };

  const handleBulkMigrate = () => {
    const bookmarkCount = selectedBookmarks.length;
    const storyCount = selectedStories.length;
    if (bookmarkCount === 0 && storyCount === 0) {
      toast({ title: "Please select items to migrate", variant: "destructive" });
      return;
    }
    toast({
      title: "Migration Started",
      description: `Processing ${bookmarkCount} bookmark(s) and ${storyCount} story(ies)`,
    });
  };

  const handleGeneratePowerPointGuide = () => {
    const selected = stories.filter((s) => selectedStories.includes(s.id));
    if (selected.length === 0) {
      toast({ title: "Please select stories to generate guide", variant: "destructive" });
      return;
    }
    const guide = {
      title: "Story to PowerPoint Migration Guide",
      generatedDate: new Date().toISOString(),
      stories: selected.map((s) => ({
        storyName: s.name,
        totalSlides: s.slides,
        steps: [
          "1. Open the Qlik story in presentation mode",
          "2. For each slide, take a screenshot or export as image",
          "3. In Power BI, create corresponding bookmarks for each state",
          "4. Export Power BI report to PowerPoint",
          "5. Add narrative text as speaker notes",
          "6. Include original media content references",
        ],
        slideDetails: s.mediaContent.map((content, idx) => ({
          slideNumber: idx + 1,
          content,
          recommendation: "Create a Power BI bookmark capturing this view state",
        })),
        narrative: s.narrativeText,
      })),
    };
    const blob = new Blob([JSON.stringify(guide, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "story-powerpoint-guide.json";
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: `Generated guide for ${selected.length} story(ies)` });
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Bookmark className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">Bookmark & Story Migration</h1>
            <p className="text-muted-foreground">
              Export and plan migration of Qlik bookmarks and stories to Power BI
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSelectedBookmarks([]);
              setSelectedStories([]);
            }}
            data-testid="button-clear-selection"
          >
            <RefreshCw className="h-4 w-4 mr-2" />
            Clear Selection
          </Button>
          <Button
            size="sm"
            onClick={handleBulkMigrate}
            disabled={selectedBookmarks.length === 0 && selectedStories.length === 0}
            data-testid="button-bulk-migrate"
          >
            <Upload className="h-4 w-4 mr-2" />
            Bulk Migrate ({selectedBookmarks.length + selectedStories.length})
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Bookmarks</p>
                <p className="text-3xl font-bold" data-testid="text-total-bookmarks">{bookmarks.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <Bookmark className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Stories</p>
                <p className="text-3xl font-bold" data-testid="text-total-stories">{stories.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <BookOpen className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Shared Bookmarks</p>
                <p className="text-3xl font-bold" data-testid="text-shared-bookmarks">
                  {bookmarks.filter((b) => b.type === "shared").length}
                </p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <Users className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Selected Items</p>
                <p className="text-3xl font-bold" data-testid="text-selected-items">
                  {selectedBookmarks.length + selectedStories.length}
                </p>
              </div>
              <div className="h-12 w-12 rounded-full bg-orange-500/10 flex items-center justify-center">
                <CheckCircle className="h-6 w-6 text-orange-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="bookmarks" data-testid="tab-bookmarks">
            <Bookmark className="h-4 w-4 mr-2" />
            Bookmarks
          </TabsTrigger>
          <TabsTrigger value="stories" data-testid="tab-stories">
            <BookOpen className="h-4 w-4 mr-2" />
            Stories
          </TabsTrigger>
          <TabsTrigger value="mapping" data-testid="tab-mapping">
            <ArrowRight className="h-4 w-4 mr-2" />
            Migration Mapping
          </TabsTrigger>
          <TabsTrigger value="limitations" data-testid="tab-limitations">
            <AlertTriangle className="h-4 w-4 mr-2" />
            Limitations & Workarounds
          </TabsTrigger>
        </TabsList>

        <TabsContent value="bookmarks" className="mt-4 space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle>Qlik Bookmarks</CardTitle>
                <CardDescription>Manage and migrate bookmarks to Power BI</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleExportBookmarks}
                  disabled={selectedBookmarks.length === 0}
                  data-testid="button-export-bookmarks"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Export Selected
                </Button>
                <Dialog open={isAddBookmarkOpen} onOpenChange={setIsAddBookmarkOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" data-testid="button-add-bookmark">
                      <Plus className="h-4 w-4 mr-2" />
                      Add Bookmark
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Add Qlik Bookmark</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 mt-4">
                      <div className="space-y-2">
                        <Label htmlFor="bookmark-name">Bookmark Name *</Label>
                        <Input
                          id="bookmark-name"
                          value={newBookmark.name}
                          onChange={(e) => setNewBookmark({ ...newBookmark, name: e.target.value })}
                          placeholder="e.g., Regional Filter View"
                          data-testid="input-bookmark-name"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="selection-state">Selection State (Fields/Values)</Label>
                        <Textarea
                          id="selection-state"
                          value={newBookmark.selectionState}
                          onChange={(e) => setNewBookmark({ ...newBookmark, selectionState: e.target.value })}
                          placeholder="e.g., Region='North America', Year=2024"
                          data-testid="input-selection-state"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="layout-state">Layout State</Label>
                        <Textarea
                          id="layout-state"
                          value={newBookmark.layoutState}
                          onChange={(e) => setNewBookmark({ ...newBookmark, layoutState: e.target.value })}
                          placeholder="e.g., Charts expanded, KPIs visible"
                          data-testid="input-layout-state"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="associated-app">Associated App *</Label>
                        <Input
                          id="associated-app"
                          value={newBookmark.associatedApp}
                          onChange={(e) => setNewBookmark({ ...newBookmark, associatedApp: e.target.value })}
                          placeholder="e.g., Sales Dashboard"
                          data-testid="input-associated-app"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="bookmark-type">Bookmark Type</Label>
                        <Select
                          value={newBookmark.type}
                          onValueChange={(value: "personal" | "shared") =>
                            setNewBookmark({ ...newBookmark, type: value })
                          }
                        >
                          <SelectTrigger data-testid="select-bookmark-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="personal">Personal</SelectItem>
                            <SelectItem value="shared">Shared</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <Button onClick={handleAddBookmark} className="w-full" data-testid="button-save-bookmark">
                        Add Bookmark
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">
                      <Checkbox
                        checked={selectedBookmarks.length === bookmarks.length && bookmarks.length > 0}
                        onCheckedChange={handleSelectAllBookmarks}
                        data-testid="checkbox-select-all-bookmarks"
                      />
                    </TableHead>
                    <TableHead>Bookmark Name</TableHead>
                    <TableHead>Selection State</TableHead>
                    <TableHead>Layout State</TableHead>
                    <TableHead>App</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Power BI Equivalent</TableHead>
                    <TableHead className="w-20">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bookmarks.map((bookmark) => (
                    <TableRow key={bookmark.id} data-testid={`row-bookmark-${bookmark.id}`}>
                      <TableCell>
                        <Checkbox
                          checked={selectedBookmarks.includes(bookmark.id)}
                          onCheckedChange={(checked) => handleSelectBookmark(bookmark.id, checked as boolean)}
                          data-testid={`checkbox-bookmark-${bookmark.id}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{bookmark.name}</TableCell>
                      <TableCell>
                        <code className="text-xs bg-muted px-2 py-1 rounded max-w-xs truncate block">
                          {bookmark.selectionState}
                        </code>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground max-w-xs truncate">
                        {bookmark.layoutState}
                      </TableCell>
                      <TableCell>{bookmark.associatedApp}</TableCell>
                      <TableCell>
                        <Badge variant={bookmark.type === "shared" ? "default" : "secondary"}>
                          {bookmark.type === "shared" ? (
                            <Users className="h-3 w-3 mr-1" />
                          ) : (
                            <User className="h-3 w-3 mr-1" />
                          )}
                          {bookmark.type}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="bg-blue-500/10 text-blue-600 border-blue-500/20">
                          {bookmark.type === "shared" ? "Report Bookmark" : "Personal Bookmark"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              navigator.clipboard.writeText(JSON.stringify(bookmark, null, 2));
                              toast({ title: "Bookmark copied to clipboard" });
                            }}
                            data-testid={`button-copy-bookmark-${bookmark.id}`}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDeleteBookmark(bookmark.id)}
                            data-testid={`button-delete-bookmark-${bookmark.id}`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="stories" className="mt-4 space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle>Qlik Stories</CardTitle>
                <CardDescription>Manage and convert stories to PowerPoint + bookmarks</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleGeneratePowerPointGuide}
                  disabled={selectedStories.length === 0}
                  data-testid="button-generate-ppt-guide"
                >
                  <Presentation className="h-4 w-4 mr-2" />
                  Generate PowerPoint Guide
                </Button>
                <Dialog open={isAddStoryOpen} onOpenChange={setIsAddStoryOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" data-testid="button-add-story">
                      <Plus className="h-4 w-4 mr-2" />
                      Add Story
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Add Qlik Story</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 mt-4">
                      <div className="space-y-2">
                        <Label htmlFor="story-name">Story Name *</Label>
                        <Input
                          id="story-name"
                          value={newStory.name}
                          onChange={(e) => setNewStory({ ...newStory, name: e.target.value })}
                          placeholder="e.g., Quarterly Review"
                          data-testid="input-story-name"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="slides">Number of Slides/Snapshots</Label>
                        <Input
                          id="slides"
                          type="number"
                          min={1}
                          value={newStory.slides}
                          onChange={(e) => setNewStory({ ...newStory, slides: parseInt(e.target.value) || 1 })}
                          data-testid="input-slides"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="narrative">Narrative Text</Label>
                        <Textarea
                          id="narrative"
                          value={newStory.narrativeText}
                          onChange={(e) => setNewStory({ ...newStory, narrativeText: e.target.value })}
                          placeholder="Description of the story content..."
                          data-testid="input-narrative"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="media">Media Content (comma-separated)</Label>
                        <Textarea
                          id="media"
                          value={newStory.mediaContent}
                          onChange={(e) => setNewStory({ ...newStory, mediaContent: e.target.value })}
                          placeholder="e.g., Revenue Chart, KPI Summary, Trend Analysis"
                          data-testid="input-media-content"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="story-app">Associated App *</Label>
                        <Input
                          id="story-app"
                          value={newStory.associatedApp}
                          onChange={(e) => setNewStory({ ...newStory, associatedApp: e.target.value })}
                          placeholder="e.g., Executive Dashboard"
                          data-testid="input-story-app"
                        />
                      </div>
                      <Button onClick={handleAddStory} className="w-full" data-testid="button-save-story">
                        Add Story
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">
                      <Checkbox
                        checked={selectedStories.length === stories.length && stories.length > 0}
                        onCheckedChange={handleSelectAllStories}
                        data-testid="checkbox-select-all-stories"
                      />
                    </TableHead>
                    <TableHead>Story Name</TableHead>
                    <TableHead>Slides</TableHead>
                    <TableHead>Narrative</TableHead>
                    <TableHead>Media Content</TableHead>
                    <TableHead>App</TableHead>
                    <TableHead>Power BI Approach</TableHead>
                    <TableHead className="w-20">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stories.map((story) => (
                    <TableRow key={story.id} data-testid={`row-story-${story.id}`}>
                      <TableCell>
                        <Checkbox
                          checked={selectedStories.includes(story.id)}
                          onCheckedChange={(checked) => handleSelectStory(story.id, checked as boolean)}
                          data-testid={`checkbox-story-${story.id}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{story.name}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{story.slides} slides</Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground max-w-xs truncate">
                        {story.narrativeText}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {story.mediaContent.slice(0, 2).map((content, idx) => (
                            <Badge key={idx} variant="outline" className="text-xs">
                              {content}
                            </Badge>
                          ))}
                          {story.mediaContent.length > 2 && (
                            <Badge variant="outline" className="text-xs">
                              +{story.mediaContent.length - 2} more
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>{story.associatedApp}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="bg-orange-500/10 text-orange-600 border-orange-500/20">
                          <Presentation className="h-3 w-3 mr-1" />
                          PowerPoint + Bookmarks
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              navigator.clipboard.writeText(JSON.stringify(story, null, 2));
                              toast({ title: "Story copied to clipboard" });
                            }}
                            data-testid={`button-copy-story-${story.id}`}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDeleteStory(story.id)}
                            data-testid={`button-delete-story-${story.id}`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Presentation className="h-5 w-5" />
                Story to PowerPoint Migration Guide
              </CardTitle>
              <CardDescription>
                Step-by-step process for converting Qlik stories to Power BI PowerPoint exports
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      <Badge variant="outline" className="rounded-full">1</Badge>
                      Preparation
                    </h4>
                    <ul className="text-sm text-muted-foreground space-y-1 ml-6">
                      <li>• Document all story slides and their filter states</li>
                      <li>• Export narrative text for each slide</li>
                      <li>• Capture screenshots as backup references</li>
                    </ul>
                  </div>
                  <div className="space-y-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      <Badge variant="outline" className="rounded-full">2</Badge>
                      Create Power BI Bookmarks
                    </h4>
                    <ul className="text-sm text-muted-foreground space-y-1 ml-6">
                      <li>• Set up filter context matching each slide</li>
                      <li>• Create a bookmark for each story state</li>
                      <li>• Name bookmarks to match slide sequence</li>
                    </ul>
                  </div>
                  <div className="space-y-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      <Badge variant="outline" className="rounded-full">3</Badge>
                      Export to PowerPoint
                    </h4>
                    <ul className="text-sm text-muted-foreground space-y-1 ml-6">
                      <li>• Use File → Export → PowerPoint in Power BI</li>
                      <li>• Select bookmarks to include as slides</li>
                      <li>• Choose image quality settings</li>
                    </ul>
                  </div>
                  <div className="space-y-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      <Badge variant="outline" className="rounded-full">4</Badge>
                      Finalize Presentation
                    </h4>
                    <ul className="text-sm text-muted-foreground space-y-1 ml-6">
                      <li>• Add narrative text as speaker notes</li>
                      <li>• Include title slides and transitions</li>
                      <li>• Review and adjust formatting</li>
                    </ul>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mapping" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Migration Mapping Table</CardTitle>
              <CardDescription>
                How Qlik bookmarks and stories translate to Power BI equivalents
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Qlik Feature</TableHead>
                    <TableHead>Power BI Equivalent</TableHead>
                    <TableHead>Preservation Method</TableHead>
                    <TableHead>Limitations</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {migrationMappings.map((mapping, idx) => (
                    <TableRow key={idx} data-testid={`row-mapping-${idx}`}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary">{mapping.qlikType}</Badge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20">
                            {mapping.powerbiEquivalent}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{mapping.preservationMethod}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{mapping.limitations}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="mt-4">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Filter className="h-5 w-5" />
                Filter Context Translation
              </CardTitle>
              <CardDescription>
                How Qlik selection states map to Power BI filter contexts
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h4 className="font-semibold">Qlik Selection Syntax</h4>
                  <div className="bg-muted p-3 rounded-md font-mono text-sm">
                    <p>Region = 'North America'</p>
                    <p>Year = 2024</p>
                    <p>Product IN ('A', 'B', 'C')</p>
                  </div>
                </div>
                <div className="space-y-3">
                  <h4 className="font-semibold">Power BI Filter Equivalent</h4>
                  <div className="bg-muted p-3 rounded-md font-mono text-sm">
                    <p>Table[Region] = "North America"</p>
                    <p>Table[Year] = 2024</p>
                    <p>Table[Product] IN {"{"}"A", "B", "C"{"}"}</p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="limitations" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-500" />
                Limitations & Workarounds
              </CardTitle>
              <CardDescription>
                Key differences between Qlik and Power BI bookmark/story functionality
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Accordion type="single" collapsible className="w-full">
                {limitations.map((limitation, idx) => (
                  <AccordionItem key={idx} value={`item-${idx}`}>
                    <AccordionTrigger data-testid={`accordion-limitation-${idx}`}>
                      <div className="flex items-center gap-3">
                        <limitation.icon className="h-5 w-5 text-muted-foreground" />
                        <span>{limitation.title}</span>
                      </div>
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-4 pt-2">
                        <div>
                          <h5 className="font-medium text-sm mb-1">Description</h5>
                          <p className="text-sm text-muted-foreground">{limitation.description}</p>
                        </div>
                        <div>
                          <h5 className="font-medium text-sm mb-1 flex items-center gap-2">
                            <CheckCircle className="h-4 w-4 text-green-500" />
                            Recommended Workaround
                          </h5>
                          <p className="text-sm text-muted-foreground">{limitation.workaround}</p>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Info className="h-5 w-5 text-blue-500" />
                  Best Practices
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Document all bookmark filter states before migration</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Test bookmarks in Power BI with actual data</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Create naming conventions for migrated bookmarks</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Train users on Power BI bookmark functionality</span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  Configuration Tips
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  <li className="flex items-start gap-2">
                    <Layers className="h-4 w-4 text-primary mt-0.5" />
                    <span>Use bookmark groups to organize related states</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Eye className="h-4 w-4 text-primary mt-0.5" />
                    <span>Enable spotlight mode for focused views</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <FileText className="h-4 w-4 text-primary mt-0.5" />
                    <span>Include data labels in bookmark captures</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <RefreshCw className="h-4 w-4 text-primary mt-0.5" />
                    <span>Set up scheduled refresh for live bookmarks</span>
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
