import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Download,
  FileText,
  FileSpreadsheet,
  Presentation,
  FileCode,
  Package,
  Clock,
  User,
  HardDrive,
  RefreshCw,
  History,
} from "lucide-react";
import { formatDistanceToNow, format } from "date-fns";
import type { ExportHistory } from "@shared/schema";

const exportTypeConfig = {
  pbix: {
    label: "Power BI",
    icon: FileCode,
    color: "bg-yellow-500/10 text-yellow-600",
  },
  pdf: {
    label: "PDF Report",
    icon: FileText,
    color: "bg-red-500/10 text-red-600",
  },
  excel: {
    label: "Excel",
    icon: FileSpreadsheet,
    color: "bg-green-500/10 text-green-600",
  },
  html_slides: {
    label: "HTML Slides",
    icon: Presentation,
    color: "bg-purple-500/10 text-purple-600",
  },
  readme: {
    label: "README",
    icon: FileText,
    color: "bg-blue-500/10 text-blue-600",
  },
  bulk_download: {
    label: "Bulk Download",
    icon: Package,
    color: "bg-orange-500/10 text-orange-600",
  },
};

function formatFileSize(bytes: number | null): string {
  if (!bytes) return "-";
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

export default function ExportHistoryPage() {
  const { data: exports = [], isLoading, refetch } = useQuery<ExportHistory[]>({
    queryKey: ["/api/export-history"],
  });

  const totalDownloads = exports.reduce((sum, e) => sum + (e.downloadCount || 0), 0);
  const totalSize = exports.reduce((sum, e) => sum + (e.fileSize || 0), 0);

  return (
    <div className="space-y-6 p-6" data-testid="page-export-history">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Export History</h1>
          <p className="text-muted-foreground">
            Review server-generated export records you can access
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          data-testid="button-refresh-history"
        >
          <RefreshCw className="mr-2 h-4 w-4" />
          Refresh
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Exports</CardTitle>
            <History className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="stat-total-exports">
              {exports.length}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Downloads</CardTitle>
            <Download className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="stat-total-downloads">
              {totalDownloads}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Data Exported</CardTitle>
            <HardDrive className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="stat-data-size">
              {formatFileSize(totalSize)}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Export Types</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="stat-export-types">
              {new Set(exports.map((e) => e.exportType)).size}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Exports</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : exports.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
                <History className="h-8 w-8 text-muted-foreground" />
              </div>
              <h3 className="mb-1 text-lg font-semibold">No exports yet</h3>
              <p className="text-sm text-muted-foreground max-w-sm">
                Server-generated files from completed conversions will appear here
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead>Exported By</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Downloads</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {exports.map((exportItem) => {
                  const config = exportTypeConfig[exportItem.exportType] || exportTypeConfig.pbix;
                  const Icon = config.icon;
                  return (
                    <TableRow key={exportItem.id} data-testid={`export-row-${exportItem.id}`}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className={`flex h-10 w-10 items-center justify-center rounded-md ${config.color}`}>
                            <Icon className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="font-medium truncate max-w-[200px]">
                              {exportItem.fileName}
                            </p>
                            {exportItem.jobId && (
                              <p className="text-xs text-muted-foreground">
                                Job: {exportItem.jobId.slice(0, 8)}...
                              </p>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={config.color}>
                          {config.label}
                        </Badge>
                      </TableCell>
                      <TableCell>{formatFileSize(exportItem.fileSize)}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <User className="h-3 w-3 text-muted-foreground" />
                          <span className="text-sm">
                            {exportItem.exportedBy || "System"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Clock className="h-3 w-3 text-muted-foreground" />
                          <span className="text-sm" title={format(new Date(exportItem.createdAt), "PPpp")}>
                            {formatDistanceToNow(new Date(exportItem.createdAt), {
                              addSuffix: true,
                            })}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">
                          {exportItem.downloadCount} {exportItem.downloadCount === 1 ? "time" : "times"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
