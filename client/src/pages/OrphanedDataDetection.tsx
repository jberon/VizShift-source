import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Search,
  Filter,
  Download,
  AlertTriangle,
  Trash2,
  FileQuestion,
  Database,
  HardDrive,
  Calendar,
  Clock,
  Archive,
  RefreshCw,
  Eye,
  Layers,
  FolderOpen,
  XCircle,
  CheckCircle2,
  FileBox,
  ServerOff,
  ArchiveRestore,
} from "lucide-react";

interface OrphanedItem {
  id: string;
  name: string;
  type: "qvd_file" | "source_table" | "intermediate_table" | "unused_connection";
  path: string;
  size: number;
  lastModified: string;
  lastAccessed: string;
  createdBy: string;
  reason: string;
  recommendation: "archive" | "delete" | "review" | "keep";
  dependencies: string[];
  potentialSavings: number;
}

const demoOrphanedData: OrphanedItem[] = [
  {
    id: "orph-1",
    name: "Legacy_Claims_2019.qvd",
    type: "qvd_file",
    path: "/qlikdata/archive/claims/",
    size: 2.5,
    lastModified: "2020-06-15",
    lastAccessed: "2021-01-10",
    createdBy: "Finance ETL",
    reason: "No dashboard references this QVD file in the last 3 years",
    recommendation: "archive",
    dependencies: [],
    potentialSavings: 2.5,
  },
  {
    id: "orph-2",
    name: "Test_Patient_Census.qvd",
    type: "qvd_file",
    path: "/qlikdata/dev/nursing/",
    size: 0.8,
    lastModified: "2023-03-20",
    lastAccessed: "2023-03-22",
    createdBy: "Dev Team",
    reason: "Development/test file never promoted to production",
    recommendation: "delete",
    dependencies: [],
    potentialSavings: 0.8,
  },
  {
    id: "orph-3",
    name: "OldVendor_Pricing.qvd",
    type: "qvd_file",
    path: "/qlikdata/supply_chain/",
    size: 1.2,
    lastModified: "2022-11-01",
    lastAccessed: "2022-12-15",
    createdBy: "Supply Chain ETL",
    reason: "Referenced by deprecated dashboard (Supply Chain v1)",
    recommendation: "archive",
    dependencies: ["Supply Chain Dashboard v1 (deprecated)"],
    potentialSavings: 1.2,
  },
  {
    id: "orph-4",
    name: "TMP_Quality_Metrics",
    type: "intermediate_table",
    path: "Epic Clarity > Quality Schema",
    size: 0.3,
    lastModified: "2023-08-15",
    lastAccessed: "2023-08-16",
    createdBy: "Quality ETL",
    reason: "Temporary table from failed load script, never cleaned up",
    recommendation: "delete",
    dependencies: [],
    potentialSavings: 0.3,
  },
  {
    id: "orph-5",
    name: "HR_Backup_2023Q2.qvd",
    type: "qvd_file",
    path: "/qlikdata/hr/backups/",
    size: 4.1,
    lastModified: "2023-07-01",
    lastAccessed: "2023-07-02",
    createdBy: "HR Analytics",
    reason: "Manual backup file, duplicates active data",
    recommendation: "archive",
    dependencies: [],
    potentialSavings: 4.1,
  },
  {
    id: "orph-6",
    name: "Vizient_Historical_2018",
    type: "source_table",
    path: "External > Vizient SFTP",
    size: 5.6,
    lastModified: "2019-01-15",
    lastAccessed: "2019-06-01",
    createdBy: "Quality ETL",
    reason: "Historical data no longer used after quality dashboard redesign",
    recommendation: "review",
    dependencies: ["Quality Historical Report (unused)"],
    potentialSavings: 5.6,
  },
  {
    id: "orph-7",
    name: "CRM_Staging_Patients",
    type: "intermediate_table",
    path: "Salesforce > Staging Schema",
    size: 0.5,
    lastModified: "2024-01-20",
    lastAccessed: "2024-01-20",
    createdBy: "Pop Health ETL",
    reason: "Staging table from incremental load, should be truncated post-load",
    recommendation: "review",
    dependencies: ["Population Health Dashboard"],
    potentialSavings: 0.5,
  },
  {
    id: "orph-8",
    name: "Legacy_Finance_Connection",
    type: "unused_connection",
    path: "Oracle > Finance_Legacy",
    size: 0,
    lastModified: "2022-01-01",
    lastAccessed: "2022-03-15",
    createdBy: "IT Admin",
    reason: "Database connection to decommissioned finance system",
    recommendation: "delete",
    dependencies: [],
    potentialSavings: 0,
  },
  {
    id: "orph-9",
    name: "Claims_Temp_Export.qvd",
    type: "qvd_file",
    path: "/qlikdata/exports/",
    size: 1.8,
    lastModified: "2023-09-10",
    lastAccessed: "2023-09-11",
    createdBy: "Finance User",
    reason: "Ad-hoc export file, no dashboard dependency",
    recommendation: "delete",
    dependencies: [],
    potentialSavings: 1.8,
  },
  {
    id: "orph-10",
    name: "Department_Mapping_v2.qvd",
    type: "qvd_file",
    path: "/qlikdata/shared/",
    size: 0.1,
    lastModified: "2023-05-20",
    lastAccessed: "2024-01-15",
    createdBy: "IT Data Services",
    reason: "Superseded by Department_Mapping_v3.qvd but still occasionally accessed",
    recommendation: "keep",
    dependencies: ["Legacy Dashboards (3)"],
    potentialSavings: 0,
  },
];

