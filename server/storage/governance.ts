import type {
  MigrationMetrics,
  InsertMigrationMetrics,
  RoiTracking,
  InsertRoiTracking,
  AdoptionAnalytics,
  InsertAdoptionAnalytics,
  ComplianceCertification,
  InsertComplianceCertification,
  RiskScore,
  InsertRiskScore,
  Communication,
  InsertCommunication,
  ChecklistItem,
  InsertChecklistItem,
  TrainingSchedule,
  InsertTrainingSchedule,
} from "@shared/schema";
import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { returnAll, takeTop } from "../db/sqlCompat";
import type { IStorage } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// Mapper helpers
// ─────────────────────────────────────────────────────────────────────────────

function jsonParse<T>(v: string | null | undefined): T | null {
  if (v === null || v === undefined) return null;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
}

function jsonStringify(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return JSON.stringify(v);
}

// ── migration_metrics ───────────────────────────────────────────────────────
function toMigrationMetrics(r: any): MigrationMetrics {
  return {
    id: r.id,
    date: r.date,
    totalDashboards: r.total_dashboards,
    completedDashboards: r.completed_dashboards,
    inProgressDashboards: r.in_progress_dashboards,
    pendingDashboards: r.pending_dashboards,
    failedDashboards: r.failed_dashboards,
    byDepartment: jsonParse(r.by_department),
    byWave: jsonParse(r.by_wave),
    byPriority: jsonParse(r.by_priority),
    riskSummary: jsonParse(r.risk_summary),
    createdAt: r.created_at,
  };
}

function fromMigrationMetrics(v: InsertMigrationMetrics): any {
  const o: any = {};
  if (v.date !== undefined) o.date = v.date;
  if (v.totalDashboards !== undefined) o.total_dashboards = v.totalDashboards;
  if (v.completedDashboards !== undefined) o.completed_dashboards = v.completedDashboards;
  if (v.inProgressDashboards !== undefined) o.in_progress_dashboards = v.inProgressDashboards;
  if (v.pendingDashboards !== undefined) o.pending_dashboards = v.pendingDashboards;
  if (v.failedDashboards !== undefined) o.failed_dashboards = v.failedDashboards;
  if ("byDepartment" in v) o.by_department = jsonStringify(v.byDepartment ?? null);
  if ("byWave" in v) o.by_wave = jsonStringify(v.byWave ?? null);
  if ("byPriority" in v) o.by_priority = jsonStringify(v.byPriority ?? null);
  if ("riskSummary" in v) o.risk_summary = jsonStringify(v.riskSummary ?? null);
  return o;
}

// ── roi_tracking ────────────────────────────────────────────────────────────
function toRoiTracking(r: any): RoiTracking {
  return {
    id: r.id,
    jobId: r.job_id,
    type: r.type,
    description: r.description,
    qlikCost: r.qlik_cost,
    powerbiCost: r.powerbi_cost,
    estimatedHoursSaved: r.estimated_hours_saved,
    actualHoursSaved: r.actual_hours_saved,
    conversionTimeMinutes: r.conversion_time_minutes,
    manualEffortMinutes: r.manual_effort_minutes,
    notes: r.notes,
    recordedAt: r.recorded_at,
  };
}

function fromRoiTracking(v: Partial<RoiTracking> | InsertRoiTracking): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("type" in v) o.type = v.type;
  if ("description" in v) o.description = v.description ?? null;
  if ("qlikCost" in v) o.qlik_cost = v.qlikCost ?? null;
  if ("powerbiCost" in v) o.powerbi_cost = v.powerbiCost ?? null;
  if ("estimatedHoursSaved" in v) o.estimated_hours_saved = v.estimatedHoursSaved ?? null;
  if ("actualHoursSaved" in v) o.actual_hours_saved = v.actualHoursSaved ?? null;
  if ("conversionTimeMinutes" in v) o.conversion_time_minutes = v.conversionTimeMinutes ?? null;
  if ("manualEffortMinutes" in v) o.manual_effort_minutes = v.manualEffortMinutes ?? null;
  if ("notes" in v) o.notes = v.notes ?? null;
  return o;
}

