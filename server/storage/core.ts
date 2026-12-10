import type {
  User,
  InsertUser,
  AuditLog,
  InsertAuditLog,
  DataMapping,
  InsertDataMapping,
  DashboardStats,
} from "@shared/schema";
import { sql, type Selectable } from "kysely";
import type { AppDatabase } from "../db";
import type { AuditLogsTable } from "@shared/schema.mssql";
import {
  executeTriggerSafeReturningOne,
  returnAll,
  pageOffsetLimit,
  takeTop,
  isSqlite,
  isMssql,
} from "../db/sqlCompat";
import { withOwnTransaction } from "./trxAware";
import {
  appendAuditLog,
  initChainVerifierState,
  feedChainRows,
  finalizeChainVerification,
  normalizeGuid,
  type AuditChainRow,
  type VerifyResult,
} from "../audit/chain";
import {
  decodePersistedAuditDetails,
  type AuditDetailsProvider,
} from "../audit/detailsCodec";

function parseAllowlist<T extends string>(raw: unknown): T[] | null {
  // NULL/missing column → unrestricted (admin-equivalent). This is the
  // documented backwards-compat contract for legacy rows.
  if (raw === undefined || raw === null || raw === "") return null;
  if (Array.isArray(raw)) return raw as T[];
  try {
    const parsed = JSON.parse(String(raw));
    // An explicit JSON `null` payload also means unrestricted (someone
    // serialized `null` instead of writing SQL NULL — same intent).
    if (parsed === null) return null;
    if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string") as T[];
    // Non-array, non-null JSON (string/object/number) is malformed —
    // fail CLOSED to deny-all rather than silently granting unrestricted
    // access. This matches the documented "fail-secure" posture.
    return [] as T[];
  } catch {
    // Malformed JSON in the allowlist column is a serious operational
    // signal (manual DB edit gone wrong, character-set corruption,
    // partial migration). Fail CLOSED to deny-all so the user can't
    // accidentally inherit unrestricted scope from a parse failure.
    return [] as T[];
  }
}

function toUser(r: any): User {
  return {
    id: r.id,
    username: r.username,
    password: r.password,
    role: r.role,
    email: r.email,
    department: r.department,
    departmentAllowlist: parseAllowlist<string>(r.department_allowlist),
    dataClassAllowlist: parseAllowlist<"deidentified" | "limited_dataset" | "phi">(
      r.data_class_allowlist,
    ),
    // Migration 0024 — durable admin override flag.
    scopeOverridden: r.scope_overridden === true || r.scope_overridden === 1,
    createdAt: r.created_at,
  };
}

type AuditLogProviderRow = Omit<Selectable<AuditLogsTable>, "details" | "created_at"> & {
  details: string | null;
  /** MSSQL returns DATETIME2 as Date; SQLite conversion normally does too,
   * while lower-level/test drivers may expose the stored ISO string. */
  created_at: Date | string | Selectable<AuditLogsTable>["created_at"];
};

function auditCreatedAt(value: AuditLogProviderRow["created_at"]): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function auditProvider(): AuditDetailsProvider {
  return isSqlite() ? "sqlite" : "mssql";
}

function toAuditLog(r: AuditLogProviderRow): AuditLog {
  const decoded = decodePersistedAuditDetails(r.details, {
    rowId: r.id,
    provider: auditProvider(),
  });
  return {
    id: r.id,
    jobId: r.job_id,
    action: r.action,
    details: decoded.value,
    ...(decoded.state === "corrupt" ? { detailsDiagnostic: decoded.diagnostic } : {}),
    ipAddress: r.ip_address,
    userAgent: r.user_agent,
    userId: r.user_id,
    username: r.username,
    prevHash: r.prev_hash,
    rowHash: r.row_hash,
    createdAt: auditCreatedAt(r.created_at),
  };
}