const typeIcons = {
  qvd_file: FileBox,
  source_table: Database,
  intermediate_table: Layers,
  unused_connection: ServerOff,
};

const typeLabels = {
  qvd_file: "QVD File",
  source_table: "Source Table",
  intermediate_table: "Intermediate Table",
  unused_connection: "Unused Connection",
};

const recommendationColors = {
  archive: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  delete: "bg-red-500/10 text-red-700 dark:text-red-400",
  review: "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400",
  keep: "bg-green-500/10 text-green-700 dark:text-green-400",
};

const recommendationIcons = {
  archive: Archive,
  delete: Trash2,
  review: Eye,
  keep: CheckCircle2,
};

const recommendationLabels = {
  archive: "Archive",
  delete: "Delete",
  review: "Review",
  keep: "Keep",
};

export default function OrphanedDataDetection() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [recommendationFilter, setRecommendationFilter] = useState<string>("all");
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());

  const { data: apiData = [], isLoading } = useQuery<OrphanedItem[]>({
    queryKey: ["/api/orphaned-data"],
  });

  const orphanedData = isDemoMode ? demoOrphanedData : apiData;

  const filteredData = orphanedData.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.path.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = typeFilter === "all" || item.type === typeFilter;
    const matchesRecommendation = recommendationFilter === "all" || item.recommendation === recommendationFilter;
    return matchesSearch && matchesType && matchesRecommendation;
  });

  const toggleItem = (id: string) => {
    const newSelected = new Set(selectedItems);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedItems(newSelected);
  };

  const toggleAll = () => {
    if (selectedItems.size === filteredData.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(filteredData.map((d) => d.id)));
    }
  };

  const totalItems = orphanedData.length;
  const totalSize = orphanedData.reduce((sum, d) => sum + d.size, 0);
  const deleteRecommended = orphanedData.filter((d) => d.recommendation === "delete").length;
  const archiveRecommended = orphanedData.filter((d) => d.recommendation === "archive").length;
  const potentialSavings = orphanedData.reduce((sum, d) => sum + d.potentialSavings, 0);

  const formatSize = (gb: number) => {
    if (gb < 1) return `${Math.round(gb * 1024)} MB`;
    return `${gb.toFixed(1)} GB`;
  };

  if (isLoading) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 md:grid-cols-5">
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <FileQuestion className="h-6 w-6 text-primary" />
            Orphaned Data Detection
          </h1>
          <p className="text-muted-foreground mt-1">
            Identify unused QVD files, tables, and connections to optimize storage and simplify migration
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" data-testid="button-export-orphaned">
            <Download className="h-4 w-4 mr-2" />
            Export Report
          </Button>
          <Button data-testid="button-scan-orphaned">
            <RefreshCw className="h-4 w-4 mr-2" />
            Scan for Orphans
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-5">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <FileQuestion className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Orphaned Items</p>
                <p className="text-2xl font-bold" data-testid="text-total-items">{totalItems}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-500/10">
                <HardDrive className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Size</p>
                <p className="text-2xl font-bold" data-testid="text-total-size">{formatSize(totalSize)}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-red-500/10">
                <Trash2 className="h-5 w-5 text-red-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Delete Recommended</p>
                <p className="text-2xl font-bold" data-testid="text-delete-count">{deleteRecommended}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-orange-500/10">
                <Archive className="h-5 w-5 text-orange-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Archive Recommended</p>
                <p className="text-2xl font-bold" data-testid="text-archive-count">{archiveRecommended}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-green-500/10">
                <ArchiveRestore className="h-5 w-5 text-green-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Potential Savings</p>
                <p className="text-2xl font-bold" data-testid="text-savings">{formatSize(potentialSavings)}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <CardTitle className="flex items-center gap-2">
              <FolderOpen className="h-5 w-5" />
              Orphaned Data Analysis
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search files or paths..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-64"
                  data-testid="input-search-orphaned"
                />
              </div>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-44" data-testid="select-type-filter">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="qvd_file">QVD Files</SelectItem>
                  <SelectItem value="source_table">Source Tables</SelectItem>
                  <SelectItem value="intermediate_table">Intermediate Tables</SelectItem>
                  <SelectItem value="unused_connection">Unused Connections</SelectItem>
                </SelectContent>
              </Select>
              <Select value={recommendationFilter} onValueChange={setRecommendationFilter}>
                <SelectTrigger className="w-36" data-testid="select-recommendation-filter">
                  <SelectValue placeholder="Action" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Actions</SelectItem>
                  <SelectItem value="delete">Delete</SelectItem>
                  <SelectItem value="archive">Archive</SelectItem>
                  <SelectItem value="review">Review</SelectItem>
                  <SelectItem value="keep">Keep</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {selectedItems.size > 0 && (
            <div className="flex items-center justify-between p-3 mb-4 rounded-lg border bg-muted/30">
              <span className="text-sm">
                {selectedItems.size} item{selectedItems.size > 1 ? "s" : ""} selected
              </span>
              <div className="flex items-center gap-2">
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" size="sm" data-testid="button-archive-selected">
                      <Archive className="h-4 w-4 mr-1" />
                      Archive
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Archive Selected Items?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This will move {selectedItems.size} item(s) to the archive. They can be restored later if needed.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction>Archive</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="destructive" size="sm" data-testid="button-delete-selected">
                      <Trash2 className="h-4 w-4 mr-1" />
                      Delete
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete Selected Items?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This action cannot be undone. {selectedItems.size} item(s) will be permanently deleted.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction className="bg-destructive hover:bg-destructive/90">
                        Delete
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">
                  <Checkbox
                    checked={selectedItems.size === filteredData.length && filteredData.length > 0}
                    onCheckedChange={toggleAll}
                    data-testid="checkbox-select-all"
                  />
                </TableHead>
                <TableHead className="w-[280px]">Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Path</TableHead>
                <TableHead>Size</TableHead>
                <TableHead>Last Accessed</TableHead>
                <TableHead>Recommendation</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredData.map((item) => {
                const TypeIcon = typeIcons[item.type];
                const RecIcon = recommendationIcons[item.recommendation];
                return (
                  <TableRow key={item.id} data-testid={`row-orphan-${item.id}`}>
                    <TableCell>
                      <Checkbox
                        checked={selectedItems.has(item.id)}
                        onCheckedChange={() => toggleItem(item.id)}
                        data-testid={`checkbox-${item.id}`}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <TypeIcon className="h-4 w-4 text-muted-foreground" />
                        <div>
                          <p className="font-medium text-sm">{item.name}</p>
                          <p className="text-xs text-muted-foreground truncate max-w-[200px]">
                            {item.reason}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{typeLabels[item.type]}</Badge>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm text-muted-foreground truncate block max-w-[180px]">
                        {item.path}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm font-medium">{formatSize(item.size)}</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1 text-sm text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {new Date(item.lastAccessed).toLocaleDateString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge className={recommendationColors[item.recommendation]}>
                        <RecIcon className="h-3 w-3 mr-1" />
                        {recommendationLabels[item.recommendation]}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Trash2 className="h-5 w-5 text-red-500" />
              Safe to Delete
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {orphanedData
                .filter((d) => d.recommendation === "delete")
                .slice(0, 5)
                .map((item) => {
                  const TypeIcon = typeIcons[item.type];
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between p-3 rounded-lg border"
                    >
                      <div className="flex items-center gap-3">
                        <TypeIcon className="h-4 w-4 text-muted-foreground" />
                        <div>
                          <p className="font-medium text-sm">{item.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.createdBy} · {formatSize(item.size)}
                          </p>
                        </div>
                      </div>
                      <Button variant="ghost" size="sm" className="text-red-600">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Eye className="h-5 w-5 text-yellow-500" />
              Needs Review
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {orphanedData
                .filter((d) => d.recommendation === "review")
                .slice(0, 5)
                .map((item) => {
                  const TypeIcon = typeIcons[item.type];
                  return (
                    <div
                      key={item.id}
                      className="flex items-start justify-between p-3 rounded-lg border"
                    >
                      <div className="flex items-start gap-3">
                        <TypeIcon className="h-4 w-4 mt-1 text-muted-foreground" />
                        <div>
                          <p className="font-medium text-sm">{item.name}</p>
                          <p className="text-xs text-muted-foreground mt-1">
                            {item.reason}
                          </p>
                          {item.dependencies.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-2">
                              {item.dependencies.map((dep) => (
                                <Badge key={dep} variant="outline" className="text-xs">
                                  {dep}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              {orphanedData.filter((d) => d.recommendation === "review").length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No items require review
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
