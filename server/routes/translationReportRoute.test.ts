/**
 * Sprint #14 — Tests for the Express wiring of the translation-report
 * endpoint (the *route* layer, not the pure helpers — those are covered
 * by translationReport.test.ts).
 *
 * Verifies:
 *   - 404 when the job id doesn't exist
 *   - JSON shape on success
 *   - CSV branch when ?format=csv, with content-type + filename header
 *   - filename is sanitized (job names can contain slashes or spaces)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

const { getConversionJobMock } = vi.hoisted(() => ({
  getConversionJobMock: vi.fn(),
}));
vi.mock("../storage", () => ({
  storage: {
    getConversionJob: getConversionJobMock,
    // Task #416: the CSV branch audits the export before sending bytes.
    createAuditLog: vi.fn(async () => ({})),
  },
}));

// errorHandler.ts pulls in `log` from server/index.ts, which triggers
// the entire server bootstrap. Replace asyncHandler with the identity
// wrapper so we can test the route in isolation.
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

// The route is guarded by requireAuth + requireScope (threat-model G1/G2).
// This suite exercises the JSON/CSV wiring, so stub both to pass-throughs —
// dedicated auth/scope enforcement is covered by the middleware's own tests.
vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../middleware/scope", () => ({
  requireScope: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  scopeFromRequest: () => ({}),
}));

import { registerTranslationReportRoutes } from "./translationReport";

function makeApp() {
  const app = express();
  registerTranslationReportRoutes(app);
  return app;
}

const jobFixture = {
  id: "job-1",
  name: "Q1 Sales / 2025",
  conversionReport: {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 0,
    },
    expressionConversions: [
      {
        original: "Sum(Sales)",
        converted: "SUM([Sales])",
        type: "expression",
        status: "success",
      },
    ],
  },
};

beforeEach(() => {
  getConversionJobMock.mockReset();
});

describe("GET /api/jobs/:id/translation-report", () => {
  it("returns 404 when the job is missing", async () => {
    getConversionJobMock.mockResolvedValue(null);
    const res = await request(makeApp()).get("/api/jobs/missing/translation-report");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Job not found");
  });

  it("returns JSON with rows when no format is requested", async () => {
    getConversionJobMock.mockResolvedValue(jobFixture);
    const res = await request(makeApp()).get("/api/jobs/job-1/translation-report");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(Array.isArray(res.body.rows)).toBe(true);
    expect(res.body.rows.length).toBe(1);
  });

  it("returns CSV with a sanitized filename when format=csv", async () => {
    getConversionJobMock.mockResolvedValue(jobFixture);
    const res = await request(makeApp())
      .get("/api/jobs/job-1/translation-report")
      .query({ format: "csv" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    // "Q1 Sales / 2025" → slashes/spaces sanitized to underscores
    expect(res.headers["content-disposition"]).toContain("Q1_Sales___2025_translation_report.csv");
    // CSV body has a header row then at least one data row
    const lines = res.text.trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(2);
  });

  it("CSV branch is case-insensitive on the format parameter", async () => {
    getConversionJobMock.mockResolvedValue(jobFixture);
    const res = await request(makeApp())
      .get("/api/jobs/job-1/translation-report")
      .query({ format: "CSV" });
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
  });
});
