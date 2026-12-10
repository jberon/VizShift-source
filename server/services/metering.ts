/**
 * Per-org metering, quotas, and chargeback — Task #136.
 *
 * "Org" = the `department` field on the user (for AI requests) or on
 * the conversion job (for storage/sidecar/conversion-minutes events).
 * NULL departments are normalized to the sentinel string "unassigned"
 * so every event has a non-null org label and Prometheus can group
 * cleanly without sentinel filtering.
 *
 * Six event kinds are recorded:
 *   - ai_tokens_in / ai_tokens_out / ai_request — OpenAI chokepoint
 *   - conversion_minutes                        — worker terminal state
 *   - storage_bytes_written                     — storage adapter writes
 *   - sidecar_minutes                           — QVD-Parquet sidecar
 *
 * Quotas are per-month, per-org, per-kind. When a quota is set,
 * `enforceQuotaOrAudit()` refuses the request with a HTTP 429 +
 * audits `quota_exceeded` through the tamper-evident chain. Absent
 * quotas mean unlimited (the platform default — opt-in caps).
 *
 * All recording is best-effort: a metering INSERT failure is logged
 * but never propagated to the caller. We MUST NOT let a meter outage
 * block a conversion or refund a user's request.
 */
import { db } from "../db";
import type { AppDatabase } from "../db";
import { isMssql, sqlMonthOf, sqlNowUtc, sqlYearOf } from "../db/sqlCompat";
import type { MeteringEventKind } from "@shared/schema.mssql";
import { appendAuditLog } from "../audit/chain";
import { sql } from "kysely";

export const METERING_EVENT_KINDS: readonly MeteringEventKind[] = [
  "ai_tokens_in",
  "ai_tokens_out",
  "ai_request",
  "conversion_minutes",
  "storage_bytes_written",
  "sidecar_minutes",
] as const;

export const UNASSIGNED_ORG_ID = "unassigned";

/** Normalize a (possibly null) department to a non-empty org_id. */
export function normalizeOrgId(department: string | null | undefined): string {
  const trimmed = (department ?? "").trim();
  if (!trimmed) return UNASSIGNED_ORG_ID;
  return trimmed.slice(0, 255);
}

/** Compute 'YYYY-MM' in UTC for a given date (default = now). */
export function periodYm(at: Date = new Date()): string {
  const y = at.getUTCFullYear();
  const m = String(at.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/** Return the 'YYYY-MM' strings for the last `n` months (oldest first). */
export function lastNPeriods(n: number, from: Date = new Date()): string[] {
  const out: string[] = [];
  const ref = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - i, 1));
    out.push(periodYm(d));
  }
  return out;
}

export interface RecordEventInput {
  orgId: string | null;
  kind: MeteringEventKind;
  amount: number;
  jobId?: string | null;
  occurredAt?: Date;
}

/**
 * Append a single metering event. Best-effort — failures are logged
 * but never propagated. A metering outage MUST NOT break a conversion.
 */
export async function recordMeteringEvent(
  input: RecordEventInput,
  dbLike: AppDatabase = db,
): Promise<void> {
  try {
    if (!Number.isFinite(input.amount) || input.amount < 0) return;
    const at = input.occurredAt ?? new Date();
    await dbLike
      .insertInto("metering_events")
      .values({
        org_id: normalizeOrgId(input.orgId),
        event_kind: input.kind,
        amount: Math.floor(input.amount),
        job_id: input.jobId ?? null,
        period_ym: periodYm(at),
        occurred_at: at,
      } as never)
      .execute();
  } catch (err) {
    console.error("[metering] recordMeteringEvent failed:", (err as Error).message);
  }
}

export type OrgUsage = Record<MeteringEventKind, number>;

function emptyUsage(): OrgUsage {
  return {
    ai_tokens_in: 0,
    ai_tokens_out: 0,
    ai_request: 0,
    conversion_minutes: 0,
    storage_bytes_written: 0,
    sidecar_minutes: 0,
  };
}

