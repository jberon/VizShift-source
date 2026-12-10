/**
 * SQL Server / Kysely-shape unit tests for `createAnalysisMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock, queueRawSql } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createAnalysisMethods } from "./analysis";

describe("createAnalysisMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createAnalysisMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createAnalysisMethods(db as any);
  });

  // ── validation_rules ──────────────────────────────────────────────────────
  describe("getValidationRules", () => {
    it("returns mapped validation rules", async () => {
      db.queueExecute([{ id: "1", job_id: "j1", name: "R1", validation_type: "row_count" }]);
      const result = await methods.getValidationRules();
      expect(result[0].id).toBe("1");
    });
  });

  describe("getValidationRulesByJob", () => {
    it("returns rules for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "j1", name: "R1", validation_type: "row_count" }]);
      const result = await methods.getValidationRulesByJob("j1");
      expect(result[0].jobId).toBe("j1");
    });
  });

  describe("getValidationRule", () => {
    it("returns a rule by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", name: "R1", validation_type: "row_count" });
      expect((await methods.getValidationRule("1"))?.id).toBe("1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getValidationRule("x")).toBeUndefined();
    });
  });

  describe("createValidationRule", () => {
    it("creates and returns a rule", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1", name: "New", validation_type: "row_count" });
      const result = await methods.createValidationRule({ jobId: "j1", name: "New", validationType: "row_count" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("updateValidationRule", () => {
    it("updates and returns a rule", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", name: "Updated", validation_type: "row_count" });
      const result = await methods.updateValidationRule("1", { name: "Updated" } as any);
      expect(result?.name).toBe("Updated");
    });
  });

  describe("deleteValidationRule", () => {
    it("deletes a rule", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteValidationRule("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("validation_rules");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteValidationRule("missing")).toBe(false);
    });
  });

  // ── validation_results ────────────────────────────────────────────────────
  describe("getValidationResults", () => {
    it("returns results for a rule", async () => {
      db.queueExecute([{ id: "1", rule_id: "r1", status: "passed" }]);
      const result = await methods.getValidationResults("r1");
      expect(result[0].ruleId).toBe("r1");
    });
  });

  describe("createValidationResult", () => {
    it("creates and returns a result", async () => {
      db.queueTakeFirstOrThrow({ id: "1", rule_id: "r1", status: "passed" });
      const result = await methods.createValidationResult({ ruleId: "r1", status: "passed" } as any);
      expect(result.id).toBe("1");
    });
  });

  // ── Task #14: regenerate / summary ────────────────────────────────────────
  describe("regenerateAutoValidationRules", () => {
    it("deletes only source='auto' rows then bulk-inserts the new set in one transaction", async () => {
      // Delete result, then insert result.
      db.queueAny({ numDeletedRows: 3n });
      db.queueAny([]); // insert .execute()
      const out = await methods.regenerateAutoValidationRules("j1", [
        { jobId: "ignored", name: "auto:row_count:T", validationType: "row_count" } as any,
        { jobId: "ignored", name: "auto:null_check:F", validationType: "null_check" } as any,
      ]);
      expect(out).toEqual({ deleted: 3, created: 2 });

      const deleteCap = db.captures.find((c) => c.op === "delete" && c.table === "validation_rules");
      expect(deleteCap).toBeDefined();
      // 2 where calls: job_id=j1 + source=auto. Manual rules untouched.
      const wheres = deleteCap!.wheres.map((args: any[]) => [args[0], args[1], args[2]]);
      expect(wheres).toEqual(expect.arrayContaining([
        ["job_id", "=", "j1"],
        ["source", "=", "auto"],
      ]));

      const insertCap = db.captures.find((c) => c.op === "insert" && c.table === "validation_rules");
      expect(insertCap).toBeDefined();
      const rows = insertCap!.values as any[];
      expect(rows).toHaveLength(2);
      // jobId is forced to the param, source forced to 'auto'.
      for (const r of rows) {
        expect(r.job_id).toBe("j1");
        expect(r.source).toBe("auto");
      }
    });

    it("when given an empty rule list, deletes the prior auto rules and inserts nothing", async () => {
      db.queueAny({ numDeletedRows: 5n });
      const out = await methods.regenerateAutoValidationRules("j2", []);
      expect(out).toEqual({ deleted: 5, created: 0 });
      const insertCap = db.captures.find((c) => c.op === "insert" && c.table === "validation_rules");
      expect(insertCap).toBeUndefined();
    });
  });

  describe("getValidationSuiteSummary", () => {
    it("returns auto/manual/total counts grouped client-side", async () => {
      db.queueExecute([
        { source: "auto" }, { source: "auto" }, { source: "auto" },
        { source: "manual" }, { source: "manual" },
      ]);
      const s = await methods.getValidationSuiteSummary("j1");
      expect(s).toEqual({ auto: 3, manual: 2, total: 5 });
    });

    it("returns zeros when the job has no rules", async () => {
      db.queueExecute([]);
      const s = await methods.getValidationSuiteSummary("j1");
      expect(s).toEqual({ auto: 0, manual: 0, total: 0 });
    });
  });

  // Task #14 — N+1-fix replacement for the per-job summary fan-out.
  describe("getValidationSuiteAggregate", () => {
    it("coerces SQL Server numeric/string columns and treats null source as manual", async () => {
      // SUM/COUNT come back as `string` from tedious for big-int paths; the
      // method must coerce safely and expose a number contract.
      queueRawSql({
        rows: [{
          auto_rules_total: "42",
          manual_rules_total: 7,
          jobs_with_auto_suite: "5",
        }],
      });
      const out = await methods.getValidationSuiteAggregate();
      expect(out).toEqual({
        autoRulesTotal: 42,
        manualRulesTotal: 7,
        jobsWithAutoSuite: 5,
      });
    });

    it("returns all zeros when there are no completed jobs (empty result row)", async () => {
      // Empty join → SUMs come back NULL, COUNT comes back 0. The method
      // must not crash on the missing row either.
      queueRawSql({
        rows: [{
          auto_rules_total: null,
          manual_rules_total: null,
          jobs_with_auto_suite: 0,
        }],
      });
      const out = await methods.getValidationSuiteAggregate();
      expect(out).toEqual({
        autoRulesTotal: 0,
        manualRulesTotal: 0,
        jobsWithAutoSuite: 0,
      });
    });

    it("survives a totally empty rowset (defensive — should never happen with COUNT)", async () => {
      queueRawSql({ rows: [] });
      const out = await methods.getValidationSuiteAggregate();
      expect(out).toEqual({
        autoRulesTotal: 0,
        manualRulesTotal: 0,
        jobsWithAutoSuite: 0,
      });
    });
  });

  // ── section_access_rules ──────────────────────────────────────────────────
  describe("getSectionAccessRules", () => {
    it("returns all section access rules", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect(await methods.getSectionAccessRules()).toHaveLength(1);
    });
  });

  describe("getSectionAccessRule", () => {
    it("returns a rule by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getSectionAccessRule("1"))?.id).toBe("1");
    });
  });

  describe("createSectionAccessRule", () => {
    it("creates and returns a rule", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createSectionAccessRule({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateSectionAccessRule", () => {
    it("updates and returns a rule", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateSectionAccessRule("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteSectionAccessRule", () => {
    it("deletes a rule", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteSectionAccessRule("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("section_access_rules");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteSectionAccessRule("missing")).toBe(false);
    });
  });

  // ── rls_mappings ──────────────────────────────────────────────────────────
  describe("getRlsMappings", () => {
    it("returns all RLS mappings", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect(await methods.getRlsMappings()).toHaveLength(1);
    });
  });

  describe("getRlsMapping", () => {
    it("returns a mapping by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getRlsMapping("1"))?.id).toBe("1");
    });
  });

  describe("createRlsMapping", () => {
    it("creates and returns a mapping", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createRlsMapping({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateRlsMapping", () => {
    it("updates and returns a mapping", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateRlsMapping("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteRlsMapping", () => {
    it("deletes a mapping", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteRlsMapping("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("rls_mappings");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteRlsMapping("missing")).toBe(false);
    });
  });

  // ── load_scripts ──────────────────────────────────────────────────────────
  describe("getLoadScripts", () => {
    it("returns all load scripts", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect(await methods.getLoadScripts()).toHaveLength(1);
    });
  });

  describe("getLoadScript", () => {
    it("returns a script by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getLoadScript("1"))?.id).toBe("1");
    });
  });

  describe("createLoadScript", () => {
    it("creates and returns a script", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createLoadScript({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateLoadScript", () => {
    it("updates and returns a script", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateLoadScript("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteLoadScript", () => {
    it("deletes a script", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteLoadScript("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("load_scripts");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteLoadScript("missing")).toBe(false);
    });
  });

  // ── script_transformations ────────────────────────────────────────────────
  describe("getScriptTransformations", () => {
    it("returns transformations for a script", async () => {
      db.queueExecute([{ id: "1", script_id: "s1" }]);
      expect((await methods.getScriptTransformations("s1"))[0].scriptId).toBe("s1");
    });
  });

  describe("createScriptTransformation", () => {
    it("creates and returns a transformation", async () => {
      db.queueTakeFirstOrThrow({ id: "1", script_id: "s1" });
      expect((await methods.createScriptTransformation({ scriptId: "s1" } as any)).id).toBe("1");
    });
  });

  describe("updateScriptTransformation", () => {
    it("updates and returns a transformation", async () => {
      db.queueTakeFirst({ id: "1", script_id: "s1" });
      expect((await methods.updateScriptTransformation("1", {} as any))?.id).toBe("1");
    });
  });

  // ── data_lineage ──────────────────────────────────────────────────────────
  describe("getDataLineage", () => {
    it("returns lineage for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect((await methods.getDataLineage("j1"))[0].jobId).toBe("j1");
    });
  });

  describe("createDataLineage", () => {
    it("creates and returns a lineage entry", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createDataLineage({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  // ── visual_mappings ───────────────────────────────────────────────────────
  describe("getVisualMappings", () => {
    it("returns visual mappings for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect((await methods.getVisualMappings("j1"))[0].jobId).toBe("j1");
    });
  });

  describe("getVisualMapping", () => {
    it("returns one visual mapping by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getVisualMapping("1"))?.jobId).toBe("j1");
    });

    it("returns undefined when the visual mapping does not exist", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getVisualMapping("missing")).toBeUndefined();
    });
  });

  describe("createVisualMapping", () => {
    it("creates and returns a visual mapping", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createVisualMapping({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateVisualMapping", () => {
    it("updates and returns a visual mapping", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateVisualMapping("1", {} as any))?.id).toBe("1");
    });
  });

  // ── theme_definitions ─────────────────────────────────────────────────────
  describe("getThemeDefinitions", () => {
    it("returns themes for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect((await methods.getThemeDefinitions("j1"))[0].jobId).toBe("j1");
    });
  });

  describe("getThemeDefinition", () => {
    it("returns one theme by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", name: "Brand" });
      expect((await methods.getThemeDefinition("1"))?.jobId).toBe("j1");
    });

    it("returns undefined when the theme does not exist", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getThemeDefinition("missing")).toBeUndefined();
    });
  });

  describe("createThemeDefinition", () => {
    it("creates and returns a theme", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createThemeDefinition({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateThemeDefinition", () => {
    it("updates and returns a theme", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateThemeDefinition("1", {} as any))?.id).toBe("1");
    });
  });

  // ── model_analysis ────────────────────────────────────────────────────────
  describe("getModelAnalysis", () => {
    it("returns analysis for a job", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      const result = await methods.getModelAnalysis("j1");
      expect(result?.jobId).toBe("j1");
    });
  });

  describe("getModelAnalysisById", () => {
    it("returns one analysis by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getModelAnalysisById("1"))?.jobId).toBe("j1");
    });

    it("returns undefined when the analysis does not exist", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getModelAnalysisById("missing")).toBeUndefined();
    });
  });

  describe("createModelAnalysis", () => {
    it("creates and returns analysis", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createModelAnalysis({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateModelAnalysis", () => {
    it("updates and returns analysis", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateModelAnalysis("1", {} as any))?.id).toBe("1");
    });
  });

  // ── optimization_recommendations ──────────────────────────────────────────
  describe("getOptimizationRecommendations", () => {
    it("returns recommendations for an analysis", async () => {
      db.queueExecute([{ id: "1", analysis_id: "a1" }]);
      expect((await methods.getOptimizationRecommendations("a1"))[0].analysisId).toBe("a1");
    });
  });

  describe("getOptimizationRecommendation", () => {
    it("returns one recommendation by id", async () => {
      db.queueTakeFirst({ id: "1", analysis_id: "a1" });
      expect((await methods.getOptimizationRecommendation("1"))?.analysisId).toBe("a1");
    });

    it("returns undefined when the recommendation does not exist", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getOptimizationRecommendation("missing")).toBeUndefined();
    });
  });

  describe("createOptimizationRecommendation", () => {
    it("creates and returns a recommendation", async () => {
      db.queueTakeFirstOrThrow({ id: "1", analysis_id: "a1" });
      expect((await methods.createOptimizationRecommendation({ analysisId: "a1" } as any)).id).toBe("1");
    });
  });

  describe("updateOptimizationRecommendation", () => {
    it("updates and returns a recommendation", async () => {
      db.queueTakeFirst({ id: "1", analysis_id: "a1" });
      expect((await methods.updateOptimizationRecommendation("1", {} as any))?.id).toBe("1");
    });
  });

  // ── regression_tests ──────────────────────────────────────────────────────
  describe("getRegressionTests", () => {
    it("returns all regression tests", async () => {
      db.queueExecute([{ id: "1", job_id: "j1" }]);
      expect(await methods.getRegressionTests()).toHaveLength(1);
    });
  });

  describe("getRegressionTest", () => {
    it("returns a test by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getRegressionTest("1"))?.id).toBe("1");
    });
  });

  describe("createRegressionTest", () => {
    it("creates and returns a test", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1" });
      expect((await methods.createRegressionTest({ jobId: "j1" } as any)).id).toBe("1");
    });
  });

  describe("updateRegressionTest", () => {
    it("updates and returns a test", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.updateRegressionTest("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteRegressionTest", () => {
    it("deletes a test", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteRegressionTest("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("regression_tests");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteRegressionTest("missing")).toBe(false);
    });
  });

  // ── test_runs ─────────────────────────────────────────────────────────────
  describe("getTestRuns", () => {
    it("returns test runs for a test", async () => {
      db.queueExecute([{ id: "1", test_id: "t1" }]);
      expect((await methods.getTestRuns("t1"))[0].testId).toBe("t1");
    });
  });

  // ── test_schedules ────────────────────────────────────────────────────────
  describe("getTestSchedules", () => {
    it("returns all test schedules", async () => {
      db.queueExecute([{ id: "1" }]);
      expect(await methods.getTestSchedules()).toHaveLength(1);
    });
  });

  describe("getTestSchedule", () => {
    it("returns one schedule by id", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1" });
      expect((await methods.getTestSchedule("1"))?.jobId).toBe("j1");
    });

    it("returns undefined when the schedule does not exist", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getTestSchedule("missing")).toBeUndefined();
    });
  });

  describe("createTestSchedule", () => {
    it("creates and returns a schedule", async () => {
      db.queueTakeFirstOrThrow({ id: "1" });
      expect((await methods.createTestSchedule({} as any)).id).toBe("1");
    });
  });

  describe("updateTestSchedule", () => {
    it("updates and returns a schedule", async () => {
      db.queueTakeFirst({ id: "1" });
      expect((await methods.updateTestSchedule("1", {} as any))?.id).toBe("1");
    });
  });

  describe("deleteTestSchedule", () => {
    it("deletes a schedule", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteTestSchedule("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("test_schedules");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteTestSchedule("missing")).toBe(false);
    });
  });
});
