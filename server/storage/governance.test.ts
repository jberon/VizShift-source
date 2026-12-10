/**
 * SQL Server / Kysely-shape unit tests for `createGovernanceMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 *
 * `calculateMigrationMetrics`, `getRoiSummary`, `getAdoptionSummary`, and
 * `calculateRiskScore` issue several chained selects. The mock returns
 * empty arrays / undefined by default and tests queue specific results
 * only where they need a non-empty value.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createGovernanceMethods } from "./governance";

function createMockStorage() {
  return {
    getConversionJob: vi.fn(),
    getDependenciesByJob: vi.fn(),
    getRiskScoreByJob: vi.fn(),
    updateRiskScore: vi.fn(),
    createRiskScore: vi.fn(),
    createMigrationMetrics: vi.fn(),
  } as any;
}

describe("createGovernanceMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let mockStorage: ReturnType<typeof createMockStorage>;
  let methods: ReturnType<typeof createGovernanceMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    mockStorage = createMockStorage();
    methods = createGovernanceMethods(db as any, () => mockStorage);
  });

  // ── migration_metrics ─────────────────────────────────────────────────────
  describe("getMigrationMetrics", () => {
    it("returns mapped migration metrics", async () => {
      db.queueExecute([{ id: "1", date: new Date(), total_dashboards: 10, completed_dashboards: 5, in_progress_dashboards: 2, pending_dashboards: 2, failed_dashboards: 1, created_at: new Date() }]);
      const result = await methods.getMigrationMetrics();
      expect(result[0].id).toBe("1");
      expect(result[0].totalDashboards).toBe(10);
    });
  });

  describe("getLatestMigrationMetrics", () => {
    it("returns the latest metrics", async () => {
      db.queueTakeFirst({ id: "1", date: new Date(), total_dashboards: 10, completed_dashboards: 5, in_progress_dashboards: 2, pending_dashboards: 2, failed_dashboards: 1, created_at: new Date() });
      const result = await methods.getLatestMigrationMetrics();
      expect(result?.id).toBe("1");
    });
  });

  describe("createMigrationMetrics", () => {
    it("creates and returns metrics", async () => {
      db.queueTakeFirstOrThrow({ id: "1", date: new Date(), total_dashboards: 10, completed_dashboards: 5, in_progress_dashboards: 2, pending_dashboards: 2, failed_dashboards: 1, created_at: new Date() });
      const result = await methods.createMigrationMetrics({ totalDashboards: 10, completedDashboards: 5, inProgressDashboards: 2, pendingDashboards: 2, failedDashboards: 1 } as any);
      expect(result.totalDashboards).toBe(10);
    });
  });

  describe("calculateMigrationMetrics", () => {
    it("aggregates job rows and persists via storage.createMigrationMetrics", async () => {
      // 4 selectFrom() calls inside calculateMigrationMetrics — queue minimal rows.
      db.queueExecute([{ status: "completed", count: 5 }]); // status counts
      db.queueExecute([]); // by department
      db.queueExecute([]); // by priority
      db.queueExecute([]); // by wave
      const created = { id: "1", totalDashboards: 5 } as any;
      mockStorage.createMigrationMetrics.mockResolvedValueOnce(created);
      const result = await methods.calculateMigrationMetrics();
      expect(mockStorage.createMigrationMetrics).toHaveBeenCalled();
      expect(result).toBe(created);
    });
  });

  // ── roi_tracking ──────────────────────────────────────────────────────────
  describe("getRoiTracking", () => {
    it("returns ROI tracking data", async () => {
      db.queueExecute([{ id: "1", type: "cost", recorded_at: new Date() }]);
      expect((await methods.getRoiTracking())[0].id).toBe("1");
    });
  });

  describe("getRoiTrackingByJob", () => {
    it("returns ROI for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "j1", type: "cost", recorded_at: new Date() }]);
      const result = await methods.getRoiTrackingByJob("j1");
      expect(result[0].jobId).toBe("j1");
    });
  });

  describe("createRoiTracking", () => {
    it("creates and returns ROI data", async () => {
      db.queueTakeFirstOrThrow({ id: "1", type: "cost", recorded_at: new Date() });
      expect((await methods.createRoiTracking({ type: "cost" } as any)).id).toBe("1");
    });
  });

  describe("updateRoiTracking", () => {
    it("updates and returns ROI data", async () => {
      db.queueTakeFirst({ id: "1", type: "cost", recorded_at: new Date() });
      expect((await methods.updateRoiTracking("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteRoiTracking", () => {
    it("deletes ROI data", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteRoiTracking("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("roi_tracking");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteRoiTracking("missing")).toBe(false);
    });
  });

  describe("getRoiSummary", () => {
    it("returns ROI summary numbers", async () => {
      db.queueExecute([{ qlik_cost: 100, powerbi_cost: 50, estimated_hours_saved: 10, actual_hours_saved: 12 }]);
      const result = await methods.getRoiSummary();
      expect(typeof result.totalQlikCost === "number" || typeof (result as any).totalCostSavings === "number").toBe(true);
    });
  });

  // ── adoption_analytics ────────────────────────────────────────────────────
  describe("getAdoptionAnalytics", () => {
    it("returns adoption analytics", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect((await methods.getAdoptionAnalytics())[0].id).toBe("1");
    });
  });

  describe("getAdoptionAnalyticsByJob", () => {
    it("returns analytics for a job", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getAdoptionAnalyticsByJob("j1"))?.jobId).toBe("j1");
    });
  });

  describe("createAdoptionAnalytics", () => {
    it("creates and returns analytics", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createAdoptionAnalytics({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateAdoptionAnalytics", () => {
    it("updates and returns analytics", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateAdoptionAnalytics("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteAdoptionAnalytics", () => {
    it("deletes analytics", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteAdoptionAnalytics("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("adoption_analytics");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteAdoptionAnalytics("missing")).toBe(false);
    });
  });

  // ── compliance_certifications ─────────────────────────────────────────────
  describe("getComplianceCertifications", () => {
    it("returns certifications", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect((await methods.getComplianceCertifications())[0].id).toBe("1");
    });
  });

  describe("getComplianceCertification", () => {
    it("returns a certification by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getComplianceCertification("1"))?.id).toBe("1");
    });
  });

  describe("createComplianceCertification", () => {
    it("creates and returns a certification", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createComplianceCertification({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("deleteComplianceCertification", () => {
    it("deletes a certification", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteComplianceCertification("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("compliance_certifications");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteComplianceCertification("missing")).toBe(false);
    });
  });

  // ── risk_scores ───────────────────────────────────────────────────────────
  describe("getRiskScores", () => {
    it("returns risk scores", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect((await methods.getRiskScores())[0].id).toBe("1");
    });
  });

  describe("getRiskScoreByJob", () => {
    it("returns risk score for a job", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getRiskScoreByJob("j1"))?.jobId).toBe("j1");
    });
  });

  describe("createRiskScore", () => {
    it("creates and returns a risk score", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1", overall_score: 50 });
      expect((await methods.createRiskScore({ jobId: "j1", overallScore: 50 } as any)).id).toBe("1");
    });
  });

  describe("deleteRiskScore", () => {
    it("deletes a risk score", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteRiskScore("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("risk_scores");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteRiskScore("missing")).toBe(false);
    });
  });

  describe("calculateRiskScore", () => {
    it("throws when job not found", async () => {
      mockStorage.getConversionJob.mockResolvedValueOnce(undefined);
      await expect(methods.calculateRiskScore("nope")).rejects.toThrow("Job not found");
    });

    it("creates new risk score when none exists", async () => {
      mockStorage.getConversionJob.mockResolvedValueOnce({ id: "j1", fieldCount: 10, recordCount: 1000, category: "standard", priority: "normal" });
      mockStorage.getDependenciesByJob.mockResolvedValueOnce([{ id: "d1" }]);
      mockStorage.getRiskScoreByJob.mockResolvedValueOnce(undefined);
      const created = { id: "s1", overallScore: 25 } as any;
      mockStorage.createRiskScore.mockResolvedValueOnce(created);
      const result = await methods.calculateRiskScore("j1");
      expect(result).toBe(created);
    });

    it("updates existing risk score", async () => {
      mockStorage.getConversionJob.mockResolvedValueOnce({ id: "j1", fieldCount: 10, recordCount: 1000, category: "regulatory", priority: "critical" });
      mockStorage.getDependenciesByJob.mockResolvedValueOnce([]);
      mockStorage.getRiskScoreByJob.mockResolvedValueOnce({ id: "s1", overallScore: 50 });
      const updated = { id: "s1", overallScore: 40 } as any;
      mockStorage.updateRiskScore.mockResolvedValueOnce(updated);
      const result = await methods.calculateRiskScore("j1");
      expect(result).toBe(updated);
    });
  });

  // ── communications ────────────────────────────────────────────────────────
  describe("getCommunications", () => {
    it("returns all communications", async () => {
      db.queueExecute([{ id: "1" }]);
      expect((await methods.getCommunications())[0].id).toBe("1");
    });
  });

  describe("getCommunication", () => {
    it("returns communication by id", async () => {
      db.queueTakeFirst({ id: "1" });
      expect((await methods.getCommunication("1"))?.id).toBe("1");
    });
  });

  describe("createCommunication", () => {
    it("creates and returns a communication", async () => {
      db.queueTakeFirstOrThrow({ id: "1" });
      expect((await methods.createCommunication({} as any)).id).toBe("1");
    });
  });

  describe("deleteCommunication", () => {
    it("deletes a communication", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteCommunication("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("communications");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteCommunication("missing")).toBe(false);
    });
  });

  // ── checklist_items ───────────────────────────────────────────────────────
  describe("getChecklistItems", () => {
    it("returns all checklist items when no filter", async () => {
      db.queueExecute([{ id: "1" }]);
      expect((await methods.getChecklistItems())[0].id).toBe("1");
    });

    it("returns filtered checklist items", async () => {
      db.queueExecute([{ id: "1", communication_id: "c1" }]);
      const result = await methods.getChecklistItems("c1");
      expect(result[0].id).toBe("1");
    });
  });

  describe("createChecklistItem", () => {
    it("creates and returns a checklist item", async () => {
      db.queueTakeFirstOrThrow({ id: "1" });
      expect((await methods.createChecklistItem({} as any)).id).toBe("1");
    });
  });

  describe("deleteChecklistItem", () => {
    it("deletes a checklist item", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteChecklistItem("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("checklist_items");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteChecklistItem("missing")).toBe(false);
    });
  });

  // ── training_schedules ────────────────────────────────────────────────────
  describe("getTrainingSchedules", () => {
    it("returns training schedules", async () => {
      db.queueExecute([{ id: "1" }]);
      expect((await methods.getTrainingSchedules())[0].id).toBe("1");
    });
  });

  describe("getTrainingSchedule", () => {
    it("returns a schedule by id", async () => {
      db.queueTakeFirst({ id: "1" });
      expect((await methods.getTrainingSchedule("1"))?.id).toBe("1");
    });
  });

  describe("createTrainingSchedule", () => {
    it("creates and returns a schedule", async () => {
      db.queueTakeFirstOrThrow({ id: "1" });
      expect((await methods.createTrainingSchedule({} as any)).id).toBe("1");
    });
  });

  describe("deleteTrainingSchedule", () => {
    it("deletes a schedule", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteTrainingSchedule("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("training_schedules");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteTrainingSchedule("missing")).toBe(false);
    });
  });
});
