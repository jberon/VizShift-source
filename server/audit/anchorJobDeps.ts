/**
 * DB-backed dependency wiring for the audit-anchor job — the exact
 * `AnchorDeps` used by `scripts/audit-anchor-job.ts`, factored out so the
 * sqlite/mssql integration suites can run the job's real core (real chain
 * verification, real tail query, real auditable record) against a live
 * database without invoking the CLI's `main()` / `process.exit` shell.
 *
 * Everything here goes through the provider-dispatching barrel
 * (`server/db`) and the storage layer, so it targets whichever engine the
 * install actually runs (sqlite default / mssql enterprise).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { hostname } from "node:os";
import { takeTop } from "../db/sqlCompat";
import { db } from "../db";
import { storage } from "../storage";
import type { AnchorDeps } from "./anchor";

export function buildAnchorJobDeps(): AnchorDeps {
  return {
    verifyChain: () => storage.verifyAuditChain(),
    async getTailRow() {
      // The chain's canonical order is (created_at asc, id asc), so the tail
      // is the row with the greatest (created_at, id). Query the exact reverse
      // and take the top row — `getAuditLogs` orders by created_at only, so a
      // created_at tie there could pin a non-tail row. `takeTop` (not
      // `.limit()`, which SQL Server doesn't translate) compiles to
      // SELECT TOP(1) / LIMIT 1 per provider.
      const tail = await db
        .selectFrom("audit_logs")
        .selectAll()
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .$call((q) => takeTop(q, 1))
        .executeTakeFirst();
      if (!tail) return null;
      return {
        id: tail.id,
        createdAt: new Date(tail.created_at as unknown as string | Date).toISOString(),
        action: tail.action,
        username: tail.username,
        rowHash: tail.row_hash,
        prevHash: tail.prev_hash,
      };
    },
    async writeAnchorFile(path, contents) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, { mode: 0o440 });
    },
    async recordAnchorAudit(record) {
      await storage.createAuditLog({
        action: "file_downloaded",
        details: { op: "audit_chain_anchor", ...record },
        userAgent: "audit-anchor-job",
      });
    },
    hostname: () => hostname(),
  };
}
