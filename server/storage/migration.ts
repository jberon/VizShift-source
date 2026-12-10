import type {
  MigrationPhase,
  InsertMigrationPhase,
  PhaseAssignment,
  InsertPhaseAssignment,
  IntegrationConnection,
  InsertIntegrationConnection,
  QlikApp,
  InsertQlikApp,
  PowerbiWorkspace,
  InsertPowerbiWorkspace,
  Deployment,
  InsertDeployment,
} from "@shared/schema";
import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";

type IntegrationType = "qlik_cloud" | "qlik_sense_enterprise" | "power_bi";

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

// ── migration_phases ────────────────────────────────────────────────────────
function toMigrationPhase(r: any): MigrationPhase {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    waveNumber: r.wave_number,
    status: r.status,
    targetStartDate: r.target_start_date,
    targetEndDate: r.target_end_date,
    actualStartDate: r.actual_start_date,
    actualEndDate: r.actual_end_date,
    owner: r.owner,
    stakeholders: jsonParse<string[]>(r.stakeholders),
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromMigrationPhase(v: Partial<MigrationPhase> | InsertMigrationPhase): any {
  const o: any = {};
  if ("name" in v) o.name = v.name;
  if ("description" in v) o.description = v.description ?? null;
  if ("waveNumber" in v) o.wave_number = v.waveNumber;
  if ("status" in v) o.status = v.status;
  if ("targetStartDate" in v) o.target_start_date = v.targetStartDate ?? null;
  if ("targetEndDate" in v) o.target_end_date = v.targetEndDate ?? null;
  if ("actualStartDate" in v) o.actual_start_date = v.actualStartDate ?? null;
  if ("actualEndDate" in v) o.actual_end_date = v.actualEndDate ?? null;
  if ("owner" in v) o.owner = v.owner ?? null;
  if ("stakeholders" in v) o.stakeholders = jsonStringify(v.stakeholders ?? null);
  if ("notes" in v) o.notes = v.notes ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── phase_assignments ───────────────────────────────────────────────────────
function toPhaseAssignment(r: any): PhaseAssignment {
  return {
    id: r.id,
    jobId: r.job_id,
    phaseId: r.phase_id,
    assignedAt: r.assigned_at,
    signoffStatus: r.signoff_status,
    signoffBy: r.signoff_by,
    signoffDate: r.signoff_date,
    signoffNotes: r.signoff_notes,
  };
}

function fromPhaseAssignment(v: Partial<PhaseAssignment> | InsertPhaseAssignment): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId;
  if ("phaseId" in v) o.phase_id = v.phaseId;
  if ("signoffStatus" in v) o.signoff_status = v.signoffStatus;
  if ("signoffBy" in v) o.signoff_by = v.signoffBy ?? null;
  if ("signoffDate" in v) o.signoff_date = v.signoffDate ?? null;
  if ("signoffNotes" in v) o.signoff_notes = v.signoffNotes ?? null;
  return o;
}

// ── integration_connections ─────────────────────────────────────────────────
function toIntegrationConnection(r: any): IntegrationConnection {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    status: r.status,
    qlikTenantUrl: r.qlik_tenant_url,
    qlikApiKey: r.qlik_api_key,
    powerbiTenantId: r.powerbi_tenant_id,
    powerbiClientId: r.powerbi_client_id,
    powerbiClientSecret: r.powerbi_client_secret,
    powerbiDefaultWorkspaceId: r.powerbi_default_workspace_id,
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    tokenExpiresAt: r.token_expires_at,
    lastConnectedAt: r.last_connected_at,
    lastError: r.last_error,
    metadata: jsonParse(r.metadata),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromIntegrationConnection(
  v: Partial<IntegrationConnection> | InsertIntegrationConnection,
): any {
  const o: any = {};
  if ("name" in v) o.name = v.name;
  if ("type" in v) o.type = v.type;
  if ("status" in v) o.status = v.status;
  if ("qlikTenantUrl" in v) o.qlik_tenant_url = v.qlikTenantUrl ?? null;
  if ("qlikApiKey" in v) o.qlik_api_key = v.qlikApiKey ?? null;
  if ("powerbiTenantId" in v) o.powerbi_tenant_id = v.powerbiTenantId ?? null;
  if ("powerbiClientId" in v) o.powerbi_client_id = v.powerbiClientId ?? null;
  if ("powerbiClientSecret" in v) o.powerbi_client_secret = v.powerbiClientSecret ?? null;
  if ("powerbiDefaultWorkspaceId" in v)
    o.powerbi_default_workspace_id = v.powerbiDefaultWorkspaceId ?? null;
  if ("accessToken" in v) o.access_token = v.accessToken ?? null;
  if ("refreshToken" in v) o.refresh_token = v.refreshToken ?? null;
  if ("tokenExpiresAt" in v) o.token_expires_at = v.tokenExpiresAt ?? null;
  if ("lastConnectedAt" in v) o.last_connected_at = v.lastConnectedAt ?? null;
  if ("lastError" in v) o.last_error = v.lastError ?? null;
  if ("metadata" in v) o.metadata = jsonStringify(v.metadata ?? null);
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── qlik_apps ───────────────────────────────────────────────────────────────
function toQlikApp(r: any): QlikApp {
  return {
    id: r.id,
    connectionId: r.connection_id,
    qlikAppId: r.qlik_app_id,
    name: r.name,
    description: r.description,
    owner: r.owner,
    lastReloadTime: r.last_reload_time,
    publishTime: r.publish_time,
    spaceId: r.space_id,
    spaceName: r.space_name,
    thumbnail: r.thumbnail,
    metadata: jsonParse(r.metadata),
    lastSyncedAt: r.last_synced_at,
  };
}

function fromQlikApp(v: InsertQlikApp): any {
  return {
    connection_id: v.connectionId,
    qlik_app_id: v.qlikAppId,
    name: v.name,
    description: v.description ?? null,
    owner: v.owner ?? null,
    last_reload_time: v.lastReloadTime ?? null,
    publish_time: v.publishTime ?? null,
    space_id: v.spaceId ?? null,
    space_name: v.spaceName ?? null,
    thumbnail: v.thumbnail ?? null,
    metadata: jsonStringify(v.metadata ?? null),
  };
}

// ── powerbi_workspaces ──────────────────────────────────────────────────────
function toPowerbiWorkspace(r: any): PowerbiWorkspace {
  return {
    id: r.id,
    connectionId: r.connection_id,
    workspaceId: r.workspace_id,
    name: r.name,
    type: r.type,
    isReadOnly: r.is_read_only,
    isOnDedicatedCapacity: r.is_on_dedicated_capacity,
    metadata: jsonParse(r.metadata),
    lastSyncedAt: r.last_synced_at,
  };
}

function fromPowerbiWorkspace(v: InsertPowerbiWorkspace): any {
  return {
    connection_id: v.connectionId,
    workspace_id: v.workspaceId,
    name: v.name,
    type: v.type ?? null,
    is_read_only: v.isReadOnly ?? null,
    is_on_dedicated_capacity: v.isOnDedicatedCapacity ?? null,
    metadata: jsonStringify(v.metadata ?? null),
  };
}

// ── deployments ─────────────────────────────────────────────────────────────
function toDeployment(r: any): Deployment {
  return {
    id: r.id,
    jobId: r.job_id,
    connectionId: r.connection_id,
    workspaceId: r.workspace_id,
    workspaceName: r.workspace_name,
    status: r.status,
    powerbiDatasetId: r.powerbi_dataset_id,
    powerbiReportId: r.powerbi_report_id,
    errorMessage: r.error_message,
    deployedAt: r.deployed_at,
    deployedBy: r.deployed_by,
    createdAt: r.created_at,
  };
}

function fromDeployment(v: Partial<Deployment> | InsertDeployment): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId;
  if ("connectionId" in v) o.connection_id = v.connectionId;
  if ("workspaceId" in v) o.workspace_id = v.workspaceId;
  if ("workspaceName" in v) o.workspace_name = v.workspaceName ?? null;
  if ("status" in v) o.status = v.status;
  if ("powerbiDatasetId" in v) o.powerbi_dataset_id = v.powerbiDatasetId ?? null;
  if ("powerbiReportId" in v) o.powerbi_report_id = v.powerbiReportId ?? null;
  if ("errorMessage" in v) o.error_message = v.errorMessage ?? null;
  if ("deployedAt" in v) o.deployed_at = v.deployedAt ?? null;
  if ("deployedBy" in v) o.deployed_by = v.deployedBy ?? null;
  return o;
}

// ─────────────────────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────────────────────

export function createMigrationMethods(db: AppDatabase) {
  return {
    async getMigrationPhases(): Promise<MigrationPhase[]> {
      const rows = await db
        .selectFrom("migration_phases")
        .selectAll()
        .orderBy("wave_number", "asc")
        .execute();
      return rows.map(toMigrationPhase);
    },

    async getMigrationPhase(id: string): Promise<MigrationPhase | undefined> {
      const row = await db
        .selectFrom("migration_phases")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toMigrationPhase(row) : undefined;
    },

    async createMigrationPhase(phase: InsertMigrationPhase): Promise<MigrationPhase> {
      const created = await db
        .insertInto("migration_phases")
        .values(fromMigrationPhase(phase))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toMigrationPhase(created);
    },

    async updateMigrationPhase(
      id: string,
      updates: Partial<MigrationPhase>,
    ): Promise<MigrationPhase | undefined> {
      const set = { ...fromMigrationPhase(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("migration_phases")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toMigrationPhase(updated) : undefined;
    },

    async deleteMigrationPhase(id: string): Promise<void> {
      // checklist_items.phase_id FK was demoted in MSSQL (converging cascade
      // path via communications) — explicitly cascade phase-linked rows first.
      await db.transaction().execute(async (trx) => {
        await trx.deleteFrom("checklist_items").where("phase_id", "=", id).execute();
        await trx.deleteFrom("migration_phases").where("id", "=", id).execute();
      });
    },

    async getPhaseAssignments(): Promise<PhaseAssignment[]> {
      const rows = await db.selectFrom("phase_assignments").selectAll().execute();
      return rows.map(toPhaseAssignment);
    },

    async getPhaseAssignmentsByPhase(phaseId: string): Promise<PhaseAssignment[]> {
      const rows = await db
        .selectFrom("phase_assignments")
        .selectAll()
        .where("phase_id", "=", phaseId)
        .execute();
      return rows.map(toPhaseAssignment);
    },

    async getPhaseAssignmentByJob(jobId: string): Promise<PhaseAssignment | undefined> {
      const row = await db
        .selectFrom("phase_assignments")
        .selectAll()
        .where("job_id", "=", jobId)
        .executeTakeFirst();
      return row ? toPhaseAssignment(row) : undefined;
    },

    async createPhaseAssignment(
      assignment: InsertPhaseAssignment,
    ): Promise<PhaseAssignment> {
      const created = await db
        .insertInto("phase_assignments")
        .values(fromPhaseAssignment(assignment))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toPhaseAssignment(created);
    },

    async updatePhaseAssignment(
      id: string,
      updates: Partial<PhaseAssignment>,
    ): Promise<PhaseAssignment | undefined> {
      const updated = await db
        .updateTable("phase_assignments")
        .set(fromPhaseAssignment(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toPhaseAssignment(updated) : undefined;
    },

    async deletePhaseAssignment(id: string): Promise<void> {
      await db.deleteFrom("phase_assignments").where("id", "=", id).execute();
    },

    async getIntegrationConnections(): Promise<IntegrationConnection[]> {
      const rows = await db
        .selectFrom("integration_connections")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toIntegrationConnection);
    },

    async getIntegrationConnection(
      id: string,
    ): Promise<IntegrationConnection | undefined> {
      const row = await db
        .selectFrom("integration_connections")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toIntegrationConnection(row) : undefined;
    },

    async getIntegrationConnectionByType(
      type: string,
    ): Promise<IntegrationConnection | undefined> {
      const row = await db
        .selectFrom("integration_connections")
        .selectAll()
        .where("type", "=", type as IntegrationType)
        .executeTakeFirst();
      return row ? toIntegrationConnection(row) : undefined;
    },

    async createIntegrationConnection(
      connection: InsertIntegrationConnection,
    ): Promise<IntegrationConnection> {
      const created = await db
        .insertInto("integration_connections")
        .values(fromIntegrationConnection(connection))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toIntegrationConnection(created);
    },

    async updateIntegrationConnection(
      id: string,
      updates: Partial<IntegrationConnection>,
    ): Promise<IntegrationConnection | undefined> {
      const set = { ...fromIntegrationConnection(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("integration_connections")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toIntegrationConnection(updated) : undefined;
    },

    async deleteIntegrationConnection(id: string): Promise<void> {
      // qlik_apps + powerbi_workspaces FKs were demoted in MSSQL — explicitly cascade.
      await db.transaction().execute(async (trx) => {
        await trx.deleteFrom("qlik_apps").where("connection_id", "=", id).execute();
        await trx
          .deleteFrom("powerbi_workspaces")
          .where("connection_id", "=", id)
          .execute();
        await trx
          .deleteFrom("integration_connections")
          .where("id", "=", id)
          .execute();
      });
    },

    async getQlikApps(connectionId: string): Promise<QlikApp[]> {
      const rows = await db
        .selectFrom("qlik_apps")
        .selectAll()
        .where("connection_id", "=", connectionId)
        .execute();
      return rows.map(toQlikApp);
    },

    async createQlikApp(app: InsertQlikApp): Promise<QlikApp> {
      const created = await db
        .insertInto("qlik_apps")
        .values(fromQlikApp(app))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toQlikApp(created);
    },

    async deleteQlikAppsByConnection(connectionId: string): Promise<void> {
      await db
        .deleteFrom("qlik_apps")
        .where("connection_id", "=", connectionId)
        .execute();
    },

    async getPowerbiWorkspaces(connectionId: string): Promise<PowerbiWorkspace[]> {
      const rows = await db
        .selectFrom("powerbi_workspaces")
        .selectAll()
        .where("connection_id", "=", connectionId)
        .execute();
      return rows.map(toPowerbiWorkspace);
    },

    async createPowerbiWorkspace(
      workspace: InsertPowerbiWorkspace,
    ): Promise<PowerbiWorkspace> {
      const created = await db
        .insertInto("powerbi_workspaces")
        .values(fromPowerbiWorkspace(workspace))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toPowerbiWorkspace(created);
    },

    async deletePowerbiWorkspacesByConnection(connectionId: string): Promise<void> {
      await db
        .deleteFrom("powerbi_workspaces")
        .where("connection_id", "=", connectionId)
        .execute();
    },

    async getDeployments(): Promise<Deployment[]> {
      const rows = await db
        .selectFrom("deployments")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toDeployment);
    },

    async getDeploymentsByJob(jobId: string): Promise<Deployment[]> {
      const rows = await db
        .selectFrom("deployments")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toDeployment);
    },

    async createDeployment(deployment: InsertDeployment): Promise<Deployment> {
      const created = await db
        .insertInto("deployments")
        .values(fromDeployment(deployment))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toDeployment(created);
    },

    async updateDeployment(
      id: string,
      updates: Partial<Deployment>,
    ): Promise<Deployment | undefined> {
      const updated = await db
        .updateTable("deployments")
        .set(fromDeployment(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toDeployment(updated) : undefined;
    },
  };
}

