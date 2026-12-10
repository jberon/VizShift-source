import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DuplicateGroup, DuplicateDetectionReport } from "@shared/analytics";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  Copy, 
  Search, 
  RefreshCw,
  Download,
  Trash2,
  Merge,
  AlertTriangle,
  Eye,
  FileText,
  Database,
  Users,
  Clock,
  CheckCircle,
  Layers
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { csvField } from "@shared/csv";



const matchTypeColors = {
  exact: "bg-red-500/10 text-red-700 dark:text-red-400",
  near_duplicate: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  similar_structure: "bg-blue-500/10 text-blue-700 dark:text-blue-400"
};

const matchTypeLabels = {
  exact: "Exact Duplicate",
  near_duplicate: "Near Duplicate",
  similar_structure: "Similar Structure"
};

const recommendationColors = {
  keep_primary: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  merge: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  review_needed: "bg-amber-500/10 text-amber-700 dark:text-amber-400"
};

const recommendationLabels = {
  keep_primary: "Keep Primary",
  merge: "Merge Content",
  review_needed: "Review Needed"
};

export default function DuplicateDetection() {
  const { isDemoMode } = useDemoMode();
  void isDemoMode;
  const [searchTerm, setSearchTerm] = useState("");
  const [matchTypeFilter, setMatchTypeFilter] = useState<string>("all");
  const [selectedDuplicates, setSelectedDuplicates] = useState<Set<string>>(new Set());

  const { data: report, isLoading, isFetching, refetch } = useQuery<DuplicateDetectionReport>({
    queryKey: ["/api/analytics/duplicate-groups"],
  });
  const groups: DuplicateGroup[] = report?.groups ?? [];
  const isScanning = isFetching;

  const filteredGroups = groups.filter((group) => {
    const matchesSearch =
      group.primaryDashboard.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      group.duplicates.some(d => d.name.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesType = matchTypeFilter === "all" || group.matchType === matchTypeFilter;
    return matchesSearch && matchesType;
  });

  const totalDuplicates = report?.totalDuplicateDashboards ?? 0;
  const exactDuplicates = groups.filter(g => g.matchType === "exact").reduce((sum, g) => sum + g.duplicates.length, 0);
  const potentialStorageSavings = ((report?.totalPotentialStorageBytes ?? 0) / (1024 * 1024));

  const handleScan = () => {
    refetch();
  };

  const toggleDuplicate = (id: string) => {
    const newSelected = new Set(selectedDuplicates);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedDuplicates(newSelected);
  };

  const handleExport = () => {
    const headers = ["Primary Dashboard", "Duplicate Name", "Department", "Owner", "Similarity", "Match Type", "Recommendation", "Last Accessed", "View Count"];
    const rows = groups.flatMap(g => 
      g.duplicates.map(d => [
        g.primaryDashboard.name,
        d.name,
        d.department,
        d.owner,
        `${g.similarityScore}%`,
        matchTypeLabels[g.matchType],
        recommendationLabels[g.recommendation],
        new Date(d.lastAccessed).toLocaleDateString(),
        d.viewCount
      ])
    );
    const csvContent = [headers.join(","), ...rows.map(row => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `duplicate-analysis-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Copy className="h-8 w-8 text-primary" />
            Duplicate Detection
          </h1>
          <p className="text-muted-foreground mt-1">
            Identify redundant dashboards before migration to reduce scope and costs
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button 
            variant="outline" 
            onClick={handleScan}
            disabled={isScanning}
            data-testid="button-scan-duplicates"
          >
            {isScanning ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {isScanning ? "Scanning..." : "Scan for Duplicates"}
          </Button>
          <Button variant="outline" onClick={handleExport} data-testid="button-export-duplicates">
            <Download className="h-4 w-4 mr-2" />
            Export Report
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <Copy className="h-5 w-5 text-red-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Duplicates</p>
                <p className="text-2xl font-bold text-red-600">{totalDuplicates}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/10 rounded-lg">
                <Layers className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Duplicate Groups</p>
                <p className="text-2xl font-bold">{groups.length}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-500/10 rounded-lg">
                <Database className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Storage Savings</p>
                <p className="text-2xl font-bold text-emerald-600">{potentialStorageSavings.toFixed(1)} MB</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <AlertTriangle className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Exact Matches</p>
                <p className="text-2xl font-bold text-blue-600">{exactDuplicates}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {selectedDuplicates.size > 0 && (
        <Card className="bg-primary/5 border-primary/20">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="font-medium">{selectedDuplicates.size} duplicates selected</span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" data-testid="button-merge-selected">
                  <Merge className="h-4 w-4 mr-1" />
                  Merge
                </Button>
                <Button variant="destructive" size="sm" data-testid="button-delete-selected">
                  <Trash2 className="h-4 w-4 mr-1" />
                  Remove from Migration
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <CardTitle className="text-lg">Duplicate Groups</CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search dashboards..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-64"
                  data-testid="input-search-duplicates"
                />
              </div>
              <Select value={matchTypeFilter} onValueChange={setMatchTypeFilter}>
                <SelectTrigger className="w-40" data-testid="select-match-type">
                  <SelectValue placeholder="Match Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="exact">Exact Duplicate</SelectItem>
                  <SelectItem value="near_duplicate">Near Duplicate</SelectItem>
                  <SelectItem value="similar_structure">Similar Structure</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-6">
            {filteredGroups.map((group) => (
              <div 
                key={group.id} 
                className="border rounded-lg overflow-hidden"
                data-testid={`group-${group.id}`}
              >
                <div className="p-4 bg-muted/30">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="p-2 bg-primary/10 rounded-lg mt-1">
                        <FileText className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-medium">{group.primaryDashboard.name}</h3>
                          <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Primary
                          </Badge>
                        </div>
                        <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground">
                          <span>{group.primaryDashboard.department}</span>
                          <span className="flex items-center gap-1">
                            <Users className="h-3 w-3" />
                            {group.primaryDashboard.owner}
                          </span>
                          <span className="flex items-center gap-1">
                            <Eye className="h-3 w-3" />
                            {group.primaryDashboard.viewCount} views
                          </span>
                          <span>{group.primaryDashboard.fileSize}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <div className="flex items-center gap-2">
                        <Badge className={matchTypeColors[group.matchType]}>
                          {matchTypeLabels[group.matchType]}
                        </Badge>
                        <span className="font-bold">{group.similarityScore}%</span>
                      </div>
                      <Badge className={recommendationColors[group.recommendation]}>
                        {recommendationLabels[group.recommendation]}
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="divide-y">
                  {group.duplicates.map((duplicate) => (
                    <div 
                      key={duplicate.id} 
                      className="p-4 flex items-start gap-3 hover:bg-muted/20"
                      data-testid={`duplicate-${duplicate.id}`}
                    >
                      <Checkbox
                        checked={selectedDuplicates.has(duplicate.id)}
                        onCheckedChange={() => toggleDuplicate(duplicate.id)}
                        data-testid={`checkbox-${duplicate.id}`}
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{duplicate.name}</span>
                          <Badge variant="outline" className="text-xs">Duplicate</Badge>
                        </div>
                        <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground">
                          <span>{duplicate.department}</span>
                          <span className="flex items-center gap-1">
                            <Users className="h-3 w-3" />
                            {duplicate.owner}
                          </span>
                          <span className="flex items-center gap-1">
                            <Eye className="h-3 w-3" />
                            {duplicate.viewCount} views
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(duplicate.lastAccessed).toLocaleDateString()}
                          </span>
                          <span>{duplicate.fileSize}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button variant="ghost" size="sm" data-testid={`button-view-${duplicate.id}`}>
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" className="text-red-600" data-testid={`button-remove-${duplicate.id}`}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-3 bg-muted/10 border-t flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    Potential savings: <span className="font-medium text-emerald-600">{group.potentialSavings.storage}</span> storage, 
                    <span className="font-medium text-emerald-600 ml-1">{group.potentialSavings.maintenance}</span> maintenance
                  </span>
                  <Button variant="outline" size="sm" data-testid={`button-compare-${group.id}`}>
                    Compare Side-by-Side
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
