/**
 * Behavior tests for `applyAutopilot` — the governed auto-advance orchestrator.
 *
 * These lock in the safety contract the worker relies on:
 *   - it only advances zero-touch-ready jobs, only forward, only up to the
 *     configured ceiling;
 *   - it drives every move through the real `transition()` service;
 *   - it NEVER throws — a failed/raced transition yields partial progress at
 *     worst, never a thrown error that could wedge the committed terminal state.
 *
 * Dependencies are mocked so this stays a fast unit test (no DB).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../storage", () => ({
  storage: { getConversionJob: vi.fn() },
}));
vi.mock("./conversionApproval", () => ({
  transition: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./conversionTriage", () => ({
  triageJob: vi.fn(),
}));
vi.mock("./autopilotSettings", () => ({
  loadAutopilotConfig: vi.fn(),
}));

import { applyAutopilot } from "./autopilot";
import { storage } from "../storage";
import { transition } from "./conversionApproval";
import { appendAuditLog } from "../audit/chain";
import { triageJob } from "./conversionTriage";
import { loadAutopilotConfig } from "./autopilotSettings";

const AUTO_READY = {
  verdict: "auto_ready" as const,
  reasons: [] as string[],
  signals: { expressionsFlagged: 0, visualsPlaceholder: 0, dataSourcesManual: 0, errors: 0 },
};
const NEEDS_REVIEW = {
  verdict: "needs_review" as const,
  reasons: ["1 expression needs manual rewrite"],
  signals: { expressionsFlagged: 1, visualsPlaceholder: 0, dataSourcesManual: 0, errors: 0 },
};

function jobIn(approvalState: string) {
  return { id: "j1", status: "completed", conversionReport: {}, approvalState };
}

beforeEach(() => {
  vi.clearAllMocks();
  (transition as any).mockResolvedValue(undefined);
  (appendAuditLog as any).mockResolvedValue(undefined);
});

describe("applyAutopilot — skip conditions", () => {
  it("skips when disabled (via loaded config)", async () => {
    (loadAutopilotConfig as any).mockResolvedValue({
      configured: false,
      config: { enabled: false, target: "submitted" },
      updatedAt: null,
      updatedBy: null,
    });
    const out = await applyAutopilot("j1");
    expect(out).toEqual({ applied: false, reason: "autopilot_disabled" });
    expect(transition).not.toHaveBeenCalled();
  });

  it("skips when the job is gone", async () => {
    (storage.getConversionJob as any).mockResolvedValue(null);
    const out = await applyAutopilot("j1", { config: { enabled: true, target: "submitted" } });
    expect(out).toEqual({ applied: false, reason: "job_not_found" });
    expect(transition).not.toHaveBeenCalled();
  });

  it("skips when triage is not auto_ready", async () => {
    (storage.getConversionJob as any).mockResolvedValue(jobIn("draft"));
    (triageJob as any).mockReturnValue(NEEDS_REVIEW);
    const out = await applyAutopilot("j1", { config: { enabled: true, target: "reviewed" } });
    expect(out).toEqual({ applied: false, reason: "not_auto_ready", verdict: "needs_review" });
    expect(transition).not.toHaveBeenCalled();
  });

  it("skips when already at/past the ceiling", async () => {
    (storage.getConversionJob as any).mockResolvedValue(jobIn("submitted"));
    (triageJob as any).mockReturnValue(AUTO_READY);
    const out = await applyAutopilot("j1", { config: { enabled: true, target: "submitted" } });
    expect(out).toEqual({ applied: false, reason: "already_at_or_past_target", verdict: "auto_ready" });
    expect(transition).not.toHaveBeenCalled();
  });

  it("passes job.status to triage so a non-completed job never advances", async () => {
    (storage.getConversionJob as any).mockResolvedValue({
      id: "j1",
      status: "processing",
      conversionReport: {},
      approvalState: "draft",
    });
    // A non-completed job cannot be zero-touch ready — triage rules that out.
    (triageJob as any).mockReturnValue(NEEDS_REVIEW);
    const out = await applyAutopilot("j1", { config: { enabled: true, target: "reviewed" } });
    expect(triageJob).toHaveBeenCalledWith(expect.objectContaining({ status: "processing" }));
    expect(out).toMatchObject({ applied: false, reason: "not_auto_ready" });
    expect(transition).not.toHaveBeenCalled();
  });

  it("never advances a terminal (approved) job", async () => {
    (storage.getConversionJob as any).mockResolvedValue(jobIn("approved"));
    (triageJob as any).mockReturnValue(AUTO_READY);
    const out = await applyAutopilot("j1", { config: { enabled: true, target: "reviewed" } });
    expect(out.applied).toBe(false);
    expect(transition).not.toHaveBeenCalled();
  });
});

describe("applyAutopilot — happy path", () => {
  it("walks draft → reviewed through transition() and writes one audit anchor", async () => {
    (storage.getConversionJob as any).mockResolvedValue(jobIn("draft"));
    (triageJob as any).mockReturnValue(AUTO_READY);

    const out = await applyAutopilot("j1", {
      config: { enabled: true, target: "reviewed" },
      ipAddress: "10.0.0.1",
      userAgent: "worker",
    });

    expect(out).toMatchObject({ applied: true, from: "draft", to: "reviewed" });
    expect(transition).toHaveBeenCalledTimes(2);
    expect((transition as any).mock.calls[0][0]).toMatchObject({ to: "submitted", actor: { userId: null, username: "auto-pilot" } });
    expect((transition as any).mock.calls[1][0]).toMatchObject({ to: "reviewed" });
    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "autopilot_advanced", userId: null }),
    );
  });

  it("stops exactly at the `submitted` ceiling (one step, never reviewed)", async () => {
    (storage.getConversionJob as any).mockResolvedValue(jobIn("draft"));
    (triageJob as any).mockReturnValue(AUTO_READY);

    const out = await applyAutopilot("j1", { config: { enabled: true, target: "submitted" } });

    expect(out).toMatchObject({ applied: true, to: "submitted" });
    expect(transition).toHaveBeenCalledTimes(1);
    expect((transition as any).mock.calls[0][0]).toMatchObject({ to: "submitted" });
  });
});

describe("applyAutopilot — never throws (worker-safety contract)", () => {
  it("swallows a raced/failed transition mid-walk (partial progress, no throw)", async () => {
    (storage.getConversionJob as any).mockResolvedValue(jobIn("draft"));
    (triageJob as any).mockReturnValue(AUTO_READY);
    (transition as any)
      .mockResolvedValueOnce(undefined) // draft -> submitted succeeds
      .mockRejectedValueOnce(new Error("state changed under us")); // submitted -> reviewed loses the race

    const out = await applyAutopilot("j1", { config: { enabled: true, target: "reviewed" } });

    expect(out).toEqual({ applied: false, reason: "error" });
    expect(transition).toHaveBeenCalledTimes(2); // first step did happen
    expect(appendAuditLog).not.toHaveBeenCalled(); // no false "advanced" anchor
  });

  it("swallows a storage failure and returns {applied:false} rather than throwing", async () => {
    (storage.getConversionJob as any).mockRejectedValue(new Error("db down"));
    const out = await applyAutopilot("j1", { config: { enabled: true, target: "submitted" } });
    expect(out).toEqual({ applied: false, reason: "error" });
  });
});