/** Sum a single org's usage for a given period. */
export async function getOrgUsage(orgId: string, period: string): Promise<OrgUsage> {
  const rows = await db
    .selectFrom("metering_events")
    .select((eb) => [
      "event_kind",
      eb.fn.sum<number>("amount").as("total"),
    ])
    .where("org_id", "=", normalizeOrgId(orgId))
    .where("period_ym", "=", period)
    .groupBy("event_kind")
    .execute();
  const out = emptyUsage();
  for (const r of rows) {
    out[r.event_kind as MeteringEventKind] = Number(r.total) || 0;
  }
  return out;
}

export interface OrgPeriodUsage {
  orgId: string;
  period: string;
  usage: OrgUsage;
  /**
   * Task #136 (review-fix #4) — period-correct GB-month storage
   * occupancy attached to every per-org usage row so that finance
   * downloads, the admin "all orgs" pane, and Prometheus all see
   * the same number for the same period. Computed via the cumsum
   * over `conversion_jobs.source_file_size` GROUP BY year/month of
   * `created_at` (see `getEndOfPeriodBytesByOrg`).
   */
  storageGb: number;
}

/**
 * Task #136 (review-fix) — current storage occupancy snapshot per
 * org, derived from `conversion_jobs.source_file_size` grouped by
 * department. Quota / chargeback uses the snapshot to compute a
 * GB-month figure (current GB * fraction of the period elapsed),
 * which is the economic unit operators understand for storage —
 * `storage_bytes_written` events alone only capture inflows, not
 * occupancy. Best-effort: a DB hiccup returns an empty map.
 */
export async function getCurrentStorageBytesByOrg(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    // Every persisted job's source bytes count toward occupancy
    // until it's deleted — even failed jobs occupy disk. We don't
    // filter by status; deletion is the only way bytes leave.
    const rows = await db
      .selectFrom("conversion_jobs")
      .select((eb) => [
        "department",
        eb.fn.sum<number>("source_file_size").as("bytes"),
      ])
      .groupBy("department")
      .execute();
    for (const r of rows) {
      const orgId = normalizeOrgId(r.department as string | null);
      out.set(orgId, (out.get(orgId) ?? 0) + (Number(r.bytes) || 0));
    }
  } catch (err) {
    console.error("[metering] getCurrentStorageBytesByOrg failed:", (err as Error).message);
  }
  return out;
}

/**
 * Task #136 (review-fix #4) — period-correct end-of-period bytes
 * for ALL orgs in a single round trip. We aggregate
 * `conversion_jobs.source_file_size` GROUP BY (department, year,
 * month) of `created_at`, then for each org compute the cumulative
 * sum chronologically and return the value at end-of-`period`. This
 * is the foundation for both the per-org chargeback line and the
 * trend series — every surface that reports storage uses this same
 * function to guarantee consistency. Best-effort.
 */
export async function getEndOfPeriodBytesByOrg(period: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const rows = await db
      .selectFrom("conversion_jobs")
      .select((eb) => [
        "department",
        sqlYearOf("created_at").as("yr"),
        sqlMonthOf("created_at").as("mo"),
        eb.fn.sum<number>("source_file_size").as("bytes"),
      ])
      .groupBy(["department", sqlYearOf("created_at"), sqlMonthOf("created_at")])
      .execute();
    // Group rows by org → period → bytes-added.
    const perOrg = new Map<string, Map<string, number>>();
    for (const r of rows) {
      const orgId = normalizeOrgId(r.department as string | null);
      const key = `${Number(r.yr)}-${String(Number(r.mo)).padStart(2, "0")}`;
      let m = perOrg.get(orgId);
      if (!m) { m = new Map(); perOrg.set(orgId, m); }
      m.set(key, (m.get(key) ?? 0) + (Number(r.bytes) || 0));
    }
    // Cumsum each org chronologically, return the value at <= period.
    // Task #136 (review-fix #2) — omit orgs whose cutoff is zero at
    // `period` (e.g., first upload is in a later month). This stops
    // historical chargeback runs from emitting spurious zero-storage
    // rows for orgs that didn't exist yet.
    for (const [orgId, monthMap] of Array.from(perOrg.entries())) {
      const sortedKeys = Array.from(monthMap.keys()).sort();
      let running = 0;
      let cutoff = 0;
      for (const k of sortedKeys) {
        running += monthMap.get(k) ?? 0;
        if (k <= period) cutoff = running;
      }
      if (cutoff > 0) out.set(orgId, cutoff);
    }
  } catch (err) {
    console.error("[metering] getEndOfPeriodBytesByOrg failed:", (err as Error).message);
  }
  return out;
}

