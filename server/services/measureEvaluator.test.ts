import { afterEach, describe, expect, it, vi } from "vitest";
import { PbixMeasureEvaluator } from "./measureEvaluator";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PbixMeasureEvaluator", () => {
  it("identifies the generated job and returns the sidecar value", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ value: 42 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const evaluator = new PbixMeasureEvaluator(
      {
        endpoint: "https://sidecar.example/measure/",
        token: "service-token",
        jobId: "job-1",
      },
      () => [],
    );

    await expect(
      evaluator.evaluate({
        measureName: "Revenue",
        measureExpression: "Sum(Sales)",
        dimensions: { signature: "total", values: {} },
      }),
    ).resolves.toEqual({ ok: true, value: 42 });

    const request = fetchMock.mock.calls[0];
    expect(request[0]).toBe("https://sidecar.example/measure/");
    expect(JSON.parse(request[1].body)).toMatchObject({
      jobId: "job-1",
      query: 'EVALUATE ROW("Value", [Revenue])',
    });
    expect(request[1].headers.Authorization).toBe("Bearer service-token");
  });

  it("fails honestly when a dimension cannot be resolved", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const evaluator = new PbixMeasureEvaluator(
      { endpoint: "https://sidecar.example/measure/", token: null, jobId: "job-1" },
      () => {
        throw new Error("unresolved field");
      },
    );

    const result = await evaluator.evaluate({
      measureName: "Revenue",
      measureExpression: "Sum(Sales)",
      dimensions: { signature: "region=west", values: { Region: "west" } },
    });

    expect(result).toEqual({
      ok: false,
      reason: "unsupported",
      message: "unresolved field",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});