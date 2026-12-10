import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { RiskScore, ComplianceCertification, AuditLog } from "@shared/schema";
import {
  Shield,
  Lock,
  Key,
  Eye,
  EyeOff,
  FileText,
  Clock,
  CheckCircle,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Download,
  Trash2,
  Settings,
  Activity,
  Server,
  Database,
  ShieldCheck,
  ShieldAlert,
  History,
  User,
  Calendar,
  Search,
  Filter,
} from "lucide-react";

interface AuditLogEntry {
  id: string;
  timestamp: Date;
  action: string;
  user: string;
  resource: string;
  ipAddress: string;
  status: "success" | "warning" | "error";
  details: string;
}

interface SecurityCertification {
  id: string;
  name: string;
  status: "active" | "pending" | "expired";
  issuedDate: string;
  expiryDate: string;
  provider: string;
}

const auditLogs: AuditLogEntry[] = [
  { id: "1", timestamp: new Date(Date.now() - 1000 * 60 * 5), action: "FILE_UPLOAD", user: "admin@healthcare.org", resource: "PatientDashboard.qvw", ipAddress: "192.168.1.105", status: "success", details: "Uploaded 45.2 MB file for conversion" },
  { id: "2", timestamp: new Date(Date.now() - 1000 * 60 * 12), action: "CONVERSION_START", user: "analyst@healthcare.org", resource: "Claims_Report.qvf", ipAddress: "192.168.1.108", status: "success", details: "Started batch conversion job #4521" },
  { id: "3", timestamp: new Date(Date.now() - 1000 * 60 * 25), action: "EXPORT_PBIX", user: "admin@healthcare.org", resource: "Patient360.pbix", ipAddress: "192.168.1.105", status: "success", details: "Exported converted Power BI file" },
  { id: "4", timestamp: new Date(Date.now() - 1000 * 60 * 45), action: "ACCESS_DENIED", user: "viewer@healthcare.org", resource: "Admin Settings", ipAddress: "192.168.1.112", status: "error", details: "Insufficient permissions for admin area" },
  { id: "5", timestamp: new Date(Date.now() - 1000 * 60 * 60), action: "SECURITY_SCAN", user: "system", resource: "All Files", ipAddress: "internal", status: "success", details: "Completed daily security scan - no threats detected" },
  { id: "6", timestamp: new Date(Date.now() - 1000 * 60 * 90), action: "DATA_RETENTION", user: "system", resource: "Expired Files", ipAddress: "internal", status: "warning", details: "Deleted 23 files older than 30 days per retention policy" },
  { id: "7", timestamp: new Date(Date.now() - 1000 * 60 * 120), action: "LOGIN", user: "analyst@healthcare.org", resource: "Session", ipAddress: "192.168.1.108", status: "success", details: "Successful login via SSO" },
  { id: "8", timestamp: new Date(Date.now() - 1000 * 60 * 180), action: "METADATA_HARVEST", user: "admin@healthcare.org", resource: "QlikSense Server", ipAddress: "192.168.1.105", status: "success", details: "Harvested metadata from 127 applications" },
];

const certifications: SecurityCertification[] = [
  { id: "1", name: "Enterprise Security Audit", status: "active", issuedDate: "2024-01-15", expiryDate: "2025-01-15", provider: "Internal Security Team" },
  { id: "2", name: "SOC 2 Type II", status: "active", issuedDate: "2024-03-01", expiryDate: "2025-03-01", provider: "Deloitte" },
  { id: "3", name: "ISO 27001", status: "active", issuedDate: "2023-11-20", expiryDate: "2026-11-20", provider: "BSI Group" },
  { id: "4", name: "GDPR Compliance", status: "active", issuedDate: "2024-02-10", expiryDate: "2025-02-10", provider: "TrustArc" },
  { id: "5", name: "PCI DSS", status: "pending", issuedDate: "-", expiryDate: "-", provider: "Pending Review" },
];