// ── adoption_analytics ──────────────────────────────────────────────────────
function toAdoptionAnalytics(r: any): AdoptionAnalytics {
  return {
    id: r.id,
    jobId: r.job_id,
    dashboardName: r.dashboard_name,
    department: r.department,
    qlikViewCount: r.qlik_view_count,
    powerbiViewCount: r.powerbi_view_count,
    qlikLastAccessed: r.qlik_last_accessed,
    powerbiLastAccessed: r.powerbi_last_accessed,
    uniqueUsers: r.unique_users,
    adoptionRate: r.adoption_rate,
    trainingCompleted: r.training_completed,
    trainingNeeded: r.training_needed,
    notes: r.notes,
    updatedAt: r.updated_at,
  };
}

function fromAdoptionAnalytics(v: Partial<AdoptionAnalytics> | InsertAdoptionAnalytics): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("dashboardName" in v) o.dashboard_name = v.dashboardName;
  if ("department" in v) o.department = v.department ?? null;
  if ("qlikViewCount" in v) o.qlik_view_count = v.qlikViewCount ?? null;
  if ("powerbiViewCount" in v) o.powerbi_view_count = v.powerbiViewCount ?? null;
  if ("qlikLastAccessed" in v) o.qlik_last_accessed = v.qlikLastAccessed ?? null;
  if ("powerbiLastAccessed" in v) o.powerbi_last_accessed = v.powerbiLastAccessed ?? null;
  if ("uniqueUsers" in v) o.unique_users = v.uniqueUsers ?? null;
  if ("adoptionRate" in v) o.adoption_rate = v.adoptionRate ?? null;
  if ("trainingCompleted" in v) o.training_completed = v.trainingCompleted ?? null;
  if ("trainingNeeded" in v) o.training_needed = v.trainingNeeded ?? null;
  if ("notes" in v) o.notes = v.notes ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── compliance_certifications ───────────────────────────────────────────────
