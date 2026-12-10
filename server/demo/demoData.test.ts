/**
 * Demo-data loader unit tests: the compound sample-job predicate
 * (user-editable tag AND server-controlled submittedBy), seed idempotency
 * incl. the concurrent-call mutex, scoped removal, audit rows and the
 * cached presence probe. Storage + enqueue are mocked; the sample-app
 * builders, QVD parser, DAX translator and Section Access parser run for
 * real (they're pure).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../storage", () => ({
  storage: {
    getConversionJobs: vi.fn(),
    getConversionJob: vi.fn(),
    updateConversionJob: vi.fn(),
    createConversionJob: vi.fn(),
    deleteConversionJobs: vi.fn(),
    createAuditLog: vi.fn(),
    createExpression: vi.fn(),
    createSectionAccessRule: vi.fn(),
  },
}));

vi.mock("../routes/jobs", () => ({
  enqueueOrRun: vi.fn(() => Promise.resolve()),
}));

import { storage } from "../storage";
import { enqueueOrRun } from "../routes/jobs";
import {
  DEMO_DATA_TAG,
  DEMO_DATA_SUBMITTED_BY,
  getDemoDataStatus,
  seedDemoData,
  removeDemoData,
  demoDataPresent,
  invalidateDemoDataCache,
} from "./demoData";

const demoJob = (id: string, name = `Demo ${id}`) =>
  ({
    id,
    name,
    status: "completed",
    progress: 100,
    tags: [DEMO_DATA_TAG],
    submittedBy: DEMO_DATA_SUBMITTED_BY,
    isSampleData: true,
  }) as any;

const customerJob = (id: string) =>
  ({ id, name: `Customer ${id}`, status: "completed", progress: 100, tags: ["finance"] }) as any;

describe("demoData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateDemoDataCache();
    vi.mocked(storage.createConversionJob).mockImplementation(
      async (input: any) => ({ id: `created-${input.name}`, progress: 0, ...input }) as any,
    );
    vi.mocked(storage.deleteConversionJobs).mockResolvedValue(undefined as any);
    vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
    vi.mocked(storage.createExpression).mockImplementation(async (input: any) => ({ id: "x", ...input }) as any);
    vi.mocked(storage.createSectionAccessRule).mockImplementation(
      async (input: any) => ({ id: "sa", ...input }) as any,
    );
  });

  describe("getDemoDataStatus", () => {
    it("reports only jobs carrying the sample-data tag", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        demoJob("d1"),
        customerJob("c1"),
        { id: "n1", name: "No tags", status: "pending", progress: 0, tags: null } as any,
      ]);
      const status = await getDemoDataStatus();
      expect(status.present).toBe(true);
      expect(status.jobCount).toBe(1);
      expect(status.jobs.map((j) => j.id)).toEqual(["d1"]);
    });

    it("reports absent when nothing is tagged", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([customerJob("c1")]);
      const status = await getDemoDataStatus();
      expect(status).toEqual({ present: false, jobCount: 0, jobs: [] });
    });
  });

  describe("seedDemoData", () => {
    it("creates tagged jobs, enqueues each buffer, audits, and reports", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([customerJob("c1")]);

      const result = await seedDemoData({ userId: "u1", username: "admin", ipAddress: "1.2.3.4", userAgent: "vitest" });

      expect(result.alreadySeeded).toBe(false);
      if (result.alreadySeeded) throw new Error("unreachable");
      expect(result.jobs.length).toBeGreaterThanOrEqual(3);

      // Every created job is tagged and PHI-classified as deidentified.
      for (const call of vi.mocked(storage.createConversionJob).mock.calls) {
        const input = call[0] as any;
        expect(input.tags).toEqual([DEMO_DATA_TAG]);
        expect(input.dataClass).toBe("deidentified");
        expect(input.sourceFileType).toBe("qvf");
        expect(input.status).toBe("pending");
      }

      // One enqueue per created job, with a real buffer.
      expect(vi.mocked(enqueueOrRun).mock.calls.length).toBe(
        vi.mocked(storage.createConversionJob).mock.calls.length,
      );
      for (const call of vi.mocked(enqueueOrRun).mock.calls) {
        expect(Buffer.isBuffer(call[1])).toBe(true);
        expect((call[1] as Buffer).length).toBeGreaterThan(100);
      }

      // Audit row written with the seeded action + actor context.
      const audit = vi.mocked(storage.createAuditLog).mock.calls.at(-1)?.[0] as any;
      expect(audit.action).toBe("demo_data_seeded");
      expect(audit.username).toBe("admin");
      expect(audit.details.jobCount).toBe(result.jobs.length);

      // Expressions staged through the REAL translator, tied to their jobs,
      // with only legal enum values (schema-valid rows).
      const exprCalls = vi.mocked(storage.createExpression).mock.calls.map((c) => c[0] as any);
      expect(exprCalls.length).toBeGreaterThanOrEqual(15); // >=5 per app
      for (const e of exprCalls) {
        expect(typeof e.jobId).toBe("string");
        expect(e.qlikExpression.length).toBeGreaterThan(0);
        expect(typeof e.daxExpression).toBe("string");
        expect(["set_analysis", "aggregation", "script"]).toContain(e.expressionType);
        expect(["translated", "needs_review", "manual_required"]).toContain(e.translationStatus);
      }
      // The Peek() expression must come out of the translator as a
      // manual rewrite — locks the honesty chokepoint into the demo set.
      expect(exprCalls.some((e) => /Peek/.test(e.qlikExpression) && e.translationStatus === "manual_required")).toBe(true);

      // Section Access rules staged from the ED app's script via the real
      // parser, re-tagged to the created job (never left global).
      const saCalls = vi.mocked(storage.createSectionAccessRule).mock.calls.map((c) => c[0] as any);
      expect(saCalls.length).toBeGreaterThanOrEqual(2);
      for (const r of saCalls) expect(typeof r.jobId).toBe("string");
    });

    it("stamps translator outcomes into conversionReport so report surfaces match the expressions table", async () => {
      // The queue modal + /fidelity page read ONLY conversionReport JSON;
      // without the stamp they say "No expression conversions available"
      // while the converter library counts the same rows.
      vi.mocked(storage.getConversionJobs).mockResolvedValue([]);
      vi.mocked(storage.getConversionJob).mockImplementation(
        async (id: string) =>
          ({
            id,
            conversionReport: { engineField: "preserved", expressionConversions: [] },
          }) as any,
      );

      await seedDemoData({ username: "admin" });

      // The stamp is a bounded background poller (the inline conversion is
      // fire-and-forget) — drain it deterministically via the flush hook.
      const { flushPendingDemoStamps } = await import("./demoData");
      await flushPendingDemoStamps();

      expect(vi.mocked(storage.updateConversionJob).mock.calls.length).toBe(
        vi.mocked(storage.createConversionJob).mock.calls.length,
      );

      const updates = vi.mocked(storage.updateConversionJob).mock.calls.map(
        (c) => [c[0], (c[1] as any).conversionReport] as const,
      );

      const allRows = updates.flatMap(([, r]) => r.expressionConversions as any[]);
      expect(allRows.length).toBeGreaterThanOrEqual(15);
      for (const row of allRows) {
        // Report union has no "aggregation" — must be mapped to "expression".
        expect(["set_analysis", "script", "expression"]).toContain(row.type);
        expect(["success", "warning", "manual_review"]).toContain(row.status);
        expect(typeof row.original).toBe("string");
        expect(typeof row.converted).toBe("string");
      }
      // The Peek() honesty chokepoint survives into the report surface.
      expect(allRows.some((r) => /Peek/.test(r.original) && r.status === "manual_review")).toBe(true);

      for (const [, r] of updates) {
        // Engine-written report fields survive the merge.
        expect(r.engineField).toBe("preserved");
        const f = r.expressionFidelity;
        expect(f.total).toBe((r.expressionConversions as any[]).length);
        expect(f.autoTranslated + f.flagged).toBe(f.total);
      }
    });

    it("never overwrites engine-written expression rows in the report", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([]);
      vi.mocked(storage.getConversionJob).mockImplementation(
        async (id: string) =>
          ({
            id,
            conversionReport: {
              expressionConversions: [
                { original: "engine", converted: "engine", type: "expression", status: "success" },
              ],
            },
          }) as any,
      );

      await seedDemoData({ username: "admin" });
      // Drain the background stamper deterministically — it must decide
      // to do nothing.
      const { flushPendingDemoStamps } = await import("./demoData");
      await flushPendingDemoStamps();
      expect(storage.updateConversionJob).not.toHaveBeenCalled();
    });

    it("stamps nothing when the job vanishes mid-poll (sample data removed)", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([]);
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined as any);

      await seedDemoData({ username: "admin" });
      const { flushPendingDemoStamps } = await import("./demoData");
      await flushPendingDemoStamps();

      expect(storage.updateConversionJob).not.toHaveBeenCalled();
    });

    it("gives up loudly after the poll deadline when no report ever appears", async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        vi.mocked(storage.getConversionJobs).mockResolvedValue([]);
        // Job exists forever but the engine never writes a report.
        vi.mocked(storage.getConversionJob).mockImplementation(
          async (id: string) => ({ id, status: "pending", conversionReport: null }) as any,
        );

        // Don't await the seed before advancing: anything timer-based
        // inside it would deadlock under fake timers. Start it, drive the
        // clock past the 90s stamp deadline, THEN settle both.
        const seedP = seedDemoData({ username: "admin" });
        await vi.advanceTimersByTimeAsync(120_000);
        await seedP;
        await vi.advanceTimersByTimeAsync(120_000);
        const { flushPendingDemoStamps } = await import("./demoData");
        await flushPendingDemoStamps();

        expect(storage.updateConversionJob).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("expression stamp skipped"),
        );
      } finally {
        warn.mockRestore();
        vi.useRealTimers();
      }
    });

    it("a customer job spoofing BOTH string markers is never counted or deleted", async () => {
      // tags are user-editable via PATCH and submittedBy is a free-form
      // upload form field — a crafted upload can forge both. Only the
      // server-written is_sample_data column makes a job removable.
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        {
          id: "victim-1",
          name: "Real Cardiology App",
          status: "completed",
          progress: 100,
          tags: [DEMO_DATA_TAG],
          submittedBy: DEMO_DATA_SUBMITTED_BY,
          isSampleData: false,
        } as any,
      ]);

      const status = await getDemoDataStatus();
      expect(status.present).toBe(false);
      expect(status.jobCount).toBe(0);

      const removal = await removeDemoData({ username: "admin" });
      expect(removal.removed).toBe(0);
      expect(storage.deleteConversionJobs).not.toHaveBeenCalled();
    });

    it("concurrent seed calls create exactly one demo set", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([]);

      const [a, b] = await Promise.all([
        seedDemoData({ username: "admin" }),
        seedDemoData({ username: "admin" }),
      ]);

      // One real seed: 3 jobs, not 6, and a single seeded audit row.
      expect(vi.mocked(storage.createConversionJob).mock.calls.length).toBe(3);
      expect([a.alreadySeeded, b.alreadySeeded].sort()).toEqual([false, true]);
      const seedAudits = vi
        .mocked(storage.createAuditLog)
        .mock.calls.filter((c) => (c[0] as any).action === "demo_data_seeded");
      expect(seedAudits.length).toBe(1);
    });

    it("is idempotent — refuses to double-seed", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([demoJob("d1")]);

      const result = await seedDemoData({});

      expect(result.alreadySeeded).toBe(true);
      expect(storage.createConversionJob).not.toHaveBeenCalled();
      expect(enqueueOrRun).not.toHaveBeenCalled();
      expect(storage.createAuditLog).not.toHaveBeenCalled();
    });
  });

  describe("removeDemoData", () => {
    it("deletes exactly the tagged jobs and audits the removal", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        demoJob("d1", "Cardiology KPI Dashboard"),
        demoJob("d2", "ED Throughput"),
        customerJob("c1"),
      ]);

      const result = await removeDemoData({ username: "admin" });

      expect(result.removed).toBe(2);
      expect(storage.deleteConversionJobs).toHaveBeenCalledWith(["d1", "d2"]);
      const audit = vi.mocked(storage.createAuditLog).mock.calls.at(-1)?.[0] as any;
      expect(audit.action).toBe("demo_data_removed");
      expect(audit.details.names).toEqual(["Cardiology KPI Dashboard", "ED Throughput"]);
    });

    it("is a no-op when nothing is loaded", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([customerJob("c1")]);

      const result = await removeDemoData({});

      expect(result).toEqual({ removed: 0, names: [] });
      expect(storage.deleteConversionJobs).not.toHaveBeenCalled();
      expect(storage.createAuditLog).not.toHaveBeenCalled();
    });
  });

  describe("demoDataPresent (portal-status probe)", () => {
    it("caches the result within the TTL", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([demoJob("d1")]);

      expect(await demoDataPresent()).toBe(true);
      expect(await demoDataPresent()).toBe(true);
      expect(storage.getConversionJobs).toHaveBeenCalledTimes(1);
    });

    it("re-probes after invalidation (seed/remove call it)", async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([]);
      expect(await demoDataPresent()).toBe(false);

      vi.mocked(storage.getConversionJobs).mockResolvedValue([demoJob("d1")]);
      invalidateDemoDataCache();
      expect(await demoDataPresent()).toBe(true);
      expect(storage.getConversionJobs).toHaveBeenCalledTimes(2);
    });
  });
});