/**
 * Period-aware GB-month occupancy for one org. Returns end-of-
 * `period` bytes / 1 GiB using the same cumsum machinery as the
 * trend series and the all-orgs Prometheus export, so the value
 * the chargeback line uses is byte-identical to what the operator
 * sees in the admin trend panel for that month.
 */
export async function getOrgStorageGbMonths(orgId: string, period: string): Promise<number> {
  const map = await getEndOfPeriodBytesByOrg(period);
  const bytes = map.get(normalizeOrgId(orgId)) ?? 0;
  return bytes / (1024 * 1024 * 1024);
}

/**
 * Task #136 (review-fix #3) — per-period GB-month TREND for one org.
 * For each of the last `monthsBack` periods (oldest first) we report
 * the bytes-held at end-of-month, derived as a cumulative sum of
 * `conversion_jobs.source_file_size` GROUP BY year/month of
 * `created_at` for the org. This gives operators a real time series
 * of storage occupancy per department in the admin UI, not just a
 * current snapshot. Returns an array of `{ period, gb }` ordered
 * oldest → newest. Best-effort: any failure returns an array of
 * zeroed periods so the rest of the trend response renders.
 */
export async function getOrgStorageTrend(
  orgId: string,
  monthsBack: number,
): Promise<Array<{ period: string; gb: number }>> {
  const periods = lastNPeriods(Math.max(1, Math.min(36, monthsBack)));
  const norm = normalizeOrgId(orgId);
  try {
    // Group bytes added per (year, month). For the "unassigned"
    // sentinel, match NULL departments; for everything else, exact
    // department match (orgs are case-sensitive in metering).
    let q = db
      .selectFrom("conversion_jobs")
      .select((eb) => [
        sqlYearOf("created_at").as("yr"),
        sqlMonthOf("created_at").as("mo"),
        eb.fn.sum<number>("source_file_size").as("bytes"),
      ])
      .groupBy([sqlYearOf("created_at"), sqlMonthOf("created_at")]);
    q = norm === "unassigned"
      ? q.where("department", "is", null)
      : q.where("department", "=", norm);
    const rows = await q.execute();
    // Build period → bytes-added map.
    const addedByPeriod = new Map<string, number>();
    for (const r of rows) {
      const yr = Number(r.yr);
      const mo = Number(r.mo);
      const key = `${yr}-${String(mo).padStart(2, "0")}`;
      addedByPeriod.set(key, (addedByPeriod.get(key) ?? 0) + (Number(r.bytes) || 0));
    }
    // Cumulative sum across the entire timeline, then project onto
    // the requested periods (handles the case where the org's first
    // upload predates the requested window).
    const allPeriods = Array.from(addedByPeriod.keys()).sort();
    const cum = new Map<string, number>();
    let running = 0;
    for (const p of allPeriods) {
      running += addedByPeriod.get(p) ?? 0;
      cum.set(p, running);
    }
    // For each requested period, find the latest cum entry <= period.
    const result: Array<{ period: string; gb: number }> = [];
    const sortedCum = Array.from(cum.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    for (const p of periods) {
      let bytes = 0;
      for (const [k, v] of sortedCum) {
        if (k <= p) bytes = v;
        else break;
      }
      result.push({ period: p, gb: bytes / (1024 * 1024 * 1024) });
    }
    return result;
  } catch (err) {
    console.error("[metering] getOrgStorageTrend failed:", (err as Error).message);
    return periods.map((p) => ({ period: p, gb: 0 }));
  }
}

/**
 * All orgs that EITHER produced events in `period` OR carry non-zero
 * end-of-period storage occupancy. Storage-only orgs (no AI calls /
 * conversions in the month, but uploaded files still on disk) MUST
 * still be billed — Task #136 (review-fix #4). Every returned row
 * carries its `storageGb` so finance, the admin pane, and Prometheus
 * all show the same number.
 */
export async function listOrgUsageForPeriod(period: string): Promise<OrgPeriodUsage[]> {
  const [rows, storageMap] = await Promise.all([
    db
      .selectFrom("metering_events")
      .select((eb) => [
        "org_id",
        "event_kind",
        eb.fn.sum<number>("amount").as("total"),
      ])
      .where("period_ym", "=", period)
      .groupBy(["org_id", "event_kind"])
      .execute(),
    getEndOfPeriodBytesByOrg(period),
  ]);
  const byOrg = new Map<string, OrgPeriodUsage>();
  for (const r of rows) {
    const orgId = r.org_id as string;
    let cur = byOrg.get(orgId);
    if (!cur) {
      cur = { orgId, period, usage: emptyUsage(), storageGb: 0 };
      byOrg.set(orgId, cur);
    }
    cur.usage[r.event_kind as MeteringEventKind] = Number(r.total) || 0;
  }
  // UNION-in any storage-only orgs and stamp storageGb on everyone.
  for (const [orgId, bytes] of Array.from(storageMap.entries())) {
    let cur = byOrg.get(orgId);
    if (!cur) {
      cur = { orgId, period, usage: emptyUsage(), storageGb: 0 };
      byOrg.set(orgId, cur);
    }
    cur.storageGb = bytes / (1024 * 1024 * 1024);
  }
  return Array.from(byOrg.values()).sort((a, b) => a.orgId.localeCompare(b.orgId));
}

/** Per-month rollup for one org over the last `monthsBack` calendar months (oldest first). */
export async function getOrgTrend(
  orgId: string,
  monthsBack: number,
): Promise<Array<{ period: string; usage: OrgUsage }>> {
  const periods = lastNPeriods(Math.max(1, Math.min(36, monthsBack)));
  const rows = await db
    .selectFrom("metering_events")
    .select((eb) => [
      "period_ym",
      "event_kind",
      eb.fn.sum<number>("amount").as("total"),
    ])
    .where("org_id", "=", normalizeOrgId(orgId))
    .where("period_ym", "in", periods as never[])
    .groupBy(["period_ym", "event_kind"])
    .execute();
  const byPeriod = new Map<string, OrgUsage>();
  for (const p of periods) byPeriod.set(p, emptyUsage());
  for (const r of rows) {
    const u = byPeriod.get(r.period_ym as string);
    if (u) u[r.event_kind as MeteringEventKind] = Number(r.total) || 0;
  }
  return periods.map((p) => ({ period: p, usage: byPeriod.get(p) ?? emptyUsage() }));
}

// ──────────────────────────────────────────────────────────────────
// Quotas
// ──────────────────────────────────────────────────────────────────

export interface Quota {
  orgId: string;
  kind: MeteringEventKind;
  capPerMonth: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function loadQuota(
  orgId: string,
  kind: MeteringEventKind,
): Promise<Quota | null> {
  const row = await db
    .selectFrom("metering_quotas")
    .selectAll()
    .where("org_id", "=", normalizeOrgId(orgId))
    .where("event_kind", "=", kind)
    .executeTakeFirst();
  if (!row) return null;
  return {
    orgId: row.org_id,
    kind: row.event_kind,
    capPerMonth: Number(row.cap_per_month) || 0,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    updatedBy: row.updated_by,
  };
}

export async function listQuotas(): Promise<Quota[]> {
  const rows = await db.selectFrom("metering_quotas").selectAll().execute();
  return rows
    .map((row) => ({
      orgId: row.org_id,
      kind: row.event_kind,
      capPerMonth: Number(row.cap_per_month) || 0,
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      updatedBy: row.updated_by,
    }))
    .sort((a, b) => a.orgId.localeCompare(b.orgId) || a.kind.localeCompare(b.kind));
}

export async function setQuota(
  orgId: string,
  kind: MeteringEventKind,
  capPerMonth: number,
  updatedBy: string | null,
): Promise<void> {
  if (!Number.isFinite(capPerMonth) || capPerMonth < 0) {
    throw new Error("capPerMonth must be a non-negative integer");
  }
  const org = normalizeOrgId(orgId);
  const cap = Math.floor(capPerMonth);
  if (isMssql()) {
    // SQL Server MERGE — same pattern as setAppSetting. HOLDLOCK makes the
    // match-then-act atomic under concurrency.
    await sql`
      MERGE INTO metering_quotas WITH (HOLDLOCK) AS t
      USING (SELECT ${org} AS org_id, ${kind} AS event_kind) AS s
        ON t.org_id = s.org_id AND t.event_kind = s.event_kind
      WHEN MATCHED THEN UPDATE SET
        cap_per_month = ${cap},
        updated_at    = SYSUTCDATETIME(),
        updated_by    = ${updatedBy}
      WHEN NOT MATCHED THEN
        INSERT (org_id, event_kind, cap_per_month, updated_by)
        VALUES (${org}, ${kind}, ${cap}, ${updatedBy});
    `.execute(db);
  } else {
    // SQLite native upsert — atomicity comes from the database-wide single
    // writer. Requires the (org_id, event_kind) uniqueness the table's PK
    // provides on both providers.
    await sql`
      INSERT INTO metering_quotas (org_id, event_kind, cap_per_month, updated_by)
      VALUES (${org}, ${kind}, ${cap}, ${updatedBy})
      ON CONFLICT (org_id, event_kind) DO UPDATE SET
        cap_per_month = ${cap},
        updated_at    = ${sqlNowUtc()},
        updated_by    = ${updatedBy}
    `.execute(db);
  }
}

export async function deleteQuota(orgId: string, kind: MeteringEventKind): Promise<void> {
  await db
    .deleteFrom("metering_quotas")
    .where("org_id", "=", normalizeOrgId(orgId))
    .where("event_kind", "=", kind)
    .execute();
}

// ──────────────────────────────────────────────────────────────────
// Quota enforcement
// ──────────────────────────────────────────────────────────────────

export class QuotaExceededError extends Error {
  readonly code = "QUOTA_EXCEEDED" as const;
  constructor(
    public readonly orgId: string,
    public readonly kind: MeteringEventKind,
    public readonly used: number,
    public readonly cap: number,
    public readonly amount: number,
  ) {
    super(
      `Quota exceeded for org "${orgId}" (${kind}): used ${used} + amount ${amount} > cap ${cap}`,
    );
  }
}

export interface EnforceQuotaInput {
  orgId: string | null;
  kind: MeteringEventKind;
  amount: number;
  jobId?: string | null;
  /** Audit attribution — same shape as ChokepointAuditCtx. */
  userId?: string | null;
  username?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Free-form caller tag (e.g. "openaiClient", "uploads"). */
  caller: string;
  /** Worker-owned callers can atomically persist breach + state themselves. */
  auditBreach?: boolean;
}

/**
 * Check whether `amount` more units of `kind` would breach the quota
 * for `orgId` in the current month. On breach: audit `quota_exceeded`
 * (best-effort) and throw `QuotaExceededError`. No quota row =
 * unlimited = always pass.
 */
export async function enforceQuotaOrAudit(input: EnforceQuotaInput): Promise<void> {
  const orgId = normalizeOrgId(input.orgId);
  const quota = await loadQuota(orgId, input.kind);
  if (!quota) return;
  const period = periodYm();
  const used = (await getOrgUsage(orgId, period))[input.kind];
  if (used + Math.max(0, input.amount) <= quota.capPerMonth) return;

  // Breach. Audit + throw.
  if (input.auditBreach !== false) {
    try {
      await appendAuditLog({
      jobId: input.jobId ?? null,
      userId: input.userId ?? null,
      username: input.username ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      action: "quota_exceeded",
      details: {
        caller: input.caller,
        orgId,
        kind: input.kind,
        used,
        amount: input.amount,
        cap: quota.capPerMonth,
        period,
      },
      });
    } catch (err) {
      console.error("[metering] quota_exceeded audit failed:", (err as Error).message);
    }
  }
  throw new QuotaExceededError(orgId, input.kind, used, quota.capPerMonth, input.amount);
}
