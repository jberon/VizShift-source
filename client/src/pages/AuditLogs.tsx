import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AuditLogTable } from "@/components/AuditLogTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Search, Filter, Download, Shield, Clock, Activity, Calendar } from "lucide-react";
import type { AuditLog } from "@shared/schema";
import { subDays, isAfter, isBefore, startOfDay, endOfDay } from "date-fns";
import { csvField } from "@shared/csv";

export default function AuditLogs() {
  const [searchQuery, setSearchQuery] = useState("");
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [dateRange, setDateRange] = useState<string>("all");
  const [submitterFilter, setSubmitterFilter] = useState<string>("");

  const { data: logs, isLoading } = useQuery<AuditLog[]>({
    queryKey: ["/api/audit-logs"],
  });

  const getDateFilter = () => {
    const now = new Date();
    switch (dateRange) {
      case "today": return startOfDay(now);
      case "7days": return subDays(now, 7);
      case "30days": return subDays(now, 30);
      case "90days": return subDays(now, 90);
      default: return null;
    }
  };

  // Task #553 — tolerate odd payload shapes (error object instead of array,
  // non-object entries, rows with non-string actions) so one bad response
  // can't blank the page.
  const logList = Array.isArray(logs)
    ? logs.filter((l): l is NonNullable<typeof l> => l !== null && typeof l === "object")
    : [];
  const filteredLogs = logList.filter((log) => {
    const actionText = typeof log.action === "string" ? log.action : "";
    const matchesSearch =
      actionText.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (log.details && JSON.stringify(log.details).toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesAction = actionFilter === "all" || actionText === actionFilter;
    const dateFilter = getDateFilter();
    const matchesDate = !dateFilter || isAfter(new Date(log.createdAt), dateFilter);
    const details = log.details as Record<string, unknown> | null;
    const submitter = (details?.submittedBy as string) || (details?.fileName as string) || "";
    const matchesSubmitter = !submitterFilter || submitter.toLowerCase().includes(submitterFilter.toLowerCase());
    return matchesSearch && matchesAction && matchesDate && matchesSubmitter;
  });

  const handleExport = () => {
    const csvContent = [
      ["Timestamp", "Action", "Details", "IP Address"],
      ...filteredLogs.map((log) => {
        const created = new Date(log.createdAt);
        return [
          Number.isNaN(created.getTime()) ? "" : created.toISOString(),
          typeof log.action === "string" ? log.action : String(log.action ?? ""),
          JSON.stringify(log.details || {}),
          log.ipAddress || "N/A",
        ];
      }),
    ]
      .map((row) => row.map(csvField).join(","))
      .join("\n");

    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-logs-${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Audit Logs</h1>
          <p className="text-muted-foreground">
            Track all platform activity for compliance
          </p>
        </div>
        <Button variant="outline" onClick={handleExport} data-testid="button-export-logs">
          <Download className="mr-2 h-4 w-4" />
          Export CSV
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
              <Activity className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-2xl font-bold">{logList.length}</p>
              <p className="text-xs text-muted-foreground">Total Events</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-accent/10">
              <Shield className="h-5 w-5 text-accent" />
            </div>
            <div>
              <p className="text-2xl font-bold">Enterprise</p>
              <p className="text-xs text-muted-foreground">Compliance Level</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-4/10">
              <Clock className="h-5 w-5 text-chart-4" />
            </div>
            <div>
              <p className="text-2xl font-bold">90 Days</p>
              <p className="text-xs text-muted-foreground">Retention Period</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search audit logs..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
            data-testid="input-search-audit"
          />
        </div>
        <Input
          placeholder="Filter by user/submitter..."
          value={submitterFilter}
          onChange={(e) => setSubmitterFilter(e.target.value)}
          className="w-full sm:w-[180px]"
          data-testid="input-submitter-filter"
        />
        <Select value={dateRange} onValueChange={setDateRange}>
          <SelectTrigger className="w-full sm:w-[160px]" data-testid="select-date-filter">
            <Calendar className="mr-2 h-4 w-4" />
            <SelectValue placeholder="Date range" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Time</SelectItem>
            <SelectItem value="today">Today</SelectItem>
            <SelectItem value="7days">Last 7 Days</SelectItem>
            <SelectItem value="30days">Last 30 Days</SelectItem>
            <SelectItem value="90days">Last 90 Days</SelectItem>
          </SelectContent>
        </Select>
        <Select value={actionFilter} onValueChange={setActionFilter}>
          <SelectTrigger className="w-full sm:w-[200px]" data-testid="select-action-filter">
            <Filter className="mr-2 h-4 w-4" />
            <SelectValue placeholder="Filter by action" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Actions</SelectItem>
            <SelectItem value="file_uploaded">File Uploaded</SelectItem>
            <SelectItem value="conversion_started">Conversion Started</SelectItem>
            <SelectItem value="conversion_completed">Conversion Completed</SelectItem>
            <SelectItem value="conversion_failed">Conversion Failed</SelectItem>
            <SelectItem value="file_downloaded">File Downloaded</SelectItem>
            <SelectItem value="file_deleted">File Deleted</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <AuditLogTable logs={filteredLogs} isLoading={isLoading} />
    </div>
  );
}
