import { describe, it, expect, vi } from "vitest";
import { MarquezProvider } from "./marquez";
import { CollibraProvider } from "./collibra";
import { PurviewProvider, toAtlasEntities } from "./purview";
import { LineageEmitError } from "./provider";
import type { RunEvent } from "./facets";

const sampleEvent: RunEvent = {
  eventType: "COMPLETE",
  eventTime: "2026-05-09T12:05:00.000Z",
  producer: "p",
  schemaURL: "s",
  run: { runId: "r1" },
  job: { namespace: "vizshift", name: "MonthlyRevenue" },
  inputs: [
    { namespace: "qvd://share/finance", name: "FACT_BILLING.qvd" },
  ],
  outputs: [{ namespace: "powerbi://workspace/Finance", name: "MonthlyRevenue.pbix" }],
};

function mockOk(): typeof fetch {
  return vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
}

function mockStatus(status: number, body = ""): typeof fetch {
  return vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;
}

describe("MarquezProvider", () => {
  it("posts to /api/v1/lineage with bearer token", async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("http://marquez.local/api/v1/lineage");
      expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer t");
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const p = new MarquezProvider({ url: "http://marquez.local/", token: "t", fetchImpl });
    await p.emit(sampleEvent);
  });

  it("classifies 5xx as retriable and 4xx as permanent", async () => {
    const p1 = new MarquezProvider({ url: "http://x", fetchImpl: mockStatus(503) });
    await expect(p1.emit(sampleEvent)).rejects.toMatchObject({
      retriable: true,
      statusCode: 503,
    });
    const p2 = new MarquezProvider({ url: "http://x", fetchImpl: mockStatus(400) });
    await expect(p2.emit(sampleEvent)).rejects.toMatchObject({
      retriable: false,
      statusCode: 400,
    });
    const p3 = new MarquezProvider({ url: "http://x", fetchImpl: mockStatus(429) });
    await expect(p3.emit(sampleEvent)).rejects.toMatchObject({
      retriable: true,
      statusCode: 429,
    });
  });

  it("wraps transport errors as retriable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const p = new MarquezProvider({ url: "http://x", fetchImpl });
    await expect(p.emit(sampleEvent)).rejects.toMatchObject({
      retriable: true,
    });
  });
});

describe("CollibraProvider", () => {
  it("posts to /rest/2.0/lineage/openLineage with bearer", async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://t.collibra.com/rest/2.0/lineage/openLineage");
      expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer ctoken");
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const p = new CollibraProvider({
      baseUrl: "https://t.collibra.com",
      token: "ctoken",
      fetchImpl,
    });
    await p.emit(sampleEvent);
  });

  it("classifies 500 as retriable", async () => {
    const p = new CollibraProvider({
      baseUrl: "https://t.collibra.com",
      token: "x",
      fetchImpl: mockStatus(500),
    });
    await expect(p.emit(sampleEvent)).rejects.toMatchObject({ retriable: true });
  });
});

describe("PurviewProvider", () => {
  it("calls tokenProvider per emit and posts to atlas/entity/bulk", async () => {
    const tokenProvider = vi.fn(async () => "aad-token");
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe(
        "https://acct.purview.azure.com/catalog/api/atlas/v2/entity/bulk",
      );
      expect((init?.headers as Record<string, string>)["Authorization"]).toBe(
        "Bearer aad-token",
      );
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const p = new PurviewProvider({
      accountUrl: "https://acct.purview.azure.com",
      tokenProvider,
      fetchImpl,
    });
    await p.emit(sampleEvent);
    expect(tokenProvider).toHaveBeenCalledTimes(1);
  });

  it("retriable on 503", async () => {
    const p = new PurviewProvider({
      accountUrl: "https://acct.purview.azure.com",
      tokenProvider: async () => "t",
      fetchImpl: mockStatus(503),
    });
    await expect(p.emit(sampleEvent)).rejects.toMatchObject({ retriable: true });
  });

  it("permanent on 401 (auth misconfig)", async () => {
    const p = new PurviewProvider({
      accountUrl: "https://acct.purview.azure.com",
      tokenProvider: async () => "t",
      fetchImpl: mockStatus(401),
    });
    await expect(p.emit(sampleEvent)).rejects.toMatchObject({
      retriable: false,
      statusCode: 401,
    });
  });
});

describe("toAtlasEntities", () => {
  it("emits one DataSet per input/output and one Process keyed on runId", () => {
    const out = toAtlasEntities(sampleEvent);
    expect(out.entities.length).toBe(3);
    const types = out.entities.map((e) => e.typeName);
    expect(types).toEqual(["DataSet", "DataSet", "Process"]);
    const proc = out.entities[2]!;
    expect(proc.attributes.qualifiedName).toBe(
      "vizshift://vizshift/MonthlyRevenue/r1",
    );
    expect(proc.attributes.inputs).toEqual([
      {
        typeName: "DataSet",
        uniqueAttributes: { qualifiedName: "qvd://share/finance/FACT_BILLING.qvd" },
      },
    ]);
    expect(proc.attributes.outputs).toEqual([
      {
        typeName: "DataSet",
        uniqueAttributes: {
          qualifiedName: "powerbi://workspace/Finance/MonthlyRevenue.pbix",
        },
      },
    ]);
  });
});

describe("LineageEmitError", () => {
  it("captures retriable + statusCode", () => {
    const e = new LineageEmitError("nope", true, 503);
    expect(e.retriable).toBe(true);
    expect(e.statusCode).toBe(503);
    expect(e.name).toBe("LineageEmitError");
  });

  it("dispatch (mock used by other tests) — sanity that ok response works", async () => {
    const p = new MarquezProvider({ url: "http://x", fetchImpl: mockOk() });
    await expect(p.emit(sampleEvent)).resolves.toBeUndefined();
  });
});
