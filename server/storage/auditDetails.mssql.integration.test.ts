/**
 * Gated provider-parity check for tolerant audit detail reads. The shared
 * serializer lock prevents the temporary CHECK-constraint suspension from
 * overlapping another live-DB suite.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { createCoreMethods } from "./core";
import { CORRUPT_AUDIT_DETAILS_MARKER } from "../audit/detailsCodec";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const id = randomUUID();
const unsafe = "unsafe-secret-mssql-574";

type DetailsConstraint = {
  name: string;
  isDisabled: boolean;
  isNotTrusted: boolean;
};

function quotedIdentifier(name: string): string {
  if (!name || name.includes("\0")) {
    throw new Error("Invalid SQL Server constraint identifier");
  }
  return `[${name.replace(/]/g, "]]")}]`;
}

describe.skipIf(!GATED)("audit detail tolerant reads on real SQL Server", () => {
  afterAll(async () => {
    await db.destroy();
  });

  it("returns the same fixed marker and safe reason as SQLite", async () => {
    process.env.DB_PROVIDER = "mssql";
    await db.connection().execute(async (connection) => {
      let lockHeld = false;
      let detailsConstraints: DetailsConstraint[] = [];
      try {
        const lockResult = await sql.raw(`
          DECLARE @result int;
          EXEC @result = sp_getapplock
            @Resource='qs_test_serializer',
            @LockMode='Exclusive',
            @LockOwner='Session',
            @LockTimeout=60000;
          SELECT @result AS result;
        `).execute(connection);
        const returnCode = Number((lockResult.rows[0] as any)?.result);
        if (!Number.isFinite(returnCode) || returnCode < 0) {
          throw new Error(
            `Failed to acquire exclusive SQL Server test lock (sp_getapplock returned ${String(returnCode)})`,
          );
        }
        lockHeld = true;

        const discovered = await sql.raw(`
          SELECT cc.name, cc.is_disabled, cc.is_not_trusted
          FROM sys.check_constraints AS cc
          WHERE cc.parent_object_id = OBJECT_ID(N'audit_logs')
            AND cc.definition LIKE '%ISJSON%'
            AND cc.definition LIKE '%details%'
        `).execute(connection);
        detailsConstraints = discovered.rows.map((row: any) => ({
          name: String(row.name ?? ""),
          isDisabled: Number(row.is_disabled) === 1,
          isNotTrusted: Number(row.is_not_trusted) === 1,
        })).filter(({ name }) => Boolean(name));
        if (detailsConstraints.length === 0) {
          throw new Error("audit_logs details ISJSON CHECK constraint was not found");
        }

        for (const { name } of detailsConstraints) {
          await sql.raw(
            `ALTER TABLE audit_logs NOCHECK CONSTRAINT ${quotedIdentifier(name)}`,
          ).execute(connection);
        }
        await connection.insertInto("audit_logs").values({
          id,
          action: "file_downloaded",
          details: `{${unsafe}`,
          username: "audit-details-mssql-test",
          row_hash: "malformed-actual-hash",
        } as never).execute();

        const rows = await createCoreMethods(connection).getAuditLogs({ limit: 100 });
        const row = rows.find(
          (candidate) => candidate.id.toLowerCase() === id.toLowerCase(),
        );
        expect(row?.details).toBe(CORRUPT_AUDIT_DETAILS_MARKER);
        expect(row?.detailsDiagnostic?.reason).toBe("malformed_json");
        expect(JSON.stringify(row)).not.toContain(unsafe);
      } finally {
        const cleanupErrors: unknown[] = [];
        await connection.deleteFrom("audit_logs").where("id", "=", id).execute()
          .catch((error) => cleanupErrors.push(error));
        for (const constraint of detailsConstraints) {
          const mode = constraint.isDisabled
            ? "NOCHECK"
            : constraint.isNotTrusted
              ? "CHECK"
              : "WITH CHECK CHECK";
          await sql.raw(
            `ALTER TABLE audit_logs ${mode} CONSTRAINT ${quotedIdentifier(constraint.name)}`,
          ).execute(connection).catch((error) => cleanupErrors.push(error));
        }
        if (lockHeld) {
          await sql.raw(
            "EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'",
          ).execute(connection).catch((error) => cleanupErrors.push(error));
        }
        if (cleanupErrors.length > 0) {
          throw new Error(
            `Failed to fully restore the live audit-details test state (${cleanupErrors.length} cleanup error(s))`,
            { cause: cleanupErrors[0] },
          );
        }
      }
    });
  }, 120_000);
});
