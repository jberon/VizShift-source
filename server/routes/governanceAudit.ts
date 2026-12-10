/**
 * Task #291 — tamper-evident audit trail for governance-record mutations.
 *
 * Single helper used by `analysis.ts`, `dataSources.ts`, and `governance.ts`
 * so every create/update/delete of a governance or analysis record (validation
 * rules, Section Access rules, RLS mappings, load scripts, transformations,
 * data lineage, visual mappings, themes, model analyses, optimization
 * recommendations, regression tests, test schedules, data sources,
 * dependencies, plus the project-tracking records — ROI tracking, adoption
 * analytics, compliance certifications, risk scores, communications, checklist
 * items, training schedules) lands in the SHA-256-chained audit log with actor
 * attribution.
 *
 * ATOMIC by design (Task #550, tightening the original Task #291
 * fail-closed ordering): `auditedGovernanceMutation` runs the storage
 * mutation AND its audit-chain append inside one database transaction via
 * `storage.runAuditedMutation`. A chain failure rolls the mutation back
 * (nothing to repudiate), and a mutation failure means no audit row is
 * written (the chain never describes a change that didn't commit). An
 * error propagates through `asyncHandler` to a 500 either way. HIPAA
 * accountability outranks availability here.
 */
import type { Request } from "express";
import { getClientInfo } from "./clientInfo";
import { storage, type IStorage } from "../storage";

/** Machine-readable governance record types carried in `details.recordType`. */
export type GovernanceRecordType =
  | "validation_rule"
  | "validation_run"
  | "section_access_rule"
  | "rls_mapping"
  | "load_script"
  | "script_transformation"
  | "data_lineage"
  | "visual_mapping"
  | "theme_definition"
  | "model_analysis"
  | "optimization_recommendation"
  | "regression_test"
  | "regression_test_run"
  | "test_schedule"
  | "data_source"
  | "dependency"
  | "migration_metrics"
  | "roi_tracking"
  | "adoption_analytics"
  | "compliance_certification"
  | "risk_score"
  | "communication"
  | "checklist_item"
  | "training_schedule"
  // Task #416: go-live readiness check acknowledgements. `readiness_ack`
  // / `readiness_unack` were once written as bare action strings that are
  // NOT in the audit_logs action CHECK constraint — every write blew up at
  // the DB layer. Readiness acks are governance records (stored, reviewed,
  // attested), so they ride `governance_record_updated` with
  // `details.op = "readiness_ack" | "readiness_unack"`.
  | "readiness_check_ack";

export type GovernanceAuditAction =
  | "governance_record_created"
  | "governance_record_updated"
  | "governance_record_deleted";

export type GovernanceAuditEntry = {
  action: GovernanceAuditAction;
  recordType: GovernanceRecordType;
  /** Primary record id; null for bulk operations (ids go in details). */
  recordId: string | null;
  /** Conversion job the record belongs to, when applicable. */
  jobId?: string | null;
  /** Small non-PHI extras (name, counts, bulk ids). Never file contents. */
  details?: Record<string, unknown>;
};

/**
 * Run a governance mutation and its audit row as ONE transaction.
 *
 * `mutate` receives a transaction-bound storage instance — every write it
 * makes through that instance joins the transaction. `entry(result)`
 * builds the audit entry from the mutation's own result (created ids,
 * affected counts); returning `null` skips the audit row, which is how
 * the established conventions survive unchanged:
 *
 *   - update/delete routes that 404 (`result == null` → no mutation, no
 *     audit, route answers 404);
 *   - bulk routes with 0 mutations (nothing persisted → no audit row).
 *
 * The mutation callback must not open its own transaction and must not
 * touch the module-level `storage` — only the instance it is handed.
 */
export async function auditedGovernanceMutation<T>(
  req: Request,
  mutate: (s: IStorage) => Promise<T>,
  entry: (result: T) => GovernanceAuditEntry | null,
): Promise<T> {
  const clientInfo = getClientInfo(req);
  return await storage.runAuditedMutation(mutate, (result) => {
    const e = entry(result);
    if (!e) return [];
    return [
      {
        jobId: e.jobId ?? null,
        action: e.action,
        details: {
          recordType: e.recordType,
          recordId: e.recordId,
          ...(e.details ?? {}),
        },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
        userId: clientInfo.userId,
        username: clientInfo.username,
      },
    ];
  });
}
