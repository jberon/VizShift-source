import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import { registerStorageModeRoutes } from "../storageMode";
import { storage } from "../../storage";
import { appendAuditLog } from "../../audit/chain";

vi.mock("../../storage", () => ({
  storage: {
    getConversionJob: vi.fn(),
    updateConversionJob: vi.fn(),
  },
}));
vi.mock("../../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../middleware/auth", () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    (req as unknown as { user: { id: string; username: string; role: string } }).user = {
      id: "u1",
      username: "analyst",
      role: "analyst",
    };
    next();
  },
  requireMinRole: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
  requireRole: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
}));

function makeApp() {
  const app = express();
  app.use(express.json());
  registerStorageModeRoutes(app);
  return app;
}

const baseRecs = [
  {
    tableName: "Sales",
    recommendedMode: "dual" as const,
    sourceKind: "sql_server",
    recordCount: 5_000_000,
    reasonCode: "row_count_in_composite_band",
    rationale: "ok",
    foldingWarnings: [],
  },
  {
    tableName: "Files",
    recommendedMode: "import" as const,
    sourceKind: "qvd",
    recordCount: null,
    reasonCode: "source_not_foldable",
    rationale: "no",
    foldingWarnings: [],
  },
  {
    tableName: "Computed",
    recommendedMode: "dual" as const,
    sourceKind: "sql_server",
    recordCount: 5_000_000,
    reasonCode: "row_count_in_composite_band",
    rationale: "ok",
    foldingWarnings: ["1 computed projection may not fold"],
  },
];

describe("Task #133 — PUT /api/jobs/:id/storage-mode-decisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when job not found", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    const r = await request(makeApp())
      .put("/api/jobs/missing/storage-mode-decisions")
      .send({ decisions: { Sales: { mode: "import" } } });
    expect(r.status).toBe(404);
  });

  it("400s on garbage payload", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({ decisions: { Sales: { mode: "garbage" } } });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("INVALID_DECISIONS");
  });

  it("rejects DirectQuery on a non-foldable source", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({ decisions: { Files: { mode: "direct_query" } } });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("NO_VALID_RECOMMENDATIONS");
    expect(r.body.rejected).toEqual(["Files#source_not_foldable"]);
  });

  it("rejects unknown table names", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({ decisions: { NotATable: { mode: "import" } } });
    expect(r.status).toBe(400);
    expect(r.body.rejected).toEqual(["NotATable"]);
  });

  it("persists valid decisions, audits, and returns counts", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({
        decisions: {
          Sales: { mode: "direct_query" },
          Files: { mode: "import" },
        },
      });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.count).toBe(2);
    expect(storage.updateConversionJob).toHaveBeenCalledWith("j1", {
      conversionReport: expect.objectContaining({
        storageModeDecisions: {
          Sales: { mode: "direct_query" },
          Files: { mode: "import" },
        },
      }),
    });
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "storage_mode_decisions_updated",
        jobId: "j1",
      }),
    );
  });

  it("rejects DirectQuery/Composite when folding warnings are unacknowledged", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({ decisions: { Computed: { mode: "direct_query" } } });
    expect(r.status).toBe(400);
    expect(r.body.rejected).toEqual(["Computed#folding_warnings_unacknowledged"]);
  });

  it("accepts DirectQuery/Composite when folding warnings are acknowledged", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({
        decisions: { Computed: { mode: "direct_query" } },
        acknowledgeFoldingWarnings: { Computed: true },
      });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "storage_mode_decisions_updated",
        details: expect.objectContaining({
          acknowledgedFoldingWarnings: ["Computed"],
        }),
      }),
    );
  });

  it("hard-caps at 200 decisions", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: "j1",
      conversionReport: { storageModeRecommendations: baseRecs },
    });
    const decisions: Record<string, { mode: "import" }> = {};
    for (let i = 0; i < 201; i++) decisions[`T${i}`] = { mode: "import" };
    const r = await request(makeApp())
      .put("/api/jobs/j1/storage-mode-decisions")
      .send({ decisions });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("TOO_MANY_DECISIONS");
  });
});
