export type { IStorage } from "./types";
import type { IStorage } from "./types";
import { db, type AppDatabase } from "../db";
import { appendAuditLogsInTrx, type AuditWritePayload } from "../audit/chain";
import { createCoreMethods } from "./core";
import { createInvitationMethods } from "./invitations";
import { createToolStateMethods } from "./toolState";
import { createJobMethods } from "./jobs";
import { createDataSourceMethods } from "./dataSources";
import { createExpressionMethods } from "./expressions";
import { createMigrationMethods } from "./migration";
import { createAnalysisMethods } from "./analysis";
import { createGovernanceMethods } from "./governance";
import { createAdminMethods } from "./admin";
import { createChatMethods } from "./chat";
import { createAnalyticsMethods } from "./analytics";
import { createWatcherMethods } from "./watcher";
import { createQvdRegistryMethods } from "./qvdRegistry";
import { createQvdRegistrySuggestionsMethods } from "./qvdRegistrySuggestions";
import { createQvdRegistryRebindSuggestionsMethods } from "./qvdRegistryRebindSuggestions";
import { createAiSuggestionsMethods } from "./aiSuggestions";
import { createPbixPostprocessMethods } from "./pbixPostprocess";
import { createVisualFidelityMethods } from "./visualFidelity";
import { createMeasureFidelityMethods } from "./measureFidelity";
import { createJobsRequeueMethods } from "./jobsRequeue";
import { createQvdSupplyChainMethods } from "./qvdSupplyChain";
import { createQvdCollisionMethods } from "./qvdCollisions";
import { createQvdInventoryReviewMethods } from "./qvdInventoryReviews";
import { createSidecarStatusMethods } from "./sidecarStatus";
import {
  insertOutboxRow,
  markDispatched as markLineageDispatched,
  markFailed as markLineageFailed,
  bumpAttempt as bumpLineageAttempt,
} from "../services/lineage/outbox";
import { recordMeteringEvent } from "../services/metering";

/**
 * Build a complete IStorage over any database handle — the process-wide
 * `db` provider proxy, or a live Kysely `Transaction` (Transaction extends
 * Kysely, so every module method transparently rides the caller's
 * transaction). `getStorage` is rebound to the instance under
 * construction, so cross-module delegation (e.g. `calculateRiskScore` →
 * `updateRiskScore`) stays on the same handle instead of escaping to the
 * global connection (Task #550).
 */
function buildStorage(
  dbLike: AppDatabase,
  opts?: { inTransaction?: boolean },
): IStorage {
  const getStorage = () => built;
  const built: IStorage = {
    ...createCoreMethods(dbLike),
    ...createInvitationMethods(dbLike),
    ...createToolStateMethods(dbLike),
    ...createJobMethods(dbLike),
    ...createDataSourceMethods(dbLike),
    ...createExpressionMethods(dbLike),
    ...createMigrationMethods(dbLike),
    ...createAnalysisMethods(dbLike),
    ...createGovernanceMethods(dbLike, getStorage),
    ...createAdminMethods(dbLike, getStorage),
    ...createChatMethods(dbLike, getStorage),
    ...createAnalyticsMethods(dbLike),
    ...createWatcherMethods(dbLike),
    ...createQvdRegistryMethods(dbLike),
    ...createQvdRegistrySuggestionsMethods(dbLike),
    ...createQvdRegistryRebindSuggestionsMethods(dbLike),
    ...createAiSuggestionsMethods(dbLike),
    ...createPbixPostprocessMethods(dbLike),
    ...createVisualFidelityMethods(dbLike),
    ...createMeasureFidelityMethods(dbLike),
    ...createJobsRequeueMethods(dbLike),
    ...createQvdSupplyChainMethods(dbLike),
    ...createQvdCollisionMethods(dbLike),
    ...createQvdInventoryReviewMethods(dbLike),
    ...createSidecarStatusMethods(dbLike),

    insertLineageOutbox: (args) => insertOutboxRow(args, dbLike),
    markLineageOutboxDispatched: (id, attempts) =>
      markLineageDispatched(id, attempts, dbLike),
    markLineageOutboxFailed: (id, error, attempts) =>
      markLineageFailed(id, error, attempts, dbLike),
    bumpLineageOutboxAttempt: (id, attempts, error) =>
      bumpLineageAttempt(id, attempts, error, dbLike),
    recordMeteringEvent: (input) => recordMeteringEvent(input, dbLike),

    // Task #550 — see the IStorage doc comment. One transaction wraps the
    // mutation and its audit-chain rows so neither can commit without the
    // other. The applock taken by the chained writer is released on the
    // outer COMMIT/ROLLBACK.
    async runAuditedMutation<T>(
      mutate: (s: IStorage) => Promise<T>,
      buildAudits: (result: T) => AuditWritePayload[],
    ): Promise<T> {
      if (opts?.inTransaction) {
        throw new Error(
          "runAuditedMutation cannot be nested: this storage instance is already transaction-bound",
        );
      }
      return await dbLike.transaction().execute(async (trx) => {
        const trxStorage = buildStorage(trx, { inTransaction: true });
        const result = await mutate(trxStorage);
        const audits = buildAudits(result);
        if (audits.length > 0) {
          await appendAuditLogsInTrx(trx, audits);
        }
        return result;
      });
    },

    async runConversionAttemptMutation<T>(args: {
      jobId: string;
      workerId: string;
      expectedGeneration: number;
      mutate: (storage: IStorage) => Promise<T>;
      buildAudits?: (result: T) => AuditWritePayload[];
    }): Promise<T | null> {
      if (opts?.inTransaction) {
        throw new Error(
          "runConversionAttemptMutation cannot be nested: this storage instance is already transaction-bound",
        );
      }
      return await dbLike.transaction().execute(async (trx) => {
        const guard = await trx
          .updateTable("conversion_jobs")
          .set({ worker_id: args.workerId } as any)
          .where("id", "=", args.jobId)
          .where("worker_id", "=", args.workerId)
          .where("attempt_generation", "=", args.expectedGeneration)
          .executeTakeFirst();
        if (Number(guard.numUpdatedRows ?? 0) === 0) return null;

        const trxStorage = buildStorage(trx, { inTransaction: true });
        const result = await args.mutate(trxStorage);
        const audits = args.buildAudits?.(result) ?? [];
        if (audits.length > 0) await appendAuditLogsInTrx(trx, audits);
        return result;
      });
    },

    async runCompletedConversionMutation<T>(args: {
      jobId: string;
      expectedGeneration: number;
      mutate: (storage: IStorage) => Promise<T>;
      buildAudits?: (result: T) => AuditWritePayload[];
    }): Promise<T | null> {
      if (opts?.inTransaction) {
        throw new Error(
          "runCompletedConversionMutation cannot be nested: this storage instance is already transaction-bound",
        );
      }
      return await dbLike.transaction().execute(async (trx) => {
        const guard = await trx
          .updateTable("conversion_jobs")
          .set({ attempt_generation: args.expectedGeneration } as any)
          .where("id", "=", args.jobId)
          .where("attempt_generation", "=", args.expectedGeneration)
          .where("status", "in", ["completed", "completed_unverified"])
          .executeTakeFirst();
        if (Number(guard.numUpdatedRows ?? 0) === 0) return null;

        const trxStorage = buildStorage(trx, { inTransaction: true });
        const result = await args.mutate(trxStorage);
        const audits = args.buildAudits?.(result) ?? [];
        if (audits.length > 0) await appendAuditLogsInTrx(trx, audits);
        return result;
      });
    },
  };
  return built;
}

export const storage: IStorage = buildStorage(db);
