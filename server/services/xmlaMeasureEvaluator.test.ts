/**
 * Task #128 — unit tests for `XmlaEvaluator`. Mocks `fetch` so we can
 * lock the request shape (DAX query body, headers) and the parser's
 * handling of every documented response variant.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  XmlaEvaluator,
  buildExecuteDaxQuery,
  escapeDaxStringLiteral,
  resolveXmlaConfigFromEnv,
} from "./xmlaMeasureEvaluator";

describe("escapeDaxStringLiteral", () => {
  it("wraps string in double quotes", () => {
    expect(escapeDaxStringLiteral("East")).toBe('"East"');
  });
  it("doubles embedded quotes", () => {
    expect(escapeDaxStringLiteral('say "hi"')).toBe('"say ""hi"""');
  });
});

describe("buildExecuteDaxQuery", () => {
  it("returns ROW(...,measure) when no dims", () => {
    expect(buildExecuteDaxQuery("TotalSales", [])).toBe(
      'EVALUATE ROW("Value", [TotalSales])',
    );
  });
  it("constructs CALCULATE+TREATAS for dim tuple", () => {
    const q = buildExecuteDaxQuery("TotalSales", [
      { table: "Region", column: "Name", value: "East" },
      { table: "Calendar", column: "Year", value: 2024 },
    ]);
    expect(q).toContain("CALCULATE([TotalSales]");
    expect(q).toContain('TREATAS({("East", 2024)}');
    expect(q).toContain("'Region'[Name], 'Calendar'[Year]");
  });
  it("emits BLANK() for null dim values", () => {
    const q = buildExecuteDaxQuery("M", [{ table: "T", column: "C", value: null }]);
    expect(q).toContain("BLANK()");
  });
  it("rejects unsafe identifiers", () => {
    expect(() => buildExecuteDaxQuery("[bad name]", [])).toThrow(/unsafe DAX/);
    expect(() =>
      buildExecuteDaxQuery("M", [{ table: "T'; DROP --", column: "C", value: 1 }]),
    ).toThrow(/unsafe DAX/);
  });
});

describe("resolveXmlaConfigFromEnv", () => {
  const env = process.env;
  afterEach(() => {
    process.env = { ...env };
  });
  it("returns null when XMLA_ENDPOINT unset", () => {
    delete process.env.XMLA_ENDPOINT;
    expect(resolveXmlaConfigFromEnv()).toBeNull();
  });
  it("packages endpoint + token + dataset", () => {
    process.env.XMLA_ENDPOINT = "https://gateway.example/xmla";
    process.env.XMLA_TOKEN = "abc";
    process.env.XMLA_DATASET_ID = "ds-1";
    const c = resolveXmlaConfigFromEnv();
    expect(c?.endpoint).toBe("https://gateway.example/xmla");
    expect(c?.token).toBe("abc");
    expect(c?.datasetId).toBe("ds-1");
  });
});

describe("XmlaEvaluator.evaluateMeasure", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  function makeOk(rows: Array<Record<string, unknown>>) {
    return new Response(JSON.stringify({ results: [{ tables: [{ rows }] }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  it("returns numeric value from [Value] column", async () => {
    fetchMock.mockResolvedValue(makeOk([{ "[Value]": 12345.67 }]));
    const ev = new XmlaEvaluator({
      endpoint: "https://x/y",
      token: "t",
      datasetId: null,
      timeoutMs: 1000,
    });
    const r = await ev.evaluateMeasure({ measureName: "Sales", dimensions: [] });
    expect(r).toEqual({ ok: true, value: 12345.67 });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://x/y");
    const body = JSON.parse((init as { body: string }).body);
    expect(body.queries[0].query).toContain("[Sales]");
    const headers = (init as { headers: Record<string, string> }).headers;
    expect(headers.Authorization).toBe("Bearer t");
    expect(headers["X-Requested-With"]).toBe("XMLHttpRequest");
  });

  it("forwards datasetId in body when present", async () => {
    fetchMock.mockResolvedValue(makeOk([{ Value: 1 }]));
    const ev = new XmlaEvaluator({
      endpoint: "https://x/y",
      token: null,
      datasetId: "ds-42",
      timeoutMs: 1000,
    });
    await ev.evaluateMeasure({ measureName: "M", dimensions: [] });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.datasetId).toBe("ds-42");
  });

  it("returns ok:true value:null when result rows empty", async () => {
    fetchMock.mockResolvedValue(makeOk([]));
    const ev = new XmlaEvaluator({ endpoint: "https://x", token: null, datasetId: null, timeoutMs: 1000 });
    const r = await ev.evaluateMeasure({ measureName: "M", dimensions: [] });
    expect(r).toEqual({ ok: true, value: null });
  });

  it("maps 401 to reason:auth", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
    const ev = new XmlaEvaluator({ endpoint: "https://x", token: null, datasetId: null, timeoutMs: 1000 });
    const r = await ev.evaluateMeasure({ measureName: "M", dimensions: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("auth");
      expect(r.status).toBe(401);
    }
  });

  it("maps 500 to reason:http with detail snippet", async () => {
    fetchMock.mockResolvedValue(new Response("DAX parse error: bad token", { status: 500 }));
    const ev = new XmlaEvaluator({ endpoint: "https://x", token: null, datasetId: null, timeoutMs: 1000 });
    const r = await ev.evaluateMeasure({ measureName: "M", dimensions: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("http");
      expect(r.message).toContain("DAX parse error");
    }
  });

  it("maps fetch reject to reason:transport", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const ev = new XmlaEvaluator({ endpoint: "https://x", token: null, datasetId: null, timeoutMs: 1000 });
    const r = await ev.evaluateMeasure({ measureName: "M", dimensions: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("transport");
  });

  it("maps non-JSON response to reason:parse", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>not json</html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    const ev = new XmlaEvaluator({ endpoint: "https://x", token: null, datasetId: null, timeoutMs: 1000 });
    const r = await ev.evaluateMeasure({ measureName: "M", dimensions: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("parse");
  });

  it("rejects unsafe DAX identifier with reason:parse", async () => {
    const ev = new XmlaEvaluator({ endpoint: "https://x", token: null, datasetId: null, timeoutMs: 1000 });
    const r = await ev.evaluateMeasure({ measureName: "[bad]", dimensions: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("parse");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
