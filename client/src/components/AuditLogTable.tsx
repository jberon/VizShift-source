import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Upload,
  Play,
  CheckCircle2,
  XCircle,
  Download,
  Trash2,
  FlaskConical,
  Activity,
  Loader2,
  AlertCircle,
  Shield,
  Rocket,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AuditLog } from "@shared/schema";
import { format } from "date-fns";

interface AuditLogTableProps {
  logs: AuditLog[];
  isLoading: boolean;
}

interface ActionDisplay {
  label: string;
  icon: typeof Activity;
  color: string;
}

const actionConfig: Record<string, ActionDisplay> = {
  measure_fidelity_settings_updated: {
    label: "Measure-Fidelity Settings Updated",
    icon: Activity,
    color: "text-blue-600",
  },
  measure_fidelity_run: {
    label: "Measure-Fidelity Comparator Run",
    icon: Activity,
    color: "text-blue-600",
  },
  bucket_encryption_audit: {
    label: "Bucket Encryption Audit",
    icon: Activity,
    color: "text-blue-600",
  },
  incremental_refresh_defaults_updated: {
    label: "Incremental Refresh Defaults Updated",
    icon: Activity,
    color: "text-blue-600",
  },
  incremental_refresh_defaults_cleared: {
    label: "Incremental Refresh Defaults Cleared",
    icon: Activity,
    color: "text-blue-600",
  },
  storage_mode_decisions_updated: {
    label: "Storage Mode Decisions Updated",
    icon: Activity,
    color: "text-blue-600",
  },
  file_uploaded: {
    label: "File Uploaded",
    icon: Upload,
    color: "bg-primary/10 text-primary",
  },
  conversion_started: {
    label: "Conversion Started",
    icon: Play,
    color: "bg-chart-4/10 text-chart-4",
  },
  conversion_progress: {
    label: "Conversion Progress",
    icon: Activity,
    color: "bg-chart-3/10 text-chart-3",
  },
  conversion_completed: {
    label: "Conversion Completed",
    icon: CheckCircle2,
    color: "bg-accent/10 text-accent",
  },
  conversion_completed_unverified: {
    label: "Completed (Unverified)",
    icon: CheckCircle2,
    color: "bg-amber-500/10 text-amber-600",
  },
  conversion_failed: {
    label: "Conversion Failed",
    icon: XCircle,
    color: "bg-destructive/10 text-destructive",
  },
  file_downloaded: {
    label: "File Downloaded",
    icon: Download,
    color: "bg-chart-5/10 text-chart-5",
  },
  file_deleted: {
    label: "File Deleted",
    icon: Trash2,
    color: "bg-muted text-muted-foreground",
  },
  ai_credentials_updated: {
    label: "AI Credentials Updated",
    icon: CheckCircle2,
    color: "bg-primary/10 text-primary",
  },
  ai_credentials_cleared: {
    label: "AI Credentials Cleared",
    icon: Trash2,
    color: "bg-muted text-muted-foreground",
  },
  data_sources_discovered: {
    label: "Data Sources Discovered",
    icon: Activity,
    color: "bg-chart-2/10 text-chart-2",
  },
  validation_suite_generated: {
    label: "Validation Suite Generated",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  validation_suite_regenerated: {
    label: "Validation Suite Regenerated",
    icon: Activity,
    color: "bg-chart-3/10 text-chart-3",
  },
  visuals_translated: {
    label: "Visuals Translated",
    icon: Activity,
    color: "bg-chart-4/10 text-chart-4",
  },
  admin_created: {
    label: "Administrator Created",
    icon: Shield,
    color: "bg-chart-1/10 text-chart-1",
  },
  governance_record_created: {
    label: "Governance Record Created",
    icon: Shield,
    color: "bg-chart-2/10 text-chart-2",
  },
  governance_record_updated: {
    label: "Governance Record Updated",
    icon: Shield,
    color: "bg-chart-3/10 text-chart-3",
  },
  governance_record_deleted: {
    label: "Governance Record Deleted",
    icon: Trash2,
    color: "bg-muted text-muted-foreground",
  },
  auth_settings_changed: {
    label: "Auth Settings Changed",
    icon: Shield,
    color: "bg-chart-1/10 text-chart-1",
  },
  retention_purged: {
    label: "Retention Purge",
    icon: Trash2,
    color: "bg-chart-2/10 text-chart-2",
  },
  demo_data_seeded: {
    label: "Sample Data Loaded",
    icon: FlaskConical,
    color: "bg-amber-500/10 text-amber-600 dark:text-amber-500",
  },
  demo_data_removed: {
    label: "Sample Data Removed",
    icon: FlaskConical,
    color: "bg-muted text-muted-foreground",
  },
  user_invited: {
    label: "User Invited",
    icon: Shield,
    color: "bg-chart-1/10 text-chart-1",
  },
  user_invite_accepted: {
    label: "Invite Accepted",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  user_invite_revoked: {
    label: "Invite Revoked",
    icon: Trash2,
    color: "bg-destructive/10 text-destructive",
  },
  watcher_ingested: {
    label: "Watch-Folder Ingested",
    icon: Upload,
    color: "bg-chart-2/10 text-chart-2",
  },
  qvd_registry_changed: {
    label: "QVD Registry Changed",
    icon: Activity,
    color: "bg-chart-3/10 text-chart-3",
  },
  qvd_registry_validated: {
    label: "QVD Registry Validated",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  qvd_registry_drift_detected: {
    label: "QVD Registry Drift Detected",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  ai_suggestion_proposed: {
    label: "AI Suggestion Proposed",
    icon: Activity,
    color: "bg-chart-3/10 text-chart-3",
  },
  ai_suggestion_accepted: {
    label: "AI Suggestion Accepted",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  ai_suggestion_rejected: {
    label: "AI Suggestion Rejected",
    icon: AlertCircle,
    color: "bg-muted text-muted-foreground",
  },
  branding_theme_updated: {
    label: "Branding Theme Updated",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  branding_theme_cleared: {
    label: "Branding Theme Cleared",
    icon: AlertCircle,
    color: "bg-muted text-muted-foreground",
  },
  measure_naming_updated: {
    label: "Measure Naming Updated",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  measure_naming_cleared: {
    label: "Measure Naming Cleared",
    icon: AlertCircle,
    color: "bg-muted text-muted-foreground",
  },
  ad_domain_updated: {
    label: "AD Domain Updated",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  ad_domain_cleared: {
    label: "AD Domain Cleared",
    icon: AlertCircle,
    color: "bg-muted text-muted-foreground",
  },
  section_access_translated: {
    label: "Section Access Translated",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  pbix_postprocess_enqueued: {
    label: "PBIX Postprocess Enqueued",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  pbix_postprocess_claimed: {
    label: "PBIX Postprocess Claimed",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  pbix_postprocess_completed: {
    label: "PBIX Postprocess Completed",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  pbix_postprocess_failed: {
    label: "PBIX Postprocess Failed",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  visual_baseline_uploaded: {
    label: "Visual Baseline Uploaded",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  visual_baseline_cleared: {
    label: "Visual Baseline Cleared",
    icon: AlertCircle,
    color: "bg-muted text-muted-foreground",
  },
  visual_fidelity_enqueued: {
    label: "Visual Fidelity Enqueued",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  visual_fidelity_claimed: {
    label: "Visual Fidelity Claimed",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  visual_fidelity_completed: {
    label: "Visual Fidelity Completed",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  visual_fidelity_failed: {
    label: "Visual Fidelity Failed",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  visual_fidelity_threshold_updated: {
    label: "Visual Fidelity Threshold Updated",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  conversion_requeued: {
    label: "Conversion Requeued",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  conversion_requeue_evaluated: {
    label: "Conversion Requeue Evaluated",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  migration_forward_only_approved: {
    label: "Migration Forward-Only Approved",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  blob_encrypted: {
    label: "Blob Encrypted",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  blob_decrypt_failed: {
    label: "Blob Decrypt Failed",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  blob_backfill_encrypted: {
    label: "Blob Backfill Encrypted",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  kek_rotation_started: {
    label: "KEK Rotation Started",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  kek_rotation_progress: {
    label: "KEK Rotation Progress",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  kek_rotation_completed: {
    label: "KEK Rotation Completed",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  kek_rotation_failed: {
    label: "KEK Rotation Failed",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  secret_rotated: {
    label: "Secret Rotated",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  ai_outbound_blocked: {
    label: "AI Outbound Blocked (PHI)",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  ai_outbound_redacted: {
    label: "AI Outbound Redacted (PHI)",
    icon: CheckCircle2,
    color: "bg-chart-3/10 text-chart-3",
  },
  ai_outbound_consented: {
    label: "AI Outbound Consented (PHI)",
    icon: AlertCircle,
    color: "bg-chart-3/10 text-chart-3",
  },
  phi_outbound_policy_changed: {
    label: "PHI Policy Changed",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  conversion_submitted: {
    label: "Conversion Submitted",
    icon: CheckCircle2,
    color: "bg-chart-2/10 text-chart-2",
  },
  conversion_reviewed: {
    label: "Conversion Reviewed",
    icon: CheckCircle2,
    color: "bg-chart-1/10 text-chart-1",
  },
  conversion_approved: {
    label: "Conversion Approved",
    icon: CheckCircle2,
    color: "bg-chart-3/10 text-chart-3",
  },
  conversion_rejected: {
    label: "Conversion Rejected",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  abac_scope_denied: {
    label: "ABAC Scope Denied",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
  user_scope_updated: {
    label: "User Scope Updated",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  lineage_emitted: {
    label: "Lineage Emitted",
    icon: CheckCircle2,
    color: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  },
  quota_exceeded: {
    label: "Quota exceeded",
    icon: AlertCircle,
    color: "bg-red-500/15 text-red-700 dark:text-red-400",
  },
  quota_set: {
    label: "Quota set",
    icon: CheckCircle2,
    color: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  },
  quota_cleared: {
    label: "Quota cleared",
    icon: CheckCircle2,
    color: "bg-muted text-muted-foreground",
  },
  chargeback_emitted: {
    label: "Chargeback emitted",
    icon: CheckCircle2,
    color: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  group_role_mapping_changed: {
    label: "Group → role mapping changed",
    icon: Shield,
    color: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  autopilot_advanced: {
    label: "Auto-pilot advanced",
    icon: Rocket,
    color: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  },
  autopilot_config_changed: {
    label: "Auto-pilot config changed",
    icon: Rocket,
    color: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  },
  lineage_dispatch_failed: {
    label: "Lineage Dispatch Failed",
    icon: AlertCircle,
    color: "bg-destructive/10 text-destructive",
  },
};

/**
 * Task #553 (drafts #380/#254) — an action value this build doesn't
 * recognize (newer server + older client, or catalog drift) must render as
 * a generic, humanized row instead of crashing the map callback and
 * blanking the entire compliance page. The raw value stays visible so
 * operators can still tell WHAT happened.
 */
function actionDisplayFor(action: unknown): ActionDisplay {
  const key = typeof action === "string" ? action : "";
  const known = key ? actionConfig[key] : undefined;
  if (known) return known;
  const label = key
    ? key
        .split(/[_\s]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
    : "Unknown Action";
  return { label, icon: Activity, color: "bg-muted text-muted-foreground" };
}

/** Task #553 — a malformed/missing timestamp renders as a dash, not a crash
 *  (nor as the epoch: `new Date(null)` is silently 1970). */
function formatTimestamp(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  try {
    const d = new Date(value as string | number | Date);
    if (Number.isNaN(d.getTime())) return "—";
    return format(d, "MMM d, yyyy HH:mm:ss");
  } catch {
    return "—";
  }
}

function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) {
    return value
      .map((v) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v)))
      .join(", ");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return entries
      .map(
        ([k, v]) => `${k}: ${v !== null && typeof v === "object" ? JSON.stringify(v) : String(v)}`
      )
      .join(", ");
  }
  return String(value);
}

export function AuditLogTable({ logs, isLoading }: AuditLogTableProps) {
  // Task #553 — tolerate an odd-shaped payload (error object, null, array
  // containing non-object entries) from the parent instead of crashing on
  // `.length`/`.map`/property access.
  const logList = Array.isArray(logs)
    ? logs.filter((l): l is AuditLog => l !== null && typeof l === "object")
    : [];
  if (isLoading) {
    return (
      <Card data-testid="audit-log-loading">
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (logList.length === 0) {
    return (
      <Card data-testid="audit-log-empty">
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
            <Activity className="h-8 w-8 text-muted-foreground" />
          </div>
          <h3 className="mb-1 text-lg font-semibold">No audit logs yet</h3>
          <p className="text-sm text-muted-foreground max-w-sm">
            Activity will be recorded here as you use the platform
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Audit Trail</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <ScrollArea className="h-[500px]">
          <Table>
            <TableHeader className="sticky top-0 bg-card z-10">
              <TableRow>
                <TableHead className="w-[180px]">Timestamp</TableHead>
                <TableHead className="w-[180px]">Action</TableHead>
                <TableHead>Details</TableHead>
                <TableHead className="w-[150px]">IP Address</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logList.map((log) => {
                const action = actionDisplayFor(log.action);
                const ActionIcon = action.icon;
                const rawDetails = log.details as unknown;
                const details =
                  rawDetails && typeof rawDetails === "object" && !Array.isArray(rawDetails)
                    ? (rawDetails as Record<string, unknown>)
                    : null;

                return (
                  <TableRow key={log.id} data-testid={`audit-log-${log.id}`}>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatTimestamp(log.createdAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div
                          className={cn(
                            "flex h-7 w-7 items-center justify-center rounded-md",
                            action.color
                          )}
                        >
                          <ActionIcon className="h-4 w-4" />
                        </div>
                        <span className="text-sm font-medium">{action.label}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {details && (
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(details).map(([key, value]) => (
                            <Badge key={key} variant="outline" className="text-xs">
                              {key}: {formatAuditValue(value)}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground font-mono">
                      {log.ipAddress || "N/A"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