function toComplianceCertification(r: any): ComplianceCertification {
  return {
    id: r.id,
    jobId: r.job_id,
    phaseId: r.phase_id,
    certificationType: r.certification_type,
    name: r.name,
    description: r.description,
    status: r.status,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    expiresAt: r.expires_at,
    documentPath: r.document_path,
    auditFindings: jsonParse(r.audit_findings),
    // The MSSQL schema renamed `compliance_controls` → `hipaa_controls`.
    complianceControls: jsonParse(r.hipaa_controls),
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromComplianceCertification(
  v: Partial<ComplianceCertification> | InsertComplianceCertification,
): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("phaseId" in v) o.phase_id = v.phaseId ?? null;
  if ("certificationType" in v) o.certification_type = v.certificationType;
  if ("name" in v) o.name = v.name;
  if ("description" in v) o.description = v.description ?? null;
  if ("status" in v) o.status = v.status;
  if ("reviewedBy" in v) o.reviewed_by = v.reviewedBy ?? null;
  if ("reviewedAt" in v) o.reviewed_at = v.reviewedAt ?? null;
  if ("approvedBy" in v) o.approved_by = v.approvedBy ?? null;
  if ("approvedAt" in v) o.approved_at = v.approvedAt ?? null;
  if ("expiresAt" in v) o.expires_at = v.expiresAt ?? null;
  if ("documentPath" in v) o.document_path = v.documentPath ?? null;
  if ("auditFindings" in v) o.audit_findings = jsonStringify(v.auditFindings ?? null);
  if ("complianceControls" in v) o.hipaa_controls = jsonStringify(v.complianceControls ?? null);
  if ("notes" in v) o.notes = v.notes ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── risk_scores ─────────────────────────────────────────────────────────────
function toRiskScore(r: any): RiskScore {
  return {
    id: r.id,
    jobId: r.job_id,
    overallScore: r.overall_score,
    riskLevel: r.risk_level,
    complexityScore: r.complexity_score,
    dependencyScore: r.dependency_score,
    securityScore: r.security_score,
    dataVolumeScore: r.data_volume_score,
    expressionScore: r.expression_score,
    unconvertedExpressions: r.unconverted_expressions,
    customVisuals: r.custom_visuals,
    criticalDependencies: r.critical_dependencies,
    riskFactors: jsonParse(r.risk_factors),
    mitigationSteps: jsonParse(r.mitigation_steps),
    lastCalculatedAt: r.last_calculated_at,
    createdAt: r.created_at,
  };
}

function fromRiskScore(v: Partial<RiskScore> | InsertRiskScore): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("overallScore" in v) o.overall_score = v.overallScore;
  if ("riskLevel" in v) o.risk_level = v.riskLevel;
  if ("complexityScore" in v) o.complexity_score = v.complexityScore ?? null;
  if ("dependencyScore" in v) o.dependency_score = v.dependencyScore ?? null;
  if ("securityScore" in v) o.security_score = v.securityScore ?? null;
  if ("dataVolumeScore" in v) o.data_volume_score = v.dataVolumeScore ?? null;
  if ("expressionScore" in v) o.expression_score = v.expressionScore ?? null;
  if ("unconvertedExpressions" in v) o.unconverted_expressions = v.unconvertedExpressions ?? null;
  if ("customVisuals" in v) o.custom_visuals = v.customVisuals ?? null;
  if ("criticalDependencies" in v) o.critical_dependencies = v.criticalDependencies ?? null;
  if ("riskFactors" in v) o.risk_factors = jsonStringify(v.riskFactors ?? null);
  if ("mitigationSteps" in v) o.mitigation_steps = jsonStringify(v.mitigationSteps ?? null);
  if ("lastCalculatedAt" in v) o.last_calculated_at = (v as any).lastCalculatedAt;
  return o;
}

// ── communications ──────────────────────────────────────────────────────────
function toCommunication(r: any): Communication {
  return {
    id: r.id,
    type: r.type,
    status: r.status,
    title: r.title,
    content: r.content,
    department: r.department,
    phaseId: r.phase_id,
    targetAudience: jsonParse<string[]>(r.target_audience),
    scheduledAt: r.scheduled_at,
    sentAt: r.sent_at,
    sentBy: r.sent_by,
    recipients: jsonParse(r.recipients),
    checklistItems: jsonParse(r.checklist_items),
    trainingDetails: jsonParse(r.training_details),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromCommunication(v: Partial<Communication> | InsertCommunication): any {
  const o: any = {};
  if ("type" in v) o.type = v.type;
  if ("status" in v) o.status = v.status;
  if ("title" in v) o.title = v.title;
  if ("content" in v) o.content = v.content ?? null;
  if ("department" in v) o.department = v.department ?? null;
  if ("phaseId" in v) o.phase_id = v.phaseId ?? null;
  if ("targetAudience" in v) o.target_audience = jsonStringify(v.targetAudience ?? null);
  if ("scheduledAt" in v) o.scheduled_at = v.scheduledAt ?? null;
  if ("sentAt" in v) o.sent_at = v.sentAt ?? null;
  if ("sentBy" in v) o.sent_by = v.sentBy ?? null;
  if ("recipients" in v) o.recipients = jsonStringify(v.recipients ?? null);
  if ("checklistItems" in v) o.checklist_items = jsonStringify(v.checklistItems ?? null);
  if ("trainingDetails" in v) o.training_details = jsonStringify(v.trainingDetails ?? null);
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── checklist_items ─────────────────────────────────────────────────────────
function toChecklistItem(r: any): ChecklistItem {
  return {
    id: r.id,
    communicationId: r.communication_id,
    phaseId: r.phase_id,
    department: r.department,
    title: r.title,
    description: r.description,
    isCompleted: r.is_completed,
    completedBy: r.completed_by,
    completedAt: r.completed_at,
    dueDate: r.due_date,
    assignedTo: r.assigned_to,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

function fromChecklistItem(v: Partial<ChecklistItem> | InsertChecklistItem): any {
  const o: any = {};
  if ("communicationId" in v) o.communication_id = v.communicationId ?? null;
  if ("phaseId" in v) o.phase_id = v.phaseId ?? null;
  if ("department" in v) o.department = v.department ?? null;
  if ("title" in v) o.title = v.title;
  if ("description" in v) o.description = v.description ?? null;
  if ("isCompleted" in v) o.is_completed = v.isCompleted ?? null;
  if ("completedBy" in v) o.completed_by = v.completedBy ?? null;
  if ("completedAt" in v) o.completed_at = v.completedAt ?? null;
  if ("dueDate" in v) o.due_date = v.dueDate ?? null;
  if ("assignedTo" in v) o.assigned_to = v.assignedTo ?? null;
  if ("sortOrder" in v) o.sort_order = v.sortOrder ?? null;
  return o;
}

// ── training_schedules ──────────────────────────────────────────────────────
function toTrainingSchedule(r: any): TrainingSchedule {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    department: r.department,
    phaseId: r.phase_id,
    instructor: r.instructor,
    location: r.location,
    isVirtual: r.is_virtual,
    meetingLink: r.meeting_link,
    scheduledAt: r.scheduled_at,
    durationMinutes: r.duration_minutes,
    status: r.status,
    maxAttendees: r.max_attendees,
    registeredAttendees: r.registered_attendees,
    attendees: jsonParse(r.attendees),
    materials: jsonParse(r.materials),
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromTrainingSchedule(v: Partial<TrainingSchedule> | InsertTrainingSchedule): any {
  const o: any = {};
  if ("title" in v) o.title = v.title;
  if ("description" in v) o.description = v.description ?? null;
  if ("department" in v) o.department = v.department ?? null;
  if ("phaseId" in v) o.phase_id = v.phaseId ?? null;
  if ("instructor" in v) o.instructor = v.instructor ?? null;
  if ("location" in v) o.location = v.location ?? null;
  if ("isVirtual" in v) o.is_virtual = v.isVirtual ?? null;
  if ("meetingLink" in v) o.meeting_link = v.meetingLink ?? null;
  if ("scheduledAt" in v) o.scheduled_at = (v as any).scheduledAt;
  if ("durationMinutes" in v) o.duration_minutes = v.durationMinutes ?? null;
  if ("status" in v) o.status = v.status;
  if ("maxAttendees" in v) o.max_attendees = v.maxAttendees ?? null;
  if ("registeredAttendees" in v) o.registered_attendees = v.registeredAttendees ?? null;
  if ("attendees" in v) o.attendees = jsonStringify(v.attendees ?? null);
  if ("materials" in v) o.materials = jsonStringify(v.materials ?? null);
  if ("notes" in v) o.notes = v.notes ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ─────────────────────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────────────────────

export function createGovernanceMethods(db: AppDatabase, getStorage: () => IStorage) {
  return {
    async getMigrationMetrics(): Promise<MigrationMetrics[]> {
      const rows = await db
        .selectFrom("migration_metrics")
        .selectAll()
        .orderBy("date", "desc")
        .execute();
      return rows.map(toMigrationMetrics);
    },

    async getLatestMigrationMetrics(): Promise<MigrationMetrics | undefined> {
      const row = await db
        .selectFrom("migration_metrics")
        .selectAll()
        .orderBy("date", "desc")
        .$call((q) => takeTop(q, 1))
        .executeTakeFirst();
      return row ? toMigrationMetrics(row) : undefined;
    },

    async createMigrationMetrics(metrics: InsertMigrationMetrics): Promise<MigrationMetrics> {
      const created = await db
        .insertInto("migration_metrics")
        .values(fromMigrationMetrics(metrics))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toMigrationMetrics(created);
    },

    async calculateMigrationMetrics(): Promise<MigrationMetrics> {
      const statusRes = await sql<{
        total: number;
        completed: number;
        in_progress: number;
        pending: number;
        failed: number;
      }>`
        SELECT
          COUNT(*) AS total,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed,
          COUNT(CASE WHEN status IN ('parsing','converting','generating') THEN 1 END) AS in_progress,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
          COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed
        FROM conversion_jobs
      `.execute(db);
      const statusCounts = statusRes.rows[0] ?? {
        total: 0,
        completed: 0,
        in_progress: 0,
        pending: 0,
        failed: 0,
      };

      const deptRes = await sql<{
        department: string;
        total: number;
        completed: number;
        pending: number;
        failed: number;
      }>`
        SELECT
          COALESCE(department, 'Unassigned') AS department,
          COUNT(*) AS total,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
          COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed
        FROM conversion_jobs
        GROUP BY COALESCE(department, 'Unassigned')
      `.execute(db);

      const byDepartment: Record<
        string,
        { total: number; completed: number; pending: number; failed: number }
      > = {};
      for (const d of deptRes.rows) {
        byDepartment[d.department] = {
          total: Number(d.total),
          completed: Number(d.completed),
          pending: Number(d.pending),
          failed: Number(d.failed),
        };
      }

      const prioRes = await sql<{ priority: string; total: number; completed: number }>`
        SELECT
          COALESCE(priority, 'normal') AS priority,
          COUNT(*) AS total,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed
        FROM conversion_jobs
        GROUP BY COALESCE(priority, 'normal')
      `.execute(db);

      const byPriority: Record<string, { total: number; completed: number }> = {};
      for (const p of prioRes.rows) {
        byPriority[p.priority] = {
          total: Number(p.total),
          completed: Number(p.completed),
        };
      }

      const phases = await db
        .selectFrom("migration_phases")
        .select(["name", "status"])
        .execute();

      const metricsData: InsertMigrationMetrics = {
        date: new Date(),
        totalDashboards: Number(statusCounts.total),
        completedDashboards: Number(statusCounts.completed),
        inProgressDashboards: Number(statusCounts.in_progress),
        pendingDashboards: Number(statusCounts.pending),
        failedDashboards: Number(statusCounts.failed),
        byDepartment,
        byWave: phases.reduce((acc, p) => {
          acc[p.name] = { status: p.status };
          return acc;
        }, {} as Record<string, { status: string }>),
        byPriority,
        riskSummary: {},
      };

      const s = getStorage();
      return s.createMigrationMetrics(metricsData);
    },

    async getRoiTracking(): Promise<RoiTracking[]> {
      const rows = await db
        .selectFrom("roi_tracking")
        .selectAll()
        .orderBy("recorded_at", "desc")
        .execute();
      return rows.map(toRoiTracking);
    },

    async getRoiTrackingByJob(jobId: string): Promise<RoiTracking[]> {
      const rows = await db
        .selectFrom("roi_tracking")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("recorded_at", "desc")
        .execute();
      return rows.map(toRoiTracking);
    },

    async createRoiTracking(roi: InsertRoiTracking): Promise<RoiTracking> {
      const created = await db
        .insertInto("roi_tracking")
        .values(fromRoiTracking(roi))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toRoiTracking(created);
    },

    async updateRoiTracking(
      id: string,
      updates: Partial<RoiTracking>,
    ): Promise<RoiTracking | undefined> {
      const updated = await db
        .updateTable("roi_tracking")
        .set(fromRoiTracking(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toRoiTracking(updated) : undefined;
    },

    async deleteRoiTracking(id: string): Promise<boolean> {
      const r = await db.deleteFrom("roi_tracking").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getRoiSummary(): Promise<{
      totalHoursSaved: number;
      totalCostSavings: number;
      avgConversionTime: number;
      totalJobs: number;
    }> {
      const res = await sql<{
        total_hours_saved: number;
        total_cost_savings: number;
        avg_conversion_time: number;
        total_jobs: number;
      }>`
        SELECT
          COALESCE(SUM(COALESCE(actual_hours_saved, estimated_hours_saved, 0)), 0) AS total_hours_saved,
          COALESCE(SUM(COALESCE(qlik_cost, 0) - COALESCE(powerbi_cost, 0)), 0) AS total_cost_savings,
          COALESCE(AVG(CAST(COALESCE(conversion_time_minutes, 0) AS FLOAT)), 0) AS avg_conversion_time,
          COUNT(*) AS total_jobs
        FROM roi_tracking
      `.execute(db);
      const row = res.rows[0];
      return {
        totalHoursSaved: Number(row?.total_hours_saved ?? 0),
        totalCostSavings: Number(row?.total_cost_savings ?? 0),
        avgConversionTime: Number(row?.avg_conversion_time ?? 0),
        totalJobs: Number(row?.total_jobs ?? 0),
      };
    },

    async getAdoptionAnalytics(): Promise<AdoptionAnalytics[]> {
      const rows = await db
        .selectFrom("adoption_analytics")
        .selectAll()
        .orderBy("updated_at", "desc")
        .execute();
      return rows.map(toAdoptionAnalytics);
    },

    async getAdoptionAnalyticsByJob(jobId: string): Promise<AdoptionAnalytics | undefined> {
      const row = await db
        .selectFrom("adoption_analytics")
        .selectAll()
        .where("job_id", "=", jobId)
        .executeTakeFirst();
      return row ? toAdoptionAnalytics(row) : undefined;
    },

    async createAdoptionAnalytics(
      analytics: InsertAdoptionAnalytics,
    ): Promise<AdoptionAnalytics> {
      const created = await db
        .insertInto("adoption_analytics")
        .values(fromAdoptionAnalytics(analytics))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toAdoptionAnalytics(created);
    },

    async updateAdoptionAnalytics(
      id: string,
      updates: Partial<AdoptionAnalytics>,
    ): Promise<AdoptionAnalytics | undefined> {
      const set = { ...fromAdoptionAnalytics(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("adoption_analytics")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toAdoptionAnalytics(updated) : undefined;
    },

    async deleteAdoptionAnalytics(id: string): Promise<boolean> {
      const r = await db.deleteFrom("adoption_analytics").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getAdoptionSummary(): Promise<{
      totalDashboards: number;
      avgAdoptionRate: number;
      lowAdoptionCount: number;
      trainingNeeded: number;
    }> {
      const res = await sql<{
        total_dashboards: number;
        avg_adoption_rate: number;
        low_adoption_count: number;
        training_needed: number;
      }>`
        SELECT
          COUNT(*) AS total_dashboards,
          COALESCE(AVG(CAST(COALESCE(adoption_rate, 0) AS FLOAT)), 0) AS avg_adoption_rate,
          COUNT(CASE WHEN COALESCE(adoption_rate, 0) < 30 THEN 1 END) AS low_adoption_count,
          COALESCE(SUM(COALESCE(training_needed, 0)), 0) AS training_needed
        FROM adoption_analytics
      `.execute(db);
      const row = res.rows[0];
      return {
        totalDashboards: Number(row?.total_dashboards ?? 0),
        avgAdoptionRate: Number(row?.avg_adoption_rate ?? 0),
        lowAdoptionCount: Number(row?.low_adoption_count ?? 0),
        trainingNeeded: Number(row?.training_needed ?? 0),
      };
    },

    async getComplianceCertifications(): Promise<ComplianceCertification[]> {
      const rows = await db
        .selectFrom("compliance_certifications")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toComplianceCertification);
    },

    async getComplianceCertification(
      id: string,
    ): Promise<ComplianceCertification | undefined> {
      const row = await db
        .selectFrom("compliance_certifications")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toComplianceCertification(row) : undefined;
    },

    async createComplianceCertification(
      cert: InsertComplianceCertification,
    ): Promise<ComplianceCertification> {
      const created = await db
        .insertInto("compliance_certifications")
        .values(fromComplianceCertification(cert))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toComplianceCertification(created);
    },

    async updateComplianceCertification(
      id: string,
      updates: Partial<ComplianceCertification>,
    ): Promise<ComplianceCertification | undefined> {
      const set = {
        ...fromComplianceCertification(updates),
        updated_at: new Date(),
      };
      const updated = await db
        .updateTable("compliance_certifications")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toComplianceCertification(updated) : undefined;
    },

    async deleteComplianceCertification(id: string): Promise<boolean> {
      const r = await db.deleteFrom("compliance_certifications").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getRiskScores(): Promise<RiskScore[]> {
      const rows = await db
        .selectFrom("risk_scores")
        .selectAll()
        .orderBy("overall_score", "desc")
        .execute();
      return rows.map(toRiskScore);
    },

    async getRiskScoreByJob(jobId: string): Promise<RiskScore | undefined> {
      const row = await db
        .selectFrom("risk_scores")
        .selectAll()
        .where("job_id", "=", jobId)
        .executeTakeFirst();
      return row ? toRiskScore(row) : undefined;
    },

    async createRiskScore(score: InsertRiskScore): Promise<RiskScore> {
      const created = await db
        .insertInto("risk_scores")
        .values(fromRiskScore(score))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toRiskScore(created);
    },

    async updateRiskScore(
      id: string,
      updates: Partial<RiskScore>,
    ): Promise<RiskScore | undefined> {
      const set = { ...fromRiskScore(updates), last_calculated_at: new Date() };
      const updated = await db
        .updateTable("risk_scores")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toRiskScore(updated) : undefined;
    },

    async deleteRiskScore(id: string): Promise<boolean> {
      const r = await db.deleteFrom("risk_scores").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async calculateRiskScore(jobId: string): Promise<RiskScore> {
      const s = getStorage();
      const job = await s.getConversionJob(jobId);
      if (!job) throw new Error("Job not found");

      const deps = await s.getDependenciesByJob(jobId);
      const expressionRows = await db
        .selectFrom("validation_rules")
        .select(db.fn.countAll<number>().as("count"))
        .where("job_id", "=", jobId)
        .execute();
      const expressionCount = Number(expressionRows[0]?.count ?? 0);

      const complexityScore = Math.min(
        100,
        (job.fieldCount || 0) * 2 + (job.recordCount || 0) / 10000,
      );
      const dependencyScore = Math.min(100, deps.length * 15);
      const securityScore =
        job.category === "regulatory" ? 80 : job.priority === "critical" ? 60 : 30;
      const dataVolumeScore = Math.min(100, ((job.recordCount || 0) / 50000) * 100);
      const expressionScore = Math.min(100, expressionCount * 10);

      const overallScore = Math.round(
        (complexityScore + dependencyScore + securityScore + dataVolumeScore + expressionScore) / 5,
      );

      let riskLevel: "critical" | "high" | "medium" | "low" | "minimal";
      if (overallScore >= 80) riskLevel = "critical";
      else if (overallScore >= 60) riskLevel = "high";
      else if (overallScore >= 40) riskLevel = "medium";
      else if (overallScore >= 20) riskLevel = "low";
      else riskLevel = "minimal";

      const existing = await s.getRiskScoreByJob(jobId);
      if (existing) {
        return (await s.updateRiskScore(existing.id, {
          overallScore,
          riskLevel,
          complexityScore: Math.round(complexityScore),
          dependencyScore: Math.round(dependencyScore),
          securityScore: Math.round(securityScore),
          dataVolumeScore: Math.round(dataVolumeScore),
          expressionScore: Math.round(expressionScore),
          criticalDependencies: deps.length,
        }))!;
      }

      return s.createRiskScore({
        jobId,
        overallScore,
        riskLevel,
        complexityScore: Math.round(complexityScore),
        dependencyScore: Math.round(dependencyScore),
        securityScore: Math.round(securityScore),
        dataVolumeScore: Math.round(dataVolumeScore),
        expressionScore: Math.round(expressionScore),
        criticalDependencies: deps.length,
      });
    },

    async getCommunications(): Promise<Communication[]> {
      const rows = await db
        .selectFrom("communications")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toCommunication);
    },

    async getCommunication(id: string): Promise<Communication | undefined> {
      const row = await db
        .selectFrom("communications")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toCommunication(row) : undefined;
    },

    async createCommunication(comm: InsertCommunication): Promise<Communication> {
      const created = await db
        .insertInto("communications")
        .values(fromCommunication(comm))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toCommunication(created);
    },

    async updateCommunication(
      id: string,
      updates: Partial<Communication>,
    ): Promise<Communication | undefined> {
      const set = { ...fromCommunication(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("communications")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toCommunication(updated) : undefined;
    },

    async deleteCommunication(id: string): Promise<boolean> {
      const r = await db.deleteFrom("communications").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getChecklistItems(
      communicationId?: string,
      phaseId?: string,
      department?: string,
    ): Promise<ChecklistItem[]> {
      let q = db.selectFrom("checklist_items").selectAll();
      if (communicationId) q = q.where("communication_id", "=", communicationId);
      if (phaseId) q = q.where("phase_id", "=", phaseId);
      if (department) q = q.where("department", "=", department);
      const rows = await q.orderBy("sort_order", "asc").execute();
      return rows.map(toChecklistItem);
    },

    async createChecklistItem(item: InsertChecklistItem): Promise<ChecklistItem> {
      const created = await db
        .insertInto("checklist_items")
        .values(fromChecklistItem(item))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toChecklistItem(created);
    },

    async updateChecklistItem(
      id: string,
      updates: Partial<ChecklistItem>,
    ): Promise<ChecklistItem | undefined> {
      const updated = await db
        .updateTable("checklist_items")
        .set(fromChecklistItem(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toChecklistItem(updated) : undefined;
    },

    async deleteChecklistItem(id: string): Promise<boolean> {
      const r = await db.deleteFrom("checklist_items").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getTrainingSchedules(): Promise<TrainingSchedule[]> {
      const rows = await db
        .selectFrom("training_schedules")
        .selectAll()
        .orderBy("scheduled_at", "asc")
        .execute();
      return rows.map(toTrainingSchedule);
    },

    async getTrainingSchedule(id: string): Promise<TrainingSchedule | undefined> {
      const row = await db
        .selectFrom("training_schedules")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toTrainingSchedule(row) : undefined;
    },

    async createTrainingSchedule(
      schedule: InsertTrainingSchedule,
    ): Promise<TrainingSchedule> {
      const created = await db
        .insertInto("training_schedules")
        .values(fromTrainingSchedule(schedule))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toTrainingSchedule(created);
    },

    async updateTrainingSchedule(
      id: string,
      updates: Partial<TrainingSchedule>,
    ): Promise<TrainingSchedule | undefined> {
      const set = { ...fromTrainingSchedule(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("training_schedules")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toTrainingSchedule(updated) : undefined;
    },

    async deleteTrainingSchedule(id: string): Promise<boolean> {
      const r = await db.deleteFrom("training_schedules").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },
  };
}
