import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import {
  CORRUPT_AUDIT_DETAILS_MARKER,
  MAX_AUDIT_DETAILS_CHARS,
} from "../audit/detailsCodec";

let tmp = "";
let db: (typeof import("../db"))["db"];
let storage: (typeof import("./index"))["storage"];
const unsafe = "unsafe-secret-574";

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "audit-details-"));
  process.env.SQLITE_DB_PATH = join(tmp, "audit.db");
  process.env.DB_PROVIDER = "sqlite";
  const provider = await import("../db/provider");
  const boot = await import("../db/sqliteBoot");
  const sqlite = await import("../db.sqlite");
  provider.__resetDbProviderCacheForTests();
  boot.__resetSqliteBootForTests();
  await sqlite.__closeSqliteForTests();
  await boot.ensureSqliteReady();
  ({ db } = await import("../db"));
  ({ storage } = await import("./index"));
}, 120_000);

afterAll(async () => {
  const sqlite = await import("../db.sqlite");
  const provider = await import("../db/provider");
  const boot = await import("../db/sqliteBoot");
  await sqlite.__closeSqliteForTests();
  delete process.env.SQLITE_DB_PATH;
  process.env.DB_PROVIDER = "mssql";
  provider.__resetDbProviderCacheForTests();
  boot.__resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

describe("audit details tolerant reads on real SQLite", () => {
  it("redacts malformed and oversized rows without throwing or leaking raw details", async () => {
    const malformedId = randomUUID();
    const oversizedId = randomUUID();
    await sql`PRAGMA ignore_check_constraints = ON`.execute(db);
    try {
      await db.insertInto("audit_logs").values([
        {
          id: malformedId,
          action: "file_downloaded",
          details: `{${unsafe}`,
          username: "audit-details-test",
          row_hash: "malformed-actual-hash",
        },
        {
          id: oversizedId,
          action: "file_downloaded",
          details: JSON.stringify("x".repeat(MAX_AUDIT_DETAILS_CHARS)),
          username: "audit-details-test",
          row_hash: "oversized-actual-hash",
        },
      ] as never).execute();
    } finally {
      await sql`PRAGMA ignore_check_constraints = OFF`.execute(db);
    }

    const rows = await storage.getAuditLogs({ limit: 10 });
    const ours = rows.filter((row) => row.id === malformedId || row.id === oversizedId);
    expect(ours).toHaveLength(2);
    expect(ours.every((row) => row.details === CORRUPT_AUDIT_DETAILS_MARKER)).toBe(true);
    expect(ours.map((row) => row.detailsDiagnostic?.reason).sort()).toEqual([
      "malformed_json",
      "oversized",
    ]);
    expect(JSON.stringify(ours)).not.toContain(unsafe);

    const verification = await storage.verifyAuditChain();
    expect(verification.ok).toBe(false);
    expect(verification.unverifiableRowIds?.sort()).toEqual([malformedId, oversizedId].sort());
    expect(JSON.stringify(verification)).not.toContain(unsafe);
  });
});