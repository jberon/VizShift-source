import { describe, it, expect, vi } from "vitest";
import { QvdParquetSidecar } from "./qvdParquetSidecar";

describe("QvdParquetSidecar", () => {
  it("requires baseUrl", () => {
    expect(() => new QvdParquetSidecar({ baseUrl: "" })).toThrow(/baseUrl/);
  });

  it("returns the parsed success payload on 200", async () => {
    const fetcher = vi.fn(async (_url, init) => {
      const body = JSON.parse(init.body);
      expect(body.qvdUrl).toBe("storage://q/in.qvd");
      return {
        statusCode: 200,
        bodyText: async () => "",
        bodyJson: async () => ({
          ok: true,
          parquetUrl: "storage://q/in.parquet",
          rowCount: 1234,
          sizeBytes: 50000,
          sha256: "abc",
        }),
      };
    });
    const c = new QvdParquetSidecar({ baseUrl: "http://sc", apiKey: "k", fetcher });
    const r = await c.materialize({
      qvdUrl: "storage://q/in.qvd",
      parquetTargetUrl: "storage://q/in.parquet",
      jobId: "j1",
      qvdBasename: "in.qvd",
    });
    expect(r.ok).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((fetcher.mock.calls[0][1] as any).headers.Authorization).toBe("Bearer k");
  });

  it("propagates structured failures (encrypted_qvd_unsupported) verbatim", async () => {
    const fetcher = vi.fn(async () => ({
      statusCode: 200,
      bodyText: async () => "",
      bodyJson: async () => ({ ok: false, error: "encrypted_qvd_unsupported" }),
    }));
    const c = new QvdParquetSidecar({ baseUrl: "http://sc", fetcher });
    const r = await c.materialize({
      qvdUrl: "x",
      parquetTargetUrl: "y",
      jobId: null,
      qvdBasename: "x.qvd",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("encrypted_qvd_unsupported");
  });

  it("throws on non-2xx", async () => {
    const fetcher = vi.fn(async () => ({
      statusCode: 500,
      bodyText: async () => "boom",
      bodyJson: async () => null,
    }));
    const c = new QvdParquetSidecar({ baseUrl: "http://sc", fetcher });
    await expect(
      c.materialize({ qvdUrl: "x", parquetTargetUrl: "y", jobId: null, qvdBasename: "x.qvd" }),
    ).rejects.toThrow(/non-2xx/);
  });

  it("throws on unrecognized payload shape", async () => {
    const fetcher = vi.fn(async () => ({
      statusCode: 200,
      bodyText: async () => "",
      bodyJson: async () => ({ random: true }),
    }));
    const c = new QvdParquetSidecar({ baseUrl: "http://sc", fetcher });
    await expect(
      c.materialize({ qvdUrl: "x", parquetTargetUrl: "y", jobId: null, qvdBasename: "x.qvd" }),
    ).rejects.toThrow(/unrecognized/);
  });

  it("healthcheck swallows network failures and returns false", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("net down");
    });
    const c = new QvdParquetSidecar({ baseUrl: "http://sc", fetcher });
    expect(await c.healthcheck()).toBe(false);
  });
});