function toAuditChainRow(r: AuditLogProviderRow): AuditChainRow {
  const decoded = decodePersistedAuditDetails(r.details, {
    rowId: r.id,
    provider: auditProvider(),
  });
  return {
    // Canonical-GUID contract (see server/audit/chain.ts::normalizeGuid):
    // SQL Server reads UNIQUEIDENTIFIER back UPPERCASE, but the writer
    // hashed lowercase GUIDs — lowercase here or every row recomputes to
    // a different hash and the whole chain reads as broken.
    id: normalizeGuid(r.id)!,
    jobId: normalizeGuid(r.job_id),
    action: r.action,
    // Never substitute the public marker into hash verification. The
    // diagnostic tells the verifier that the original payload is unavailable.
    details: decoded.state === "corrupt" ? null : decoded.value,
    ...(decoded.state === "corrupt" ? { detailsDiagnostic: decoded.diagnostic } : {}),
    ipAddress: r.ip_address,
    userAgent: r.user_agent,
    userId: normalizeGuid(r.user_id),
    username: r.username,
    createdAt: auditCreatedAt(r.created_at),
    prevHash: r.prev_hash,
    rowHash: r.row_hash,
  };
}

function toDataMapping(r: any): DataMapping {
  return {
    id: r.id,
    jobId: r.job_id,
    sourceField: r.source_field,
    sourceType: r.source_type,
    targetField: r.target_field,
    targetType: r.target_type,
    transformation: r.transformation,
    warning: r.warning,
  };
}

function dataMappingInsert(m: InsertDataMapping): any {
  return {
    job_id: m.jobId,
    source_field: m.sourceField,
    source_type: m.sourceType,
    target_field: m.targetField,
    target_type: m.targetType,
    transformation: m.transformation ?? null,
    warning: m.warning ?? null,
  };
}

