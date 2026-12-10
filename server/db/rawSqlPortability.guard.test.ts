/**
 * Guard: no SQL Server-only construct may sit in a raw `` sql`…` `` template
 * without an isMssql()/isSqlite() provider branch (or an audited allowlist
 * entry). This class of bug is invisible to tsc AND to the mssql-pinned unit
 * suite — it only ever failed at runtime under the sqlite default (dashboard
 * stats 500'd with "no such column: SECOND" on 2026-08-05).
 *
 * Fixtures below replicate the pre-fix shape of server/storage/core.ts so
 * the scanner is proven to catch the exact regression that motivated it.
 */
import { describe, expect, it } from "vitest";
import {
  isAllowlisted,
  MSSQL_ONLY_CONSTRUCTS,
  scanSourceForUnbranchedMssqlSql,
  scanTreeForUnbranchedMssqlSql,
} from "./rawSqlPortability";

// ── Fixture: pre-fix getDashboardStats (unbranched DATEDIFF + CONVERT) ──
const PRE_FIX_CORE_SNIPPET = `
    async getDashboardStats(): Promise<DashboardStats> {
      const sevenDaysAgo = new Date();
      const [summaryResult, activityRows] = await Promise.all([
        sql<{ total: number; avg_time: number }>\`
          SELECT
            COUNT(*) AS total,
            COALESCE(AVG(CASE
              WHEN status = 'completed' AND completed_at IS NOT NULL
              THEN CAST(DATEDIFF(SECOND, created_at, completed_at) AS FLOAT)
            END), 0) AS avg_time
          FROM conversion_jobs
        \`.execute(db),
        sql<{ date: string; status: string; count: number }>\`
          SELECT CONVERT(VARCHAR(10), created_at, 23) AS date, status, COUNT(*) AS count
          FROM conversion_jobs
          WHERE created_at >= \${sevenDaysAgo}
          GROUP BY CONVERT(VARCHAR(10), created_at, 23), status
        \`.execute(db),
      ]);
    }
`;

// ── Fixture: the post-fix shape (branched via sql.raw + isSqlite()) ──
const POST_FIX_CORE_SNIPPET = `
    async getDashboardStats(): Promise<DashboardStats> {
      const [summaryResult] = await Promise.all([
        sql<{ avg_time: number }>\`
          SELECT COALESCE(AVG(CASE
            WHEN status = 'completed'
            THEN \${sql.raw(
              isSqlite()
                ? "(julianday(completed_at) - julianday(created_at)) * 86400.0"
                : "CAST(DATEDIFF(SECOND, created_at, completed_at) AS FLOAT)",
            )}
          END), 0) AS avg_time
          FROM conversion_jobs
        \`.execute(db),
      ]);
    }
`;

describe("raw-SQL portability scanner (unit, against fixtures)", () => {
  it("FAILS the pre-fix version of server/storage/core.ts", () => {
    const offenders = scanSourceForUnbranchedMssqlSql(
      PRE_FIX_CORE_SNIPPET,
      "server/storage/core.ts (pre-fix fixture)",
    );
    const constructs = offenders.map((o) => o.construct);
    expect(constructs).toContain("DATEDIFF()");
    expect(constructs).toContain("CONVERT(VARCHAR…)");
  });

  it("passes the post-fix branched shape", () => {
    expect(
      scanSourceForUnbranchedMssqlSql(POST_FIX_CORE_SNIPPET, "fixture"),
    ).toEqual([]);
  });

  it("flags an unbranched sp_getapplock / MERGE WITH (HOLDLOCK) / SYSUTCDATETIME", () => {
    const src = `
      const r = await sql\`
        EXEC @r = sp_getapplock @Resource = 'x', @LockMode = 'Exclusive';
      \`.execute(trx);
      await sql\`
        MERGE INTO t WITH (HOLDLOCK) AS target USING (SELECT 1 AS a) AS src ON 1=1
        WHEN NOT MATCHED THEN INSERT (a) VALUES (src.a);
      \`.execute(db);
      const rows = await sql\`
        SELECT * FROM jobs WITH (UPDLOCK, READPAST, ROWLOCK)
        WHERE claimed_at < DATEADD(ms, -5, SYSUTCDATETIME())
      \`.execute(db);
    `;
    const constructs = scanSourceForUnbranchedMssqlSql(src, "fixture").map(
      (o) => o.construct,
    );
    for (const expected of [
      "sp_getapplock",
      "HOLDLOCK hint",
      "UPDLOCK hint",
      "READPAST hint",
      "DATEADD()",
      "SYSUTCDATETIME()",
    ]) {
      expect(constructs).toContain(expected);
    }
  });

  it("ignores construct mentions outside sql templates (comments, DAX keyword lists, doc strings)", () => {
    const src = `
      // The claim CTE uses WITH (UPDLOCK, READPAST, ROWLOCK) on SQL Server.
      /* sp_getapplock serializes accept + revoke. */
      const daxKeywords = ["DATEADD", "DATEDIFF"];
      const doc = \`markdown mentioning READPAST and SYSUTCDATETIME() is fine\`;
    `;
    expect(scanSourceForUnbranchedMssqlSql(src, "fixture")).toEqual([]);
  });

  it("catches an mssql-only sql.raw() string with no branch in scope", () => {
    const src = `
      const bucket = sql.raw("CONVERT(VARCHAR(10), created_at, 23)");
    `;
    const offenders = scanSourceForUnbranchedMssqlSql(src, "fixture");
    expect(offenders.map((o) => o.construct)).toContain("CONVERT(VARCHAR…)");
  });

  it("keeps the audited allowlist entries (with reasons)", () => {
    expect(isAllowlisted("server/auth/samlCacheProvider.ts")).toBeTruthy();
    expect(isAllowlisted("server/services/qvdRegistryProbe.ts")).toBeTruthy();
    expect(isAllowlisted("server/db.mssql.ts")).toBeTruthy();
    expect(isAllowlisted("scripts/mssql-migrate.ts")).toBeTruthy();
    expect(isAllowlisted("server/storage/core.ts")).toBeNull();
    expect(isAllowlisted("server/storage/watcher.ts")).toBeNull();
    expect(isAllowlisted("server/storage/invitations.ts")).toBeNull();
  });

  it("covers every construct from the incident list", () => {
    const names = MSSQL_ONLY_CONSTRUCTS.map((c) => c.name).join(" ");
    for (const needle of [
      "DATEDIFF",
      "CONVERT(VARCHAR",
      "HOLDLOCK",
      "sp_getapplock",
      "UPDLOCK",
      "READPAST",
      "SYSUTCDATETIME",
    ]) {
      expect(names).toContain(needle);
    }
  });
});

describe("raw-SQL portability guard (whole tree)", () => {
  it("finds no unbranched MSSQL-only raw SQL in server/, scripts/, shared/", async () => {
    const offenders = await scanTreeForUnbranchedMssqlSql([
      "server",
      "scripts",
      "shared",
    ]);
    const report = offenders
      .map((o) => `${o.file}:${o.line} ${o.construct} — ${o.snippet}`)
      .join("\n");
    expect(offenders, `MSSQL-only SQL without a provider branch (add an isMssql()/isSqlite() branch or an audited allowlist entry in server/db/rawSqlPortability.ts):\n${report}`).toEqual([]);
  });
});
