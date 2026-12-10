import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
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
import { useToast } from "@/hooks/use-toast";
import {
  Mail,
  Clock,
  Plus,
  Calendar,
  FileText,
  Users,
  Trash2,
  Play,
  Pause,
} from "lucide-react";

interface ScheduledReport {
  id: string;
  name: string;
  reportType: string;
  recipients: string[];
  frequency: string;
  dayOfWeek?: string;
  time: string;
  enabled: boolean;
  lastSent?: string;
  nextSend?: string;
}

const mockReports: ScheduledReport[] = [
  {
    id: "1",
    name: "Weekly Executive Summary",
    reportType: "executive",
    recipients: ["cio@hospital.org", "cto@hospital.org"],
    frequency: "weekly",
    dayOfWeek: "monday",
    time: "08:00",
    enabled: true,
    lastSent: "2026-01-21T08:00:00",
    nextSend: "2026-01-28T08:00:00",
  },
  {
    id: "2",
    name: "Daily Migration Status",
    reportType: "migration",
    recipients: ["migration-team@hospital.org"],
    frequency: "daily",
    time: "18:00",
    enabled: true,
    lastSent: "2026-01-27T18:00:00",
    nextSend: "2026-01-28T18:00:00",
  },
  {
    id: "3",
    name: "Monthly Compliance Report",
    reportType: "compliance",
    recipients: ["compliance@hospital.org", "compliance-officer@hospital.org"],
    frequency: "monthly",
    time: "09:00",
    enabled: false,
    lastSent: "2026-01-01T09:00:00",
  },
];

const reportTypeLabels: Record<string, string> = {
  executive: "Executive Summary",
  migration: "Migration Progress",
  compliance: "Compliance Status",
  roi: "ROI Analysis",
  adoption: "Adoption Metrics",
};

export default function ScheduledReports() {
  const { toast } = useToast();
  const [reports, setReports] = useState(mockReports);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newReport, setNewReport] = useState({
    name: "",
    reportType: "executive",
    recipients: "",
    frequency: "weekly",
    dayOfWeek: "monday",
    time: "08:00",
  });

  const handleCreate = () => {
    const report: ScheduledReport = {
      id: crypto.randomUUID(),
      name: newReport.name,
      reportType: newReport.reportType,
      recipients: newReport.recipients.split(",").map((e) => e.trim()),
      frequency: newReport.frequency,
      dayOfWeek: newReport.frequency === "weekly" ? newReport.dayOfWeek : undefined,
      time: newReport.time,
      enabled: true,
    };
    setReports((prev) => [...prev, report]);
    setIsCreateOpen(false);
    setNewReport({ name: "", reportType: "executive", recipients: "", frequency: "weekly", dayOfWeek: "monday", time: "08:00" });
    toast({ title: "Scheduled report created" });
  };

  const toggleReport = (id: string) => {
    setReports((prev) =>
      prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  };

  const deleteReport = (id: string) => {
    setReports((prev) => prev.filter((r) => r.id !== id));
    toast({ title: "Report schedule deleted" });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">Scheduled Email Reports</h1>
            <Badge variant="outline" className="bg-amber-500/10 text-amber-600 border-amber-500/20">
              Demo Only
            </Badge>
          </div>
          <p className="text-muted-foreground">
            Automate delivery of migration reports to stakeholders (UI preview - not persisted)
          </p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button data-testid="button-create-schedule">
              <Plus className="mr-2 h-4 w-4" />
              New Schedule
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Report Schedule</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Report Name</Label>
                <Input
                  placeholder="Weekly Executive Summary"
                  value={newReport.name}
                  onChange={(e) => setNewReport({ ...newReport, name: e.target.value })}
                  data-testid="input-report-name"
                />
              </div>
              <div className="space-y-2">
                <Label>Report Type</Label>
                <Select
                  value={newReport.reportType}
                  onValueChange={(v) => setNewReport({ ...newReport, reportType: v })}
                >
                  <SelectTrigger data-testid="select-report-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(reportTypeLabels).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Recipients (comma-separated)</Label>
                <Input
                  placeholder="email1@org.com, email2@org.com"
                  value={newReport.recipients}
                  onChange={(e) => setNewReport({ ...newReport, recipients: e.target.value })}
                  data-testid="input-recipients"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Frequency</Label>
                  <Select
                    value={newReport.frequency}
                    onValueChange={(v) => setNewReport({ ...newReport, frequency: v })}
                  >
                    <SelectTrigger data-testid="select-frequency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Time</Label>
                  <Input
                    type="time"
                    value={newReport.time}
                    onChange={(e) => setNewReport({ ...newReport, time: e.target.value })}
                    data-testid="input-time"
                  />
                </div>
              </div>
              {newReport.frequency === "weekly" && (
                <div className="space-y-2">
                  <Label>Day of Week</Label>
                  <Select
                    value={newReport.dayOfWeek}
                    onValueChange={(v) => setNewReport({ ...newReport, dayOfWeek: v })}
                  >
                    <SelectTrigger data-testid="select-day">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monday">Monday</SelectItem>
                      <SelectItem value="tuesday">Tuesday</SelectItem>
                      <SelectItem value="wednesday">Wednesday</SelectItem>
                      <SelectItem value="thursday">Thursday</SelectItem>
                      <SelectItem value="friday">Friday</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)}>Cancel</Button>
              <Button onClick={handleCreate} disabled={!newReport.name || !newReport.recipients} data-testid="button-save-schedule">
                Create Schedule
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Active Schedules</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-active-schedules">
              {reports.filter((r) => r.enabled).length}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Recipients</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-recipients">
              {new Set(reports.flatMap((r) => r.recipients)).size}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Report Types</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-report-types">
              {new Set(reports.map((r) => r.reportType)).size}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Report Schedules</CardTitle>
          <CardDescription>Configure automated email delivery of migration reports</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Recipients</TableHead>
                <TableHead>Frequency</TableHead>
                <TableHead>Next Send</TableHead>
                <TableHead>Status</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.map((report) => (
                <TableRow key={report.id} data-testid={`row-schedule-${report.id}`}>
                  <TableCell className="font-medium">{report.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{reportTypeLabels[report.reportType]}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Mail className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm">{report.recipients.length} recipients</span>
                    </div>
                  </TableCell>
                  <TableCell className="capitalize">
                    {report.frequency}
                    {report.dayOfWeek && ` (${report.dayOfWeek})`}
                    {" at "}
                    {report.time}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {report.nextSend ? new Date(report.nextSend).toLocaleDateString() : "-"}
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={report.enabled}
                      onCheckedChange={() => toggleReport(report.id)}
                      data-testid={`switch-schedule-${report.id}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      onClick={() => deleteReport(report.id)}
                      data-testid={`button-delete-schedule-${report.id}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