export function createCoreMethods(db: AppDatabase) {
  return {
    async getUser(id: string): Promise<User | undefined> {
      const row = await db.selectFrom("users").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? toUser(row) : undefined;
    },

    async getUserByUsername(username: string): Promise<User | undefined> {
      const row = await db.selectFrom("users").selectAll().where("username", "=", username).executeTakeFirst();
      return row ? toUser(row) : undefined;
    },

    async getUsers(): Promise<User[]> {
      const rows = await db.selectFrom("users").selectAll().execute();
      return rows.map(toUser);
    },

    async createUser(insertUser: InsertUser): Promise<User> {
      const row = await db
        .insertInto("users")
        .values({
          username: insertUser.username,
          password: insertUser.password,
          role: insertUser.role ?? "viewer",
          email: insertUser.email ?? null,
          department: insertUser.department ?? null,
          department_allowlist:
            insertUser.departmentAllowlist === undefined
              ? null
              : insertUser.departmentAllowlist === null
                ? null
                : JSON.stringify(insertUser.departmentAllowlist),
          data_class_allowlist:
            insertUser.dataClassAllowlist === undefined
              ? null
              : insertUser.dataClassAllowlist === null
                ? null
                : JSON.stringify(insertUser.dataClassAllowlist),
        })
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toUser(row);
    },

    /**
     * First-run bootstrap: atomically create the very first administrator,
     * but ONLY while the users table is empty. The check-and-insert run
     * inside one transaction guarded by an exclusive `sp_getapplock`, so
     * two concurrent /api/auth/bootstrap requests can never both succeed —
     * exactly one wins and the loser sees `null` (→ 409). This is what makes
     * the public bootstrap endpoint genuinely fail-closed; a plain
     * getUsers()+createUser() pair has a TOCTOU window that could mint two
     * initial admins. Returns the created admin, or `null` if any user
     * already existed by the time the lock was held.
     */
    async bootstrapFirstAdmin(insertUser: InsertUser): Promise<User | null> {
      return db.transaction().execute(async (trx) => {
        // sp_getapplock is SQL Server-only. SQLite needs no applock: the
        // single-writer connection plus this transaction make the
        // check-and-insert atomic — concurrent bootstraps serialize and
        // the loser sees the existing row (→ null → 409).
        if (isMssql()) {
          const lockResult = await sql<{ result: number }>`
            DECLARE @r INT;
            EXEC @r = sp_getapplock
              @Resource = 'bootstrap_first_admin',
              @LockMode = 'Exclusive',
              @LockOwner = 'Transaction',
              @LockTimeout = 15000;
            SELECT @r AS result;
          `.execute(trx);
          const code = lockResult.rows[0]?.result ?? -999;
          if (code < 0) {
            throw new Error(`bootstrap_first_admin sp_getapplock failed: code=${code}`);
          }
        }

        const existing = await trx
          .selectFrom("users")
          .select(sql<number>`1`.as("one"))
          .executeTakeFirst();
        if (existing) {
          return null;
        }

        const row = await trx
          .insertInto("users")
          .values({
            username: insertUser.username,
            password: insertUser.password,
            role: insertUser.role ?? "admin",
            email: insertUser.email ?? null,
            department: insertUser.department ?? null,
            department_allowlist: null,
            data_class_allowlist: null,
          })
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        return toUser(row);
      });
    },

    /**
     * Sprint #9: persist a role change. Used by the OIDC strategy on every
     * sign-in so removing a user from a privileged IdP group revokes
     * their elevated access on next login (as documented in docs/sso.md).
     */
    async updateUserRole(userId: string, role: "admin" | "analyst" | "viewer"): Promise<void> {
      await db.updateTable("users").set({ role }).where("id", "=", userId).execute();
    },

    /**
     * Task #77 — persist ABAC allowlists. Called by OIDC + SAML strategies
     * on every sign-in so adds/removes from the IdP department or
     * data-class group propagate on next login. `null` means "no
     * restriction" (admin-equivalent scope).
     */
    async updateUserScope(
      userId: string,
      scope: {
        departmentAllowlist?: string[] | null;
        dataClassAllowlist?: string[] | null;
        // Migration 0024 — when true, set the durable override flag so
        // the next SSO sign-in does NOT silently overwrite this edit.
        // Pass `false` to clear the override (re-enable SSO sync).
        // Omit (`undefined`) to leave the flag unchanged — used by the
        // OIDC/SAML strategies on every sign-in.
        markOverridden?: boolean;
        overriddenBy?: string | null;
      },
    ): Promise<void> {
      const set: Record<string, unknown> = {};
      if (scope.departmentAllowlist !== undefined) {
        set.department_allowlist =
          scope.departmentAllowlist === null ? null : JSON.stringify(scope.departmentAllowlist);
      }
      if (scope.dataClassAllowlist !== undefined) {
        set.data_class_allowlist =
          scope.dataClassAllowlist === null ? null : JSON.stringify(scope.dataClassAllowlist);
      }
      if (scope.markOverridden !== undefined) {
        set.scope_overridden = scope.markOverridden;
        set.scope_override_set_at = scope.markOverridden ? new Date() : null;
        set.scope_override_set_by = scope.markOverridden ? scope.overriddenBy ?? null : null;
      }
      if (Object.keys(set).length === 0) return;
      await db.updateTable("users").set(set).where("id", "=", userId).execute();
    },

    async getAuditLogs(opts?: {
      limit?: number;
      offset?: number;
      action?: string;
      createdBefore?: Date;
      // Task #251 — optional keyset (seek) cursor. When supplied, offset is
      // ignored and the query seeks past `(beforeCreatedAt, beforeId)` in the
      // same `(created_at, id)` DESC total order below.
      cursor?: { beforeCreatedAt: Date; beforeId: string };
    }): Promise<AuditLog[]> {
      let q = db.selectFrom("audit_logs").selectAll();
      if (opts?.action) {
        q = q.where("action", "=", opts.action as never);
      }
      if (opts?.createdBefore) {
        q = q.where("created_at", "<=", opts.createdBefore as never);
      }
      // Task #251 — keyset predicate. Mirrors verifyAuditChain's
      // (created_at, id) seek but DESC (newest-first) to match the default
      // audit ordering: rows strictly "older" than the cursor. `id` is the PK
      // so (created_at, id) is a total order — the seek never skips or
      // duplicates a row. audit_logs.created_at is DATETIME2(3), which
      // round-trips a JS Date at millisecond precision, so echoing the cursor
      // as an ISO string and re-parsing it is lossless.
      if (opts?.cursor) {
        const c = opts.cursor;
        q = q.where((eb) =>
          eb.or([
            eb("created_at", "<", c.beforeCreatedAt as never),
            eb.and([
              eb("created_at", "=", c.beforeCreatedAt as never),
              eb("id", "<", c.beforeId as never),
            ]),
          ]),
        );
      }
      // Deterministic total order: id DESC is the unique tiebreaker so equal
      // created_at rows never shuffle between pages (required for keyset, and
      // it makes offset paging stable too).
      q = q.orderBy("created_at", "desc").orderBy("id", "desc");
      if (opts?.cursor) {
        // Keyset path: row-cap only — offset paging is meaningless with a
        // seek (and OFFSET/FETCH can't combine with TOP on SQL Server).
        q = takeTop(q, opts.limit ?? 50);
      } else if (opts?.limit != null) {
        q = pageOffsetLimit(q, opts.offset ?? 0, opts.limit);
      }
      const rows = await q.execute();
      return rows.map(toAuditLog);
    },

    async getAuditLogsCount(): Promise<number> {
      const row = await db
        .selectFrom("audit_logs")
        .select(({ fn }) => [fn.countAll<number>().as("count")])
        .executeTakeFirst();
      return Number((row as any)?.count ?? 0);
    },

    /**
     * Sprint #9: insert into the tamper-evident chain. Locking + insert
     * happens inside `appendAuditLog` (sp_getapplock + INSERT inside a
     * transaction). We then re-SELECT the row by its row_hash so we can
     * return the canonical AuditLog row to the caller.
     */
    async createAuditLog(log: InsertAuditLog): Promise<AuditLog> {
      const rowHash = await appendAuditLog({
        jobId: log.jobId ?? null,
        action: log.action,
        details: log.details ?? null,
        ipAddress: log.ipAddress ?? null,
        userAgent: log.userAgent ?? null,
        userId: log.userId ?? null,
        username: log.username ?? null,
      });

      const row = await db
        .selectFrom("audit_logs")
        .selectAll()
        .where("row_hash", "=", rowHash)
        .executeTakeFirstOrThrow();
      return toAuditLog(row);
    },

    /**
     * Sprint #9 / Task #249: verify the tamper-evident chain (or a
     * date-bounded slice) with **bounded, constant memory** regardless of
     * how large `audit_logs` grows. We keyset-paginate in ordered chunks
     * (`created_at` asc, then `id` asc as a unique tiebreaker) and feed
     * each chunk into a running reducer, so we never materialize the whole
     * table. `id` is the PK, so `(created_at, id)` is a total order and the
     * keyset visits every row exactly once (no skips, no duplicates).
     *
     * Detection semantics are bit-identical to the original whole-array
     * `verifyChain` — the reducer IS what `verifyChain` now delegates to.
     * Operators run this from `GET /api/admin/audit/verify`, the shipped
     * anchor job, or nightly compliance reporting.
     */
    async verifyAuditChain(opts?: { since?: Date; until?: Date }): Promise<VerifyResult> {
      const chunkSize = Math.max(1, Number(process.env.AUDIT_VERIFY_CHUNK_SIZE) || 5000);
      const state = initChainVerifierState();
      let cursor: { createdAt: Date; id: string } | null = null;

      for (;;) {
        let q = db.selectFrom("audit_logs").selectAll();
        if (opts?.since) q = q.where("created_at", ">=", opts.since as never);
        if (opts?.until) q = q.where("created_at", "<=", opts.until as never);
        if (cursor) {
          const c = cursor;
          q = q.where((eb) =>
            eb.or([
              eb("created_at", ">", c.createdAt as never),
              eb.and([
                eb("created_at", "=", c.createdAt as never),
                eb("id", ">", c.id as never),
              ]),
            ]),
          );
        }
        // Bounded chunk via takeTop() — TOP(n) on SQL Server (never
        // `.limit()`, which tedious doesn't translate), LIMIT n on SQLite.
        const rows = await q
          .orderBy("created_at", "asc")
          .orderBy("id", "asc")
          .$call((qq) => takeTop(qq, chunkSize))
          .execute();
        if (rows.length === 0) break;

        feedChainRows(state, rows.map(toAuditChainRow));

        const last = rows[rows.length - 1]!;
        cursor = { createdAt: auditCreatedAt(last.created_at), id: last.id };
        if (rows.length < chunkSize) break;
      }

      return finalizeChainVerification(state);
    },

    async getDataMappings(jobId: string): Promise<DataMapping[]> {
      const rows = await db
        .selectFrom("data_mappings")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toDataMapping);
    },

    async createDataMapping(mapping: InsertDataMapping): Promise<DataMapping> {
      const row = await db
        .insertInto("data_mappings")
        .values(dataMappingInsert(mapping))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toDataMapping(row);
    },

    async createDataMappings(mappings: InsertDataMapping[]): Promise<DataMapping[]> {
      if (mappings.length === 0) return [];
      const rows = await db
        .insertInto("data_mappings")
        .values(mappings.map(dataMappingInsert))
        .$call(returnAll)
        .execute();
      return rows.map(toDataMapping);
    },

    /**
     * Task #553 (draft #23) — idempotent re-sync of a job's field mappings.
     * The mid-conversion mapping write happens long before the atomic
     * completion transaction, so a crash/requeue between them re-runs the
     * write; plain appends duplicated every mapping row on retry. Delete +
     * insert run in ONE transaction (joins the caller's via
     * withOwnTransaction — Kysely throws on nested `.transaction()`), so a
     * mid-write crash rolls back to the previous consistent set instead of
     * leaving half a replacement.
     *
     * `ownerWorkerId` adds the same lease guard as worker phase writes: if
     * the job's lease is no longer held by that worker (reaped + reclaimed,
     * admin-requeued), the method writes NOTHING and returns null so a
     * zombie attempt can't interleave rows with the new owner's.
     */
    async replaceDataMappingsForJob(
      jobId: string,
      mappings: InsertDataMapping[],
      opts?: { ownerWorkerId?: string; expectedGeneration?: number },
    ): Promise<DataMapping[] | null> {
      return withOwnTransaction(db, async (trx) => {
        if (opts?.ownerWorkerId || opts?.expectedGeneration !== undefined) {
          // TOCTOU guard: under SQL Server READ COMMITTED a plain SELECT's
          // shared lock releases at statement end — a reaper/admin could
          // reassign worker_id between an ownership check and the
          // delete+insert, letting a stale worker commit anyway. A
          // FROM-side UPDLOCK hint can't be expressed through Kysely
          // (`modifyEnd` appends AFTER the WHERE — invalid T-SQL), so
          // ownership is asserted with a same-value UPDATE instead: the
          // ownership test is atomic inside the statement's own predicate
          // and the exclusive row lock is held until COMMIT, so a
          // concurrent reassignment blocks behind this transaction. No
          // matched row (job gone or lease lost) → null, nothing written.
          // On single-writer sqlite the transaction serializes anyway.
          let owned = trx
            .updateTable("conversion_jobs")
            .set({ worker_id: opts?.ownerWorkerId ?? sql`worker_id` } as any)
            .where("id", "=", jobId);
          if (opts?.ownerWorkerId) {
            owned = owned.where("worker_id", "=", opts.ownerWorkerId);
          }
          if (opts?.expectedGeneration !== undefined) {
            owned = owned.where("attempt_generation", "=", opts.expectedGeneration);
          }
          const row = await executeTriggerSafeReturningOne(
            trx, "conversion_jobs", jobId, owned,
          );
          if (!row) return null;
        }
        await trx.deleteFrom("data_mappings").where("job_id", "=", jobId).execute();
        if (mappings.length === 0) return [];
        const rows = await trx
          .insertInto("data_mappings")
          .values(mappings.map(dataMappingInsert))
          .$call(returnAll)
          .execute();
        return rows.map(toDataMapping);
      });
    },

    async getDashboardStats(): Promise<DashboardStats> {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      // Task #251 — single-pass scalar/priority aggregation. Collapses the
      // seven separate COUNT/SUM/AVG scans that each walked conversion_jobs
      // once into ONE conditional-aggregate pass. The 7-day activity
      // breakdown stays a second query (different grain: date×status over a
      // bounded window vs. all-row scalars) and both run concurrently.
      //
      // Correctness invariants (must match the prior per-query semantics):
      //   • AVG(CASE ... END) has NO ELSE branch — an `ELSE 0` would fold
      //     non-completed rows into the average and skew it toward zero.
      //   • Every SUM/AVG is COALESCE'd because they return NULL over an
      //     empty table.
      //   • Only status = 'completed' counts toward completed/records/avg —
      //     'completed_unverified' is deliberately excluded, exactly as before.
      const [summaryResult, activityRows] = await Promise.all([
        sql<{
          total: number;
          completed: number;
          failed: number;
          pending: number;
          total_records: number;
          prio_critical: number;
          prio_high: number;
          prio_normal: number;
          prio_low: number;
          avg_time: number;
        }>`
          SELECT
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
            COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
            COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN status = 'completed' THEN record_count END), 0) AS total_records,
            COALESCE(SUM(CASE WHEN priority = 'critical' THEN 1 ELSE 0 END), 0) AS prio_critical,
            COALESCE(SUM(CASE WHEN priority = 'high' THEN 1 ELSE 0 END), 0) AS prio_high,
            COALESCE(SUM(CASE WHEN priority = 'normal' THEN 1 ELSE 0 END), 0) AS prio_normal,
            COALESCE(SUM(CASE WHEN priority = 'low' THEN 1 ELSE 0 END), 0) AS prio_low,
            COALESCE(AVG(CASE
              WHEN status = 'completed' AND completed_at IS NOT NULL
              THEN ${sql.raw(
                isSqlite()
                  ? // sqlite stores TEXT-ISO UTC timestamps; julianday math
                    // gives elapsed seconds. DATEDIFF is SQL Server-only and
                    // crashed every stats consumer on the sqlite default
                    // ("no such column: SECOND").
                    "(julianday(completed_at) - julianday(created_at)) * 86400.0"
                  : "CAST(DATEDIFF(SECOND, created_at, completed_at) AS FLOAT)",
              )}
            END), 0) AS avg_time
          FROM conversion_jobs
        `.execute(db),
        sql<{ date: string; status: string; count: number }>`
          SELECT ${sql.raw(isSqlite() ? "date(created_at)" : "CONVERT(VARCHAR(10), created_at, 23)")} AS date, status, COUNT(*) AS count
          FROM conversion_jobs
          WHERE created_at >= ${sevenDaysAgo}
          GROUP BY ${sql.raw(isSqlite() ? "date(created_at)" : "CONVERT(VARCHAR(10), created_at, 23)")}, status
        `.execute(db),
      ]);

      const s = summaryResult.rows[0];
      const total = Number(s?.total ?? 0);
      const completed = Number(s?.completed ?? 0);
      const failed = Number(s?.failed ?? 0);
      const pending = Number(s?.pending ?? 0);
      const totalRecords = Number(s?.total_records ?? 0);
      const avgTime = Number(s?.avg_time ?? 0);
      const jobsByPriority = {
        critical: Number(s?.prio_critical ?? 0),
        high: Number(s?.prio_high ?? 0),
        normal: Number(s?.prio_normal ?? 0),
        low: Number(s?.prio_low ?? 0),
      };

      const activityByDate: Record<string, { completed: number; failed: number }> = {};
      for (const r of activityRows.rows) {
        if (!activityByDate[r.date]) activityByDate[r.date] = { completed: 0, failed: 0 };
        if (r.status === "completed") activityByDate[r.date].completed = Number(r.count);
        else if (r.status === "failed") activityByDate[r.date].failed = Number(r.count);
      }

      const recentActivity = Object.entries(activityByDate)
        .map(([date, counts]) => ({ date, ...counts }))
        .sort((a, b) => a.date.localeCompare(b.date));

      const successRate = total > 0 ? Math.round((completed / total) * 100) : 0;

      return {
        totalJobs: total,
        completedJobs: completed,
        failedJobs: failed,
        pendingJobs: pending,
        totalFilesProcessed: completed,
        totalRecordsConverted: totalRecords,
        successRate,
        avgConversionTime: Math.round(avgTime),
        jobsByPriority,
        recentActivity,
      };
    },
  };
}
