import { describe, it, expect } from "vitest";
import { planAutopilotPath } from "./autopilot";
import { autopilotConfigSchema, DEFAULT_AUTOPILOT_CONFIG } from "./autopilotSettings";

describe("planAutopilotPath", () => {
  it("draft → submitted ceiling yields exactly one step", () => {
    expect(planAutopilotPath("draft", "submitted")).toEqual(["submitted"]);
  });

  it("draft → reviewed ceiling yields two ordered steps", () => {
    expect(planAutopilotPath("draft", "reviewed")).toEqual(["submitted", "reviewed"]);
  });

  it("submitted → reviewed ceiling yields one step", () => {
    expect(planAutopilotPath("submitted", "reviewed")).toEqual(["reviewed"]);
  });

  it("stops at the ceiling — submitted ceiling never advances to reviewed", () => {
    expect(planAutopilotPath("draft", "submitted")).not.toContain("reviewed");
  });

  it("is a no-op when already at the ceiling", () => {
    expect(planAutopilotPath("submitted", "submitted")).toEqual([]);
    expect(planAutopilotPath("reviewed", "reviewed")).toEqual([]);
  });

  it("never advances a job that is already past the ceiling", () => {
    expect(planAutopilotPath("reviewed", "submitted")).toEqual([]);
  });

  it("never touches terminal jobs (approved / rejected)", () => {
    expect(planAutopilotPath("approved", "reviewed")).toEqual([]);
    expect(planAutopilotPath("rejected", "submitted")).toEqual([]);
  });
});

describe("autopilotConfigSchema", () => {
  it("accepts the conservative default (off, submitted)", () => {
    expect(autopilotConfigSchema.parse(DEFAULT_AUTOPILOT_CONFIG)).toEqual({
      enabled: false,
      target: "submitted",
    });
  });

  it("accepts reviewed as the furthest valid ceiling", () => {
    expect(autopilotConfigSchema.parse({ enabled: true, target: "reviewed" })).toEqual({
      enabled: true,
      target: "reviewed",
    });
  });

  it("rejects `approved` as a ceiling — approval must stay human", () => {
    expect(autopilotConfigSchema.safeParse({ enabled: true, target: "approved" }).success).toBe(false);
  });

  it("rejects malformed types", () => {
    expect(autopilotConfigSchema.safeParse({ enabled: "yes", target: "submitted" }).success).toBe(false);
  });
});
