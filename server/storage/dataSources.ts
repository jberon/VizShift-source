import type {
  DataSource,
  InsertDataSource,
  Dependency,
  InsertDependency,
} from "@shared/schema";
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";

function toDataSource(r: any): DataSource {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    connectionString: r.connection_string,
    host: r.host,
    port: r.port,
    database: r.database,
    schema: r.schema,
    credentialStatus: r.credential_status,
    description: r.description,
    owner: r.owner,
    lastValidated: r.last_validated,
    isActive: r.is_active,
    metadata: r.metadata ? JSON.parse(r.metadata) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function dataSourceInsert(s: InsertDataSource): any {
  const out: any = {
    name: s.name,
    type: s.type,
  };
  if (s.connectionString !== undefined) out.connection_string = s.connectionString;
  if (s.host !== undefined) out.host = s.host;
  if (s.port !== undefined) out.port = s.port;
  if (s.database !== undefined) out.database = s.database;
  if (s.schema !== undefined) out.schema = s.schema;
  if (s.credentialStatus !== undefined) out.credential_status = s.credentialStatus;
  if (s.description !== undefined) out.description = s.description;
  if (s.owner !== undefined) out.owner = s.owner;
  if (s.lastValidated !== undefined) out.last_validated = s.lastValidated;
  if (s.isActive !== undefined) out.is_active = s.isActive;
  if (s.metadata !== undefined) {
    out.metadata =
      s.metadata === null ? null : JSON.stringify(s.metadata);
  }
  return out;
}

function dataSourceUpdate(updates: Partial<DataSource>): any {
  const out: any = {};
  if (updates.name !== undefined) out.name = updates.name;
  if (updates.type !== undefined) out.type = updates.type;
  if (updates.connectionString !== undefined) out.connection_string = updates.connectionString;
  if (updates.host !== undefined) out.host = updates.host;
  if (updates.port !== undefined) out.port = updates.port;
  if (updates.database !== undefined) out.database = updates.database;
  if (updates.schema !== undefined) out.schema = updates.schema;
  if (updates.credentialStatus !== undefined) out.credential_status = updates.credentialStatus;
  if (updates.description !== undefined) out.description = updates.description;
  if (updates.owner !== undefined) out.owner = updates.owner;
  if (updates.lastValidated !== undefined) out.last_validated = updates.lastValidated;
  if (updates.isActive !== undefined) out.is_active = updates.isActive;
  if (updates.metadata !== undefined) {
    out.metadata =
      updates.metadata === null ? null : JSON.stringify(updates.metadata);
  }
  return out;
}

function toDependency(r: any): Dependency {
  return {
    id: r.id,
    jobId: r.job_id,
    dataSourceId: r.data_source_id,
    usageType: r.usage_type,
    tableName: r.table_name,
    queryText: r.query_text,
    isRequired: r.is_required,
    createdAt: r.created_at,
  };
}

function dependencyInsert(d: InsertDependency): any {
  const out: any = {
    job_id: d.jobId,
    data_source_id: d.dataSourceId,
  };
  if (d.usageType !== undefined) out.usage_type = d.usageType;
  if (d.tableName !== undefined) out.table_name = d.tableName;
  if (d.queryText !== undefined) out.query_text = d.queryText;
  if (d.isRequired !== undefined) out.is_required = d.isRequired;
  return out;
}

export function createDataSourceMethods(db: AppDatabase) {
  return {
    async getDataSources(): Promise<DataSource[]> {
      const rows = await db
        .selectFrom("data_sources")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toDataSource);
    },

    async getDataSource(id: string): Promise<DataSource | undefined> {
      const row = await db
        .selectFrom("data_sources")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toDataSource(row) : undefined;
    },

    async createDataSource(source: InsertDataSource): Promise<DataSource> {
      const row = await db
        .insertInto("data_sources")
        .values(dataSourceInsert(source))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toDataSource(row);
    },

    async updateDataSource(id: string, updates: Partial<DataSource>): Promise<DataSource | undefined> {
      const row = await db
        .updateTable("data_sources")
        .set({ ...dataSourceUpdate(updates), updated_at: new Date() })
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toDataSource(row) : undefined;
    },

    async deleteDataSource(id: string): Promise<boolean> {
      const r = await db.deleteFrom("data_sources").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getDependencies(): Promise<Dependency[]> {
      const rows = await db
        .selectFrom("dependencies")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toDependency);
    },

    async getDependenciesByJob(jobId: string): Promise<Dependency[]> {
      const rows = await db
        .selectFrom("dependencies")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toDependency);
    },

    async getDependenciesBySource(sourceId: string): Promise<Dependency[]> {
      const rows = await db
        .selectFrom("dependencies")
        .selectAll()
        .where("data_source_id", "=", sourceId)
        .execute();
      return rows.map(toDependency);
    },

    async createDependency(dep: InsertDependency): Promise<Dependency> {
      const row = await db
        .insertInto("dependencies")
        .values(dependencyInsert(dep))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toDependency(row);
    },

    async deleteDependency(id: string): Promise<boolean> {
      const r = await db.deleteFrom("dependencies").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },
  };
}