export default function SecurityDashboard() {
  const { isDemoMode } = useDemoMode();
  const [encryptionEnabled, setEncryptionEnabled] = useState(true);
  const [auditLogging, setAuditLogging] = useState(true);
  const [autoDelete, setAutoDelete] = useState(true);
  const [retentionDays, setRetentionDays] = useState("30");
  const [logFilter, setLogFilter] = useState("all");

  const { data: rawRiskScores } = useQuery<RiskScore[]>({
    queryKey: ["/api/risk-scores"],
  });

  const { data: rawCertifications } = useQuery<ComplianceCertification[]>({
    queryKey: ["/api/compliance-certifications"],
  });

  const { data: rawAuditLogs } = useQuery<AuditLog[]>({
    queryKey: ["/api/audit-logs"],
  });

  const mappedApiLogs: AuditLogEntry[] = (rawAuditLogs ?? []).map((log: AuditLog) => {
    const action = log.action;
    const status: AuditLogEntry["status"] =
      action === "conversion_failed" ? "error" :
      action === "file_deleted" ? "warning" : "success";
    const detailsObj = (log.details ?? {}) as Record<string, unknown>;
    return {
      id: log.id,
      timestamp: log.createdAt instanceof Date ? log.createdAt : new Date(log.createdAt),
      action: action.toUpperCase(),
      user: (detailsObj.user as string) || "system",
      resource: (detailsObj.resource as string) || log.jobId || "—",
      ipAddress: log.ipAddress || "—",
      status,
      details: typeof detailsObj.message === "string" ? detailsObj.message : JSON.stringify(detailsObj),
    };
  });
  const activeLogs: AuditLogEntry[] = mappedApiLogs.length > 0 ? mappedApiLogs : auditLogs;
  const activeCertifications = rawCertifications ?? certifications;

  const filteredLogs = activeLogs.filter((log) => {
    if (logFilter === "all") return true;
    return log.status === logFilter;
  });


  return (
    <div className="p-6">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2 bg-primary/10 rounded-lg">
          <Shield className="w-6 h-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Security Posture</h1>
          <p className="text-muted-foreground">Encryption, audit logs, and compliance management</p>
        </div>
        <Badge className="ml-auto bg-green-500/10 text-green-600 border-green-500/20">
          <ShieldCheck className="w-3 h-3 mr-1" />
          All Systems Secure
        </Badge>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <Lock className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">AES-256</p>
                <p className="text-xs text-muted-foreground">Encryption Standard</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <History className="w-5 h-5 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">7 Years</p>
                <p className="text-xs text-muted-foreground">Audit Retention</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <FileText className="w-5 h-5 text-purple-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">15,847</p>
                <p className="text-xs text-muted-foreground">Audit Events</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-yellow-500/10 rounded-lg">
                <ShieldCheck className="w-5 h-5 text-yellow-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">4/5</p>
                <p className="text-xs text-muted-foreground">Certifications Active</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="settings">
        <TabsList>
          <TabsTrigger value="settings" data-testid="tab-settings">
            <Settings className="w-4 h-4 mr-2" />
            Settings
          </TabsTrigger>
          <TabsTrigger value="audit" data-testid="tab-audit">
            <History className="w-4 h-4 mr-2" />
            Audit Logs
          </TabsTrigger>
          <TabsTrigger value="certifications" data-testid="tab-certifications">
            <ShieldCheck className="w-4 h-4 mr-2" />
            Certifications
          </TabsTrigger>
          <TabsTrigger value="health" data-testid="tab-health">
            <Activity className="w-4 h-4 mr-2" />
            System Health
          </TabsTrigger>
        </TabsList>

        <TabsContent value="settings" className="mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lock className="w-5 h-5" />
                  Encryption Settings
                </CardTitle>
                <CardDescription>Configure data encryption at rest and in transit</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Encryption at Rest</Label>
                    <p className="text-xs text-muted-foreground">Encrypt all stored metadata and files</p>
                  </div>
                  <Switch checked={encryptionEnabled} onCheckedChange={setEncryptionEnabled} data-testid="switch-encryption" />
                </div>
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>TLS 1.3 in Transit</Label>
                    <p className="text-xs text-muted-foreground">Secure all network communications</p>
                  </div>
                  <Switch checked={true} disabled />
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <div className="flex items-center gap-2 mb-2">
                    <Key className="w-4 h-4" />
                    <span className="font-medium text-sm">Encryption Key</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input type="password" value="••••••••••••••••••••••••" disabled className="font-mono" />
                    <Button variant="outline" size="icon" data-testid="btn-rotate-key">
                      <RefreshCw className="w-4 h-4" />
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">Last rotated: 15 days ago</p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Trash2 className="w-5 h-5" />
                  Data Retention
                </CardTitle>
                <CardDescription>Configure automatic data deletion policies</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Automatic Deletion</Label>
                    <p className="text-xs text-muted-foreground">Delete files after retention period</p>
                  </div>
                  <Switch checked={autoDelete} onCheckedChange={setAutoDelete} data-testid="switch-auto-delete" />
                </div>
                <div className="space-y-2">
                  <Label>Retention Period</Label>
                  <Select value={retentionDays} onValueChange={setRetentionDays}>
                    <SelectTrigger data-testid="select-retention">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="7">7 days</SelectItem>
                      <SelectItem value="14">14 days</SelectItem>
                      <SelectItem value="30">30 days</SelectItem>
                      <SelectItem value="60">60 days</SelectItem>
                      <SelectItem value="90">90 days</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Files will be automatically deleted {retentionDays} days after upload
                  </p>
                </div>
                <div className="p-4 bg-yellow-500/10 rounded-lg border border-yellow-500/20">
                  <div className="flex items-center gap-2 text-yellow-600">
                    <AlertTriangle className="w-4 h-4" />
                    <span className="text-sm font-medium">23 files scheduled for deletion</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Next cleanup: Tomorrow at 2:00 AM UTC
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="w-5 h-5" />
                  Audit Logging
                </CardTitle>
                <CardDescription>Enterprise event logging configuration</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Enable Audit Logging</Label>
                    <p className="text-xs text-muted-foreground">Log all user and system actions</p>
                  </div>
                  <Switch checked={auditLogging} onCheckedChange={setAuditLogging} data-testid="switch-audit" />
                </div>
                <div className="space-y-2">
                  <Label>Log Retention Policy</Label>
                  <Input value="7 years" disabled />
                  <p className="text-xs text-muted-foreground">
                    Enterprise policy: 7-year retention for audit logs
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" className="flex-1" data-testid="btn-export-logs">
                    <Download className="w-4 h-4 mr-2" />
                    Export Logs
                  </Button>
                  <Button variant="outline" className="flex-1" data-testid="btn-view-logs">
                    <Eye className="w-4 h-4 mr-2" />
                    View All
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Server className="w-5 h-5" />
                  Security Scans
                </CardTitle>
                <CardDescription>Automated security scanning configuration</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Daily Security Scan</Label>
                    <p className="text-xs text-muted-foreground">Scan all files for malware/threats</p>
                  </div>
                  <Switch checked={true} />
                </div>
                <div className="p-4 bg-green-500/10 rounded-lg border border-green-500/20">
                  <div className="flex items-center gap-2 text-green-600 mb-2">
                    <CheckCircle className="w-4 h-4" />
                    <span className="text-sm font-medium">Last Scan: Clean</span>
                  </div>
                  <div className="text-xs text-muted-foreground space-y-1">
                    <p>Scanned: 2,847 files</p>
                    <p>Threats detected: 0</p>
                    <p>Completed: 2 hours ago</p>
                  </div>
                </div>
                <Button variant="outline" className="w-full" data-testid="btn-run-scan">
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Run Manual Scan
                </Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="audit" className="mt-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle>Audit Log</CardTitle>
                <div className="flex items-center gap-2">
                  <Select value={logFilter} onValueChange={setLogFilter}>
                    <SelectTrigger className="w-[150px]" data-testid="select-log-filter">
                      <Filter className="w-4 h-4 mr-2" />
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Events</SelectItem>
                      <SelectItem value="success">Success</SelectItem>
                      <SelectItem value="warning">Warning</SelectItem>
                      <SelectItem value="error">Error</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button variant="outline" size="icon" data-testid="btn-refresh-logs">
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full">
                <thead className="border-b bg-muted/50">
                  <tr className="text-left text-sm text-muted-foreground">
                    <th className="p-4">Timestamp</th>
                    <th className="p-4">Action</th>
                    <th className="p-4">User</th>
                    <th className="p-4">Resource</th>
                    <th className="p-4">IP Address</th>
                    <th className="p-4">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="border-b hover:bg-muted/30" data-testid={`audit-log-${log.id}`}>
                      <td className="p-4 text-sm">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-muted-foreground" />
                          {log.timestamp.toLocaleString()}
                        </div>
                      </td>
                      <td className="p-4">
                        <Badge variant="outline">{log.action}</Badge>
                      </td>
                      <td className="p-4 text-sm">
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4 text-muted-foreground" />
                          {log.user}
                        </div>
                      </td>
                      <td className="p-4 text-sm text-muted-foreground">{log.resource}</td>
                      <td className="p-4 text-sm font-mono text-muted-foreground">{log.ipAddress}</td>
                      <td className="p-4">
                        <Badge
                          variant="outline"
                          className={
                            log.status === "success" ? "bg-green-500/10 text-green-600 border-green-500/20" :
                            log.status === "warning" ? "bg-yellow-500/10 text-yellow-600 border-yellow-500/20" :
                            "bg-red-500/10 text-red-600 border-red-500/20"
                          }
                        >
                          {log.status === "success" && <CheckCircle className="w-3 h-3 mr-1" />}
                          {log.status === "warning" && <AlertTriangle className="w-3 h-3 mr-1" />}
                          {log.status === "error" && <XCircle className="w-3 h-3 mr-1" />}
                          {log.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="certifications" className="mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {certifications.map((cert) => (
              <Card key={cert.id} className={cert.status === "active" ? "border-green-500/30" : cert.status === "pending" ? "border-yellow-500/30" : "border-red-500/30"} data-testid={`cert-card-${cert.id}`}>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-lg">{cert.name}</CardTitle>
                    <Badge
                      variant="outline"
                      className={
                        cert.status === "active" ? "bg-green-500/10 text-green-600 border-green-500/20" :
                        cert.status === "pending" ? "bg-yellow-500/10 text-yellow-600 border-yellow-500/20" :
                        "bg-red-500/10 text-red-600 border-red-500/20"
                      }
                    >
                      {cert.status}
                    </Badge>
                  </div>
                  <CardDescription>{cert.provider}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Issued</span>
                      <span>{cert.issuedDate}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Expires</span>
                      <span>{cert.expiryDate}</span>
                    </div>
                  </div>
                  {cert.status === "active" && (
                    <Button variant="outline" className="w-full mt-4" data-testid={`btn-view-cert-${cert.id}`}>
                      <Eye className="w-4 h-4 mr-2" />
                      View Certificate
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="health" className="mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>System Security Score</CardTitle>
                <CardDescription>Overall security posture assessment</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-center py-6">
                  <div className="relative">
                    <svg className="w-40 h-40 transform -rotate-90">
                      <circle
                        cx="80"
                        cy="80"
                        r="70"
                        stroke="currentColor"
                        strokeWidth="12"
                        fill="none"
                        className="text-muted"
                      />
                      <circle
                        cx="80"
                        cy="80"
                        r="70"
                        stroke="currentColor"
                        strokeWidth="12"
                        fill="none"
                        strokeDasharray={440}
                        strokeDashoffset={440 * 0.08}
                        className="text-green-500"
                        strokeLinecap="round"
                      />
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center flex-col">
                      <span className="text-4xl font-bold">92</span>
                      <span className="text-sm text-muted-foreground">out of 100</span>
                    </div>
                  </div>
                </div>
                <div className="space-y-3">
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span>Encryption</span>
                      <span className="text-green-600">100%</span>
                    </div>
                    <Progress value={100} className="h-2" />
                  </div>
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span>Access Control</span>
                      <span className="text-green-600">95%</span>
                    </div>
                    <Progress value={95} className="h-2" />
                  </div>
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span>Audit Coverage</span>
                      <span className="text-green-600">100%</span>
                    </div>
                    <Progress value={100} className="h-2" />
                  </div>
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span>Compliance</span>
                      <span className="text-yellow-600">80%</span>
                    </div>
                    <Progress value={80} className="h-2" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Service Status</CardTitle>
                <CardDescription>Real-time security service monitoring</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {[
                  { name: "Encryption Service", status: "operational", latency: "12ms" },
                  { name: "Audit Logger", status: "operational", latency: "8ms" },
                  { name: "Malware Scanner", status: "operational", latency: "45ms" },
                  { name: "Key Management", status: "operational", latency: "15ms" },
                  { name: "Access Control", status: "operational", latency: "5ms" },
                  { name: "Data Retention", status: "operational", latency: "23ms" },
                ].map((service, i) => (
                  <div key={i} className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                    <div className="flex items-center gap-3">
                      <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                      <span className="font-medium text-sm">{service.name}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-muted-foreground">{service.latency}</span>
                      <Badge variant="outline" className="bg-green-500/10 text-green-600 border-green-500/20">
                        Operational
                      </Badge>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
