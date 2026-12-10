import { describe, it, expect } from "vitest";
import { evaluateValidationRule } from "./validationEvaluator";

describe("evaluateValidationRule (honest, deterministic)", () => {
  it("returns pending (never fabricated) when no values are available", () => {
    const r = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: null },
      {},
    );
    expect(r.status).toBe("pending");
    expect(r.sourceValue).toBeNull();
    expect(r.targetValue).toBeNull();
    expect(r.errorMessage).toMatch(/not executed/i);
  });

  it("returns pending when only one side is available", () => {
    const r = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: null },
      { sourceValue: 100 },
    );
    expect(r.status).toBe("pending");
    expect(r.sourceValue).toBe("100");
    expect(r.targetValue).toBeNull();
  });

  it("treats blank/whitespace values as absent (pending, not a fabricated fail)", () => {
    const oneBlank = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: 0 },
      { sourceValue: "", targetValue: "100" },
    );
    expect(oneBlank.status).toBe("pending");
    expect(oneBlank.sourceValue).toBeNull();

    const bothBlank = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: 0 },
      { sourceValue: "   ", targetValue: "" },
    );
    expect(bothBlank.status).toBe("pending");
    expect(bothBlank.errorMessage).toMatch(/no measured values/i);
  });

  it("passes on an exact numeric match", () => {
    const r = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: 0 },
      { sourceValue: 4200, targetValue: 4200 },
    );
    expect(r.status).toBe("passed");
    expect(r.discrepancy).toBe("0");
    expect(r.discrepancyPercent).toBe(0);
    expect(r.errorMessage).toBeNull();
  });

  it("fails when the numeric discrepancy exceeds tolerance", () => {
    const r = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: 1 },
      { sourceValue: 100, targetValue: 90 },
    );
    expect(r.status).toBe("failed");
    expect(r.discrepancyPercent).toBeCloseTo(11.1111, 3);
    expect(r.errorMessage).toMatch(/differ by/);
  });

  it("warns when within tolerance but not exact", () => {
    const r = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: 5 },
      { sourceValue: 102, targetValue: 100 },
    );
    expect(r.status).toBe("warning");
    expect(r.discrepancyPercent).toBeCloseTo(2, 5);
  });

  it("uses the rule's expectedValue as the baseline when target is absent", () => {
    const r = evaluateValidationRule(
      { expectedValue: "500", tolerancePercent: 0 },
      { sourceValue: 500 },
    );
    expect(r.status).toBe("passed");
    expect(r.targetValue).toBe("500");
  });

  it("compares non-numeric values by exact string equality", () => {
    const pass = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: null },
      { sourceValue: "Region: East", targetValue: "Region: East" },
    );
    expect(pass.status).toBe("passed");
    const fail = evaluateValidationRule(
      { expectedValue: null, tolerancePercent: null },
      { sourceValue: "East", targetValue: "West" },
    );
    expect(fail.status).toBe("failed");
    expect(fail.discrepancyPercent).toBe(100);
  });

  it("is deterministic — identical inputs always yield the identical verdict", () => {
    const inputs = { sourceValue: 123, targetValue: 130 };
    const rule = { expectedValue: null, tolerancePercent: 2 };
    const first = evaluateValidationRule(rule, inputs);
    for (let i = 0; i < 25; i++) {
      expect(evaluateValidationRule(rule, inputs)).toEqual(first);
    }
  });
});
