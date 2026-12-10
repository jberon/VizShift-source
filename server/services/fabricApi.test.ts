/**
 * Task #469 — Fabric API client unit tests (injected fetch, no network).
 * The properties under test are the honesty guarantees: Fabric errors
 * surface verbatim, success requires real ids from the API, LRO paths
 * settle or fail honestly, and PEM material never leaks into messages.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  acquireFabricApiToken,
  acquireFabricToken,
  createCopyJobItem,
  listCopyJobItems,
  runCopyJobOnDemand,
  getJobInstance,
  getCopyJobSourceBinding,
  getLakehouseSqlEndpoint,
  listWorkspaceItems,
  classifyFabricAccessFailure,
  formatFabricError,
  parseRetryAfterMs,
  withThrottleRetries,
  THROTTLE_MAX_RETRIES,
  FABRIC_API_SCOPE,
  MIN_LRO_REQUEST_MS,
  FABRIC_THROTTLE_ERROR_CODES,
  THROTTLE_OBSERVATION_CAP,
  THROTTLE_MISMATCH_KEEP_CAP,
  classifyRetryAfterForm,
  getFabricThrottleObservations,
  resetFabricThrottleObservations,
} from "./fabricApi";

// Task #513 — the throttle-evidence recorder logs one console.warn per
// observed throttle (the durable copy). Spy at module scope so the many
// simulated 429s in this file stay quiet, and the recorder tests can
// assert the line fires.
const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

type FakeResponse = {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
};

function fakeFetch(responses: FakeResponse[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const impl = vi.fn(async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error("fake fetch exhausted");
    const headerMap = new Map(Object.entries(next.headers).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      status: next.status,
      headers: { get: (name: string) => headerMap.get(name.toLowerCase()) ?? null },
      text: async () => (next.body === undefined ? "" : JSON.stringify(next.body)),
    } as unknown as Response;
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const deps = (f: ReturnType<typeof fakeFetch>) => ({
  fetchImpl: f.impl,
  sleep: async () => {},
});

describe("acquireFabricApiToken", () => {
  it("fails fast with an actionable message when client_secret fields are missing", async () => {
    const res = await acquireFabricApiToken({ authMode: "client_secret", tenantId: "t" }, 1000);
    expect("error" in res && res.error).toContain("entra_token_failed");
    expect("error" in res && res.error).toContain("clientSecret");
  });

  it("returns the token from the injected credential and requests the Fabric scope", async () => {
    let requestedScope = "";
    const res = await acquireFabricApiToken(
      { authMode: "client_secret", tenantId: "t", clientId: "c", clientSecret: "s" },
      1000,
      {
        credentialFactory: async () => ({
          getToken: async (scope: string) => {
            requestedScope = scope;
            return { token: "tok-123" };
          },
        }),
      },
    );
    expect(res).toEqual({ token: "tok-123" });
    expect(requestedScope).toBe(FABRIC_API_SCOPE);
    expect(FABRIC_API_SCOPE).toBe("https://api.fabric.microsoft.com/.default");
  });

  it("scrubs PEM material out of failure messages", async () => {
    const pem = "-----BEGIN PRIVATE KEY-----\nSUPERSECRETMATERIAL\n-----END PRIVATE KEY-----";
    const res = await acquireFabricApiToken(
      { authMode: "certificate", tenantId: "t", clientId: "c", certificatePem: pem },
      1000,
      {
        credentialFactory: async () => ({
          getToken: async () => {
            throw new Error(`bad cert: ${pem}`);
          },
        }),
      },
    );
    expect("error" in res).toBe(true);
    const msg = "error" in res ? res.error : "";
    expect(msg).toContain("entra_token_failed");
    expect(msg).not.toContain("SUPERSECRETMATERIAL");
  });
});

describe("formatFabricError", () => {
  it("keeps Microsoft's errorCode and message verbatim", () => {
    expect(formatFabricError(403, { errorCode: "InsufficientPrivileges", message: "Access denied" })).toBe(
      "Fabric API 403 — InsufficientPrivileges: Access denied",
    );
    expect(formatFabricError(500, undefined)).toBe("Fabric API 500 — no error body returned");
  });
});

describe("createCopyJobItem", () => {
  const args = {
    token: "tok",
    workspaceId: "ws-1",
    displayName: "VizShift movement — sales_*.qvd",
    contentJson: { properties: { jobMode: "Batch" }, activities: [] },
  };

  it("201 → item id, and the definition part is base64 copyjob-content.json", async () => {
    const f = fakeFetch([{ status: 201, headers: {}, body: { id: "item-1" } }]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res).toEqual({ ok: true, itemId: "item-1" });
    const sent = JSON.parse(String(f.calls[0].init?.body));
    expect(sent.definition.parts[0].path).toBe("copyjob-content.json");
    expect(sent.definition.parts[0].payloadType).toBe("InlineBase64");
    const decoded = JSON.parse(Buffer.from(sent.definition.parts[0].payload, "base64").toString("utf8"));
    expect(decoded).toEqual({ properties: { jobMode: "Batch" }, activities: [] });
    expect(f.calls[0].url).toBe("https://api.fabric.microsoft.com/v1/workspaces/ws-1/copyJobs");
  });

  it("202 → polls the LRO and reads the result item id", async () => {
    const f = fakeFetch([
      { status: 202, headers: { Location: "https://api.fabric.microsoft.com/v1/operations/op-1", "Retry-After": "0" } },
      { status: 200, headers: {}, body: { status: "Running" } },
      { status: 200, headers: {}, body: { status: "Succeeded" } },
      { status: 200, headers: {}, body: { id: "item-2" } },
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res).toEqual({ ok: true, itemId: "item-2" });
    expect(f.calls[3].url).toBe("https://api.fabric.microsoft.com/v1/operations/op-1/result");
  });

  it("202 without a Location header is an honest failure, not a fabricated success", async () => {
    const f = fakeFetch([{ status: 202, headers: {} }]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("no operation URL");
  });

  it("refuses to follow a 202 Location on a foreign host — the bearer token never leaves Fabric", async () => {
    const f = fakeFetch([
      { status: 202, headers: { Location: "https://evil.example.net/v1/operations/op-1", "Retry-After": "0" } },
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_untrusted_location");
    // The hostile URL was never fetched (no credentialed request left Fabric).
    expect(f.calls.length).toBe(1);
  });

  it("refuses a non-https Location even on the Fabric host", async () => {
    const f = fakeFetch([
      { status: 202, headers: { Location: "http://api.fabric.microsoft.com/v1/operations/op-1", "Retry-After": "0" } },
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_untrusted_location");
    expect(f.calls.length).toBe(1);
  });

  it("Fabric error bodies surface verbatim", async () => {
    const f = fakeFetch([
      { status: 403, headers: {}, body: { errorCode: "InsufficientPrivileges", message: "Caller lacks Contributor" } },
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(!res.ok && res.error).toBe("Fabric API 403 — InsufficientPrivileges: Caller lacks Contributor");
  });

  it("success without an item id refuses to guess", async () => {
    const f = fakeFetch([{ status: 201, headers: {}, body: {} }]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("no item id");
  });

  // Outcome-unknown classification: the caller must know when "failed"
  // really means "Fabric may have created it anyway" — a blind retry on
  // those paths creates duplicate items.
  it("a transport failure on the create POST is outcome-unknown (the request may have landed)", async () => {
    const f = fakeFetch([]); // fetch throws
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.indeterminate).toBe(true);
    expect(!res.ok && res.error).toContain("fabric_unreachable");
  });

  it("a Fabric 4xx rejection is definitive — retrying cannot duplicate", async () => {
    const f = fakeFetch([
      { status: 403, headers: {}, body: { errorCode: "InsufficientPrivileges", message: "nope" } },
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.indeterminate).toBeUndefined();
  });

  it("a Fabric 5xx is outcome-unknown", async () => {
    const f = fakeFetch([{ status: 500, headers: {}, body: { errorCode: "InternalError", message: "boom" } }]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.indeterminate).toBe(true);
  });

  it("202-accepted then LRO 'Failed' is definitive — Fabric itself says nothing was created", async () => {
    const f = fakeFetch([
      { status: 202, headers: { Location: "https://api.fabric.microsoft.com/v1/operations/op-1", "Retry-After": "0" } },
      { status: 200, headers: {}, body: { status: "Failed", error: { errorCode: "X", message: "create failed" } } },
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.indeterminate).toBeUndefined();
    expect(!res.ok && res.error).toContain("Fabric operation Failed");
  });

  it("202-accepted then a lost poll is outcome-unknown — the item may exist", async () => {
    const f = fakeFetch([
      { status: 202, headers: { Location: "https://api.fabric.microsoft.com/v1/operations/op-1", "Retry-After": "0" } },
      // poll throws (fake exhausted)
    ]);
    const res = await createCopyJobItem(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.indeterminate).toBe(true);
  });
});

describe("listCopyJobItems", () => {
  const args = { token: "tok", workspaceId: "ws-1" };

  it("returns id + displayName for each item and requests only CopyJob items", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: { value: [{ id: "a", displayName: "One", type: "CopyJob" }, { id: "b", displayName: "Two" }] },
      },
    ]);
    const res = await listCopyJobItems(args, deps(f));
    expect(res).toEqual({ ok: true, items: [{ id: "a", displayName: "One" }, { id: "b", displayName: "Two" }] });
    expect(f.calls[0].url).toBe("https://api.fabric.microsoft.com/v1/workspaces/ws-1/items?type=CopyJob");
  });

  it("follows continuationUri pagination on the Fabric host", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: {
          value: [{ id: "a", displayName: "One" }],
          continuationUri: "https://api.fabric.microsoft.com/v1/workspaces/ws-1/items?token=t2",
        },
      },
      { status: 200, headers: {}, body: { value: [{ id: "b", displayName: "Two" }] } },
    ]);
    const res = await listCopyJobItems(args, deps(f));
    expect(res.ok && res.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(f.calls[1].url).toBe("https://api.fabric.microsoft.com/v1/workspaces/ws-1/items?token=t2");
  });

  it("refuses a continuationUri on a foreign host — the bearer token never leaves Fabric", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: { value: [], continuationUri: "https://evil.example.net/items?token=t2" },
      },
    ]);
    const res = await listCopyJobItems(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_untrusted_location");
    expect(f.calls.length).toBe(1);
  });

  it("the WHOLE lookup is time-budgeted — an exhausted budget is an honest failure, not another page", async () => {
    // The movement claim lease assumes the entire create path (including
    // this lookup, all pages) ends before a takeover becomes possible; an
    // unbounded page walk would break that. Budget 0 → refuse before any
    // request.
    const f = fakeFetch([{ status: 200, headers: {}, body: { value: [] } }]);
    const res = await listCopyJobItems({ ...args, budgetMs: 0 }, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_list_budget_exhausted");
    expect(f.calls.length).toBe(0);
  });

  it("surfaces Fabric errors verbatim and refuses a malformed list", async () => {
    const f1 = fakeFetch([{ status: 403, headers: {}, body: { errorCode: "E", message: "no" } }]);
    const r1 = await listCopyJobItems(args, deps(f1));
    expect(!r1.ok && r1.error).toBe("Fabric API 403 — E: no");
    const f2 = fakeFetch([{ status: 200, headers: {}, body: { notValue: [] } }]);
    const r2 = await listCopyJobItems(args, deps(f2));
    expect(!r2.ok && r2.error).toContain("without a value array");
  });
});

describe("runCopyJobOnDemand", () => {
  const args = { token: "tok", workspaceId: "ws-1", itemId: "item-1" };

  it("202 + Location → job instance id parsed from the URL", async () => {
    const f = fakeFetch([
      {
        status: 202,
        headers: {
          Location:
            "https://api.fabric.microsoft.com/v1/workspaces/ws-1/items/item-1/jobs/instances/ji-42",
          "Retry-After": "20",
        },
      },
    ]);
    const res = await runCopyJobOnDemand(args, deps(f));
    expect(res.ok).toBe(true);
    expect(res.ok && res.jobInstanceId).toBe("ji-42");
    expect(f.calls[0].url).toContain("/jobs/instances?jobType=Execute");
  });

  it("202 without Location is a tracking failure, never a silent success", async () => {
    const f = fakeFetch([{ status: 202, headers: {} }]);
    const res = await runCopyJobOnDemand(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("cannot track");
  });

  it("refuses an instance Location on a foreign host — nothing parsed from a mangled response is trusted", async () => {
    const f = fakeFetch([
      {
        status: 202,
        headers: { Location: "https://evil.example.net/v1/workspaces/ws-1/items/item-1/jobs/instances/ji-9" },
      },
    ]);
    const res = await runCopyJobOnDemand(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_untrusted_location");
  });

  it("non-202 surfaces the Fabric error", async () => {
    const f = fakeFetch([{ status: 404, headers: {}, body: { errorCode: "ItemNotFound", message: "gone" } }]);
    const res = await runCopyJobOnDemand(args, deps(f));
    expect(!res.ok && res.error).toContain("ItemNotFound");
  });
});

describe("getJobInstance", () => {
  const args = { token: "tok", workspaceId: "ws", itemId: "it", jobInstanceId: "ji" };

  it("maps documented statuses and joins failureReason code+message", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: {
          status: "Failed",
          failureReason: { errorCode: "CopyFailed", message: "Sink unreachable" },
          startTimeUtc: "2026-08-22T01:00:00Z",
          endTimeUtc: "2026-08-22T01:05:00Z",
        },
      },
    ]);
    const res = await getJobInstance(args, deps(f));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.instance.status).toBe("Failed");
      expect(res.instance.failureReason).toBe("CopyFailed: Sink unreachable");
      expect(res.instance.endTimeUtc).toBe("2026-08-22T01:05:00Z");
    }
  });

  it("an undocumented status becomes Unknown with the raw value preserved", async () => {
    const f = fakeFetch([{ status: 200, headers: {}, body: { status: "SomethingNew" } }]);
    const res = await getJobInstance(args, deps(f));
    expect(res.ok && res.instance.status).toBe("Unknown");
    expect(res.ok && res.instance.rawStatus).toBe("SomethingNew");
  });
});

describe("getCopyJobSourceBinding", () => {
  const args = { token: "tok", workspaceId: "ws", itemId: "it" };
  const definitionBody = (content: unknown) => ({
    definition: {
      parts: [
        {
          path: "copyjob-content.json",
          payload: Buffer.from(JSON.stringify(content), "utf8").toString("base64"),
          payloadType: "InlineBase64",
        },
      ],
    },
  });

  it("minimal content (any key order) → provably unbound", async () => {
    const f = fakeFetch([
      { status: 200, headers: {}, body: definitionBody({ properties: { jobMode: "Batch" }, activities: [] }) },
    ]);
    const res = await getCopyJobSourceBinding(args, deps(f));
    expect(res).toEqual({ ok: true, binding: "unbound", basis: "definition_minimal" });

    // Key order must not matter — the equality check is structural.
    const f2 = fakeFetch([
      { status: 200, headers: {}, body: definitionBody({ activities: [], properties: { jobMode: "Batch" } }) },
    ]);
    expect(await getCopyJobSourceBinding(args, deps(f2))).toEqual({
      ok: true,
      binding: "unbound",
      basis: "definition_minimal",
    });
  });

  it("ANY changed definition → unknown/definition_modified — bound is never claimed from a read", async () => {
    // The shapes Fabric uses for a UI-completed binding are undocumented, so
    // no changed definition may be classified in either direction: a
    // genuinely bound job must never read as "unbound", and no shape —
    // including a destination-only change — may read as "source bound".
    const changedContents: unknown[] = [
      { properties: { jobMode: "Batch", source: { type: "X" } }, activities: [] },
      { properties: { jobMode: "Batch" }, activities: [{ properties: { source: {} } }] },
      // documented externalReferences.connection mechanism — proves a
      // connection reference exists, still not that the SOURCE is bound
      {
        properties: { jobMode: "Batch" },
        activities: [],
        externalReferences: { connection: "11111111-1111-1111-1111-111111111111" },
      },
      { properties: { jobMode: "Batch" }, activities: [{ properties: { destination: { type: "Lakehouse" } } }] },
    ];
    for (const content of changedContents) {
      const f = fakeFetch([{ status: 200, headers: {}, body: definitionBody(content) }]);
      expect(await getCopyJobSourceBinding(args, deps(f))).toEqual({
        ok: true,
        binding: "unknown",
        basis: "definition_modified",
      });
    }
  });

  it("unparseable or missing content → unknown, never a guess", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: { definition: { parts: [{ path: "copyjob-content.json", payload: "!!!not-base64-json!!!" }] } },
      },
    ]);
    expect(await getCopyJobSourceBinding(args, deps(f))).toEqual({
      ok: true,
      binding: "unknown",
      basis: "definition_unreadable",
    });

    const f2 = fakeFetch([{ status: 200, headers: {}, body: { definition: { parts: [] } } }]);
    expect(await getCopyJobSourceBinding(args, deps(f2))).toEqual({
      ok: true,
      binding: "unknown",
      basis: "definition_unreadable",
    });
  });

  it("follows the getDefinition LRO when Fabric answers 202", async () => {
    const f = fakeFetch([
      { status: 202, headers: { Location: "https://api.fabric.microsoft.com/v1/operations/op-9", "Retry-After": "0" } },
      { status: 200, headers: {}, body: { status: "Succeeded" } },
      { status: 200, headers: {}, body: definitionBody({ properties: { jobMode: "Batch" }, activities: [] }) },
    ]);
    expect(await getCopyJobSourceBinding(args, deps(f))).toEqual({
      ok: true,
      binding: "unbound",
      basis: "definition_minimal",
    });
  });

  it("API failures surface the Fabric error", async () => {
    const f = fakeFetch([{ status: 401, headers: {}, body: { errorCode: "TokenExpired", message: "expired" } }]);
    const res = await getCopyJobSourceBinding(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("TokenExpired");
  });
});

// Task #484 — workspace-access pre-flight: the probe stays a single
// bounded read, failures carry the HTTP status for classification, and
// the classifier maps the runbook's deliberate failure cases (M-1 wrong
// role, M-4 tenant setting) to their specific fixes.
describe("listWorkspaceItems (workspace-access probe)", () => {
  const args = { token: "tok", workspaceId: "ws-1" };

  it("GETs the first page of the item list and reports plain success", async () => {
    const f = fakeFetch([{ status: 200, headers: {}, body: { value: [], continuationUri: "https://api.fabric.microsoft.com/v1/next" } }]);
    const res = await listWorkspaceItems(args, deps(f));
    expect(res).toEqual({ ok: true });
    expect(f.calls[0].url).toBe("https://api.fabric.microsoft.com/v1/workspaces/ws-1/items");
    expect(f.calls[0].init?.method).toBe("GET");
    expect((f.calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    // Reachability, not enumeration: even with a continuation offered,
    // exactly one request is made.
    expect(f.calls.length).toBe(1);
  });

  it("carries the HTTP status alongside the verbatim error so callers can classify", async () => {
    const f = fakeFetch([
      { status: 403, headers: {}, body: { errorCode: "UnauthorizedAccess", message: "denied" } },
    ]);
    const res = await listWorkspaceItems(args, deps(f));
    expect(res).toEqual({
      ok: false,
      status: 403,
      error: "Fabric API 403 — UnauthorizedAccess: denied",
    });
  });

  it("transport loss has no status — unreachable, not a rejection", async () => {
    const f = fakeFetch([]); // fetch throws
    const res = await listWorkspaceItems(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_unreachable");
    expect(!res.ok && res.status).toBeUndefined();
  });
});

describe("classifyFabricAccessFailure", () => {
  it("token-source failures are auth — Fabric was never reached", () => {
    const c = classifyFabricAccessFailure({
      source: "token",
      error: "entra_token_failed: AADSTS7000215 invalid client secret",
    });
    expect(c.classification).toBe("auth");
    expect(c.guidance).toContain("tenant ID");
  });

  it("401 with a valid Entra token is the tenant-setting signature and names the exact switch (M-4)", () => {
    const c = classifyFabricAccessFailure({
      source: "api",
      status: 401,
      error: "Fabric API 401 — no error body returned",
    });
    expect(c.classification).toBe("tenant_setting");
    expect(c.guidance).toContain("Service principals can use Fabric APIs");
  });

  it("403 is a role problem and prescribes Contributor, not just Viewer", () => {
    const c = classifyFabricAccessFailure({
      source: "api",
      status: 403,
      error: "Fabric API 403 — UnauthorizedAccess: denied",
    });
    expect(c.classification).toBe("permissions");
    expect(c.guidance).toContain("Contributor");
    expect(c.guidance).toContain("Viewer");
  });

  it("404 covers wrong-GUID-or-hidden-workspace honestly (the two are indistinguishable)", () => {
    const c = classifyFabricAccessFailure({
      source: "api",
      status: 404,
      error: "Fabric API 404 — WorkspaceNotFound: gone",
    });
    expect(c.classification).toBe("permissions");
    expect(c.guidance).toContain("workspace ID");
  });

  it("fabric_unreachable classifies by message prefix even without a status", () => {
    const c = classifyFabricAccessFailure({
      source: "api",
      error: "fabric_unreachable: request to Fabric timed out after 30000ms",
    });
    expect(c.classification).toBe("unreachable");
    expect(c.guidance).toContain("api.fabric.microsoft.com");
  });

  it("anything else stays honestly unclassified — the verbatim detail is the answer", () => {
    const c = classifyFabricAccessFailure({
      source: "api",
      status: 500,
      error: "Fabric API 500 — InternalError: boom",
    });
    expect(c.classification).toBe("unknown");
    expect(c.guidance).toContain("verbatim");
  });
});

// ─── Task #491 — arrival-verification primitives ─────────────────────────

describe("acquireFabricToken (scope-parameterized)", () => {
  const cred = {
    authMode: "client_secret" as const,
    tenantId: "t",
    clientId: "c",
    clientSecret: "s",
  };

  it("hands the requested scope to the credential — SQL and API audiences are distinct tokens", async () => {
    const scopes: string[] = [];
    const credentialFactory = async () => ({
      getToken: async (scope: string) => {
        scopes.push(scope);
        return { token: "tok-1" };
      },
    });
    const sql = await acquireFabricToken(
      cred,
      "https://database.windows.net/.default",
      1000,
      { credentialFactory: credentialFactory as any },
    );
    expect(sql).toEqual({ token: "tok-1" });

    const api = await acquireFabricApiToken(cred, 1000, {
      credentialFactory: credentialFactory as any,
    });
    expect(api).toEqual({ token: "tok-1" });
    expect(scopes).toEqual(["https://database.windows.net/.default", FABRIC_API_SCOPE]);
  });

  it("keeps the credential validation of the API wrapper (missing secret refused)", async () => {
    const res = await acquireFabricToken(
      { authMode: "client_secret", tenantId: "t", clientId: "c" } as any,
      "https://database.windows.net/.default",
      1000,
    );
    expect("error" in res).toBe(true);
  });
});

describe("getJobInstance rootActivityId (Task #491)", () => {
  const args = { token: "tok", workspaceId: "ws", itemId: "it", jobInstanceId: "ji" };

  it("keeps Microsoft's rootActivityId verbatim when present", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: {
          status: "Completed",
          startTimeUtc: "2026-08-22T01:00:00Z",
          endTimeUtc: "2026-08-22T01:09:00Z",
          rootActivityId: "root-activity-42",
        },
      },
    ]);
    const res = await getJobInstance(args, deps(f));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.instance.rootActivityId).toBe("root-activity-42");
      expect(res.instance.startTimeUtc).toBe("2026-08-22T01:00:00Z");
    }
  });

  it("absent rootActivityId stays absent — never synthesized", async () => {
    const f = fakeFetch([{ status: 200, headers: {}, body: { status: "InProgress" } }]);
    const res = await getJobInstance(args, deps(f));
    expect(res.ok && res.instance.rootActivityId).toBeUndefined();
  });
});

describe("getLakehouseSqlEndpoint (Task #491)", () => {
  const args = { token: "tok", workspaceId: "ws-1", lakehouseId: "lh-1" };

  it("GETs the lakehouse and returns host + database when provisioning succeeded", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: {
          displayName: "PilotLakehouse",
          properties: {
            sqlEndpointProperties: {
              connectionString: "abc.datawarehouse.fabric.microsoft.com",
              provisioningStatus: "Success",
            },
          },
        },
      },
    ]);
    const res = await getLakehouseSqlEndpoint(args, deps(f));
    expect(res).toEqual({
      ok: true,
      endpoint: {
        host: "abc.datawarehouse.fabric.microsoft.com",
        database: "PilotLakehouse",
        provisioningStatus: "Success",
      },
    });
    expect(f.calls[0].url).toBe(
      "https://api.fabric.microsoft.com/v1/workspaces/ws-1/lakehouses/lh-1",
    );
    expect(f.calls[0].init?.method).toBe("GET");
  });

  it("an empty provisioningStatus with a real connection string still proceeds — no fabricated failure", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: {
          displayName: "LH",
          properties: {
            sqlEndpointProperties: { connectionString: "h.datawarehouse.fabric.microsoft.com" },
          },
        },
      },
    ]);
    const res = await getLakehouseSqlEndpoint(args, deps(f));
    expect(res.ok).toBe(true);
  });

  it("no connection string → honest unavailable error, not a guess", async () => {
    const f = fakeFetch([
      { status: 200, headers: {}, body: { displayName: "LH", properties: {} } },
    ]);
    const res = await getLakehouseSqlEndpoint(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("lakehouse_sql_endpoint_unavailable");
    expect(!res.ok && res.error).toContain("no SQL analytics endpoint connection string");
  });

  it("provisioning not yet Success → unavailable with the status named", async () => {
    const f = fakeFetch([
      {
        status: 200,
        headers: {},
        body: {
          displayName: "LH",
          properties: {
            sqlEndpointProperties: {
              connectionString: "h.example",
              provisioningStatus: "InProgress",
            },
          },
        },
      },
    ]);
    const res = await getLakehouseSqlEndpoint(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain('"InProgress"');
  });

  it("Fabric API rejection surfaces verbatim", async () => {
    const f = fakeFetch([
      { status: 404, headers: {}, body: { errorCode: "ItemNotFound", message: "no such lakehouse" } },
    ]);
    const res = await getLakehouseSqlEndpoint(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("ItemNotFound");
  });

  it("transport loss reports unreachable", async () => {
    const f = fakeFetch([]);
    const res = await getLakehouseSqlEndpoint(args, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_unreachable");
  });

  it.each([
    ["attacker.example.com", "not on Microsoft's Fabric SQL endpoint domains"],
    ["https://169.254.169.254/instance", "bare hostname"],
    ["evil.internal:1433", "bare hostname"],
    ["user@evil.example.com", "bare hostname"],
  ])(
    "refuses connection string %j — response-body hosts outside the trust boundary fail closed",
    async (connectionString, hint) => {
      const f = fakeFetch([
        {
          status: 200,
          headers: {},
          body: {
            displayName: "LH",
            properties: {
              sqlEndpointProperties: { connectionString, provisioningStatus: "Success" },
            },
          },
        },
      ]);
      const res = await getLakehouseSqlEndpoint(args, deps(f));
      expect(res.ok).toBe(false);
      expect(!res.ok && res.error).toContain("lakehouse_sql_endpoint_unavailable");
      expect(!res.ok && res.error).toContain("refuses to connect");
      expect(!res.ok && res.error).toContain(hint);
    },
  );
});

// ─── Task #507 — throttling: classification, Retry-After, retry helper ──

describe("throttling (Task #507)", () => {
  const runArgs = { token: "tok", workspaceId: "ws-1", itemId: "item-1" };
  const createArgs = {
    token: "tok",
    workspaceId: "ws-1",
    displayName: "Move x",
    description: "d",
    contentJson: "{}",
  };

  it("parseRetryAfterMs handles delta-seconds, HTTP-dates, and garbage", () => {
    expect(parseRetryAfterMs("7")).toBe(7000);
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("soon")).toBeUndefined();
    // Malformed numerics are NOT HTTP-dates: "-1" must not become an
    // instant (0ms) retry via Date.parse reading it as a year — invalid
    // values fall back to normal 2s/4s/8s backoff instead.
    expect(parseRetryAfterMs("-1")).toBeUndefined();
    expect(parseRetryAfterMs("+5")).toBeUndefined();
    expect(parseRetryAfterMs("3.5")).toBeUndefined();
    const future = parseRetryAfterMs(new Date(Date.now() + 30_000).toUTCString());
    expect(future).toBeGreaterThan(20_000);
    expect(future).toBeLessThanOrEqual(30_000);
    // A date already in the past means "retry now", never a negative wait.
    expect(parseRetryAfterMs(new Date(Date.now() - 30_000).toUTCString())).toBe(0);
  });

  it("runCopyJobOnDemand marks a 429 as throttled and carries Retry-After in ms", async () => {
    const f = fakeFetch([
      {
        status: 429,
        headers: { "Retry-After": "7" },
        body: { errorCode: "TooManyRequests", message: "slow down" },
      },
    ]);
    const res = await runCopyJobOnDemand(runArgs, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.throttled).toEqual({ retryAfterMs: 7000 });
    // The verbatim Fabric error still rides along for admin surfaces.
    expect(!res.ok && res.error).toContain("TooManyRequests");
  });

  it("a throttle errorCode without HTTP 429 still counts; other rejections carry no throttle marker", async () => {
    const f1 = fakeFetch([
      { status: 400, headers: {}, body: { errorCode: "RequestBlocked", message: "throttled" } },
    ]);
    const r1 = await runCopyJobOnDemand(runArgs, deps(f1));
    expect(!r1.ok && r1.throttled).toEqual({});
    const f2 = fakeFetch([
      { status: 404, headers: {}, body: { errorCode: "ItemNotFound", message: "gone" } },
    ]);
    const r2 = await runCopyJobOnDemand(runArgs, deps(f2));
    expect(r2.ok).toBe(false);
    expect(!r2.ok && r2.throttled).toBeUndefined();
  });

  it("createCopyJobItem: a 429 is throttled and NOT indeterminate — nothing was created, retry is safe", async () => {
    const f = fakeFetch([
      {
        status: 429,
        headers: { "Retry-After": "2" },
        body: { errorCode: "TooManyRequests", message: "later" },
      },
    ]);
    const res = await createCopyJobItem(createArgs, deps(f));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.indeterminate).toBeUndefined();
    expect(!res.ok && res.throttled).toEqual({ retryAfterMs: 2000 });
  });

  it("awaitLro rides out a throttled poll instead of abandoning the operation", async () => {
    const f = fakeFetch([
      {
        status: 202,
        headers: { Location: "https://api.fabric.microsoft.com/v1/operations/op-1", "Retry-After": "0" },
      },
      {
        status: 429,
        headers: { "Retry-After": "0" },
        body: { errorCode: "TooManyRequests", message: "poll slower" },
      },
      { status: 200, headers: {}, body: { status: "Succeeded" } },
      { status: 200, headers: {}, body: { id: "item-9" } },
    ]);
    const res = await createCopyJobItem(createArgs, deps(f));
    expect(res).toEqual({ ok: true, itemId: "item-9" });
  });

  it("awaitLro honors a valid initial Retry-After exactly — long waits and HTTP-dates are never shortened, malformed values fall back", async () => {
    const op = "https://api.fabric.microsoft.com/v1/operations/op-1";
    const okTail = [
      { status: 200, headers: {}, body: { status: "Succeeded" } },
      { status: 200, headers: {}, body: { id: "item-9" } },
    ];
    // 20s delta-seconds: beyond the old 10s fallback cap — slept verbatim.
    const sleeps1: number[] = [];
    const f1 = fakeFetch([
      { status: 202, headers: { Location: op, "Retry-After": "20" } },
      ...okTail,
    ]);
    const r1 = await createCopyJobItem(createArgs, {
      ...deps(f1),
      sleep: async (ms) => void sleeps1.push(ms),
    });
    expect(r1).toEqual({ ok: true, itemId: "item-9" });
    expect(sleeps1[0]).toBe(20_000);
    // HTTP-date form is honored too (Number() would have rejected it).
    const sleeps2: number[] = [];
    const f2 = fakeFetch([
      {
        status: 202,
        headers: { Location: op, "Retry-After": new Date(Date.now() + 15_000).toUTCString() },
      },
      ...okTail,
    ]);
    await createCopyJobItem(createArgs, {
      ...deps(f2),
      sleep: async (ms) => void sleeps2.push(ms),
    });
    expect(sleeps2[0]).toBeGreaterThan(10_000);
    expect(sleeps2[0]).toBeLessThanOrEqual(15_000);
    // Malformed ("3.5") is not silently Number()-coerced — normal fallback.
    const sleeps3: number[] = [];
    const f3 = fakeFetch([
      { status: 202, headers: { Location: op, "Retry-After": "3.5" } },
      ...okTail,
    ]);
    await createCopyJobItem(createArgs, {
      ...deps(f3),
      sleep: async (ms) => void sleeps3.push(ms),
    });
    expect(sleeps3[0]).toBe(2_000);
  });

  it("a throttled poll's valid Retry-After is honored un-shortened (no 10s cap on Microsoft's own instruction)", async () => {
    const op = "https://api.fabric.microsoft.com/v1/operations/op-1";
    const sleeps: number[] = [];
    const f = fakeFetch([
      { status: 202, headers: { Location: op, "Retry-After": "1" } },
      {
        status: 429,
        headers: { "Retry-After": "12" },
        body: { errorCode: "TooManyRequests", message: "poll slower" },
      },
      { status: 200, headers: {}, body: { status: "Succeeded" } },
      { status: 200, headers: {}, body: { id: "item-9" } },
    ]);
    const res = await createCopyJobItem(createArgs, {
      ...deps(f),
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(res).toEqual({ ok: true, itemId: "item-9" });
    expect(sleeps).toEqual([1_000, 12_000]);
  });

  it("the caller's deadline caps LRO polling: a 202 whose first wait cannot fit ends pending — nothing slept, no poll fired", async () => {
    const f = fakeFetch([
      {
        status: 202,
        headers: {
          Location: "https://api.fabric.microsoft.com/v1/operations/op-1",
          "Retry-After": "5",
        },
      },
    ]);
    const sleeps: number[] = [];
    const res = await createCopyJobItem(
      { ...createArgs, deadlineAt: Date.now() + 1_000 },
      { ...deps(f), sleep: async (ms) => void sleeps.push(ms) },
    );
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_operation_pending");
    // Fabric ACCEPTED the create — the item may still appear, so the
    // outcome must be indeterminate, never "nothing happened".
    expect(!res.ok && res.indeterminate).toBe(true);
    expect(sleeps).toEqual([]);
    expect(f.calls).toHaveLength(1);
  });

  it("a poll throttled via errorCode on a non-429 status is retried, not failed", async () => {
    const op = "https://api.fabric.microsoft.com/v1/operations/op-1";
    const sleeps: number[] = [];
    const f = fakeFetch([
      { status: 202, headers: { Location: op, "Retry-After": "1" } },
      // RequestBlocked on a 400: same throttle classifier as request
      // operations — abandoning here would strand a succeeding create.
      {
        status: 400,
        headers: { "Retry-After": "3" },
        body: { errorCode: "RequestBlocked", message: "throttled" },
      },
      { status: 200, headers: {}, body: { status: "Succeeded" } },
      { status: 200, headers: {}, body: { id: "item-9" } },
    ]);
    const res = await createCopyJobItem(createArgs, {
      ...deps(f),
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(res).toEqual({ ok: true, itemId: "item-9" });
    expect(sleeps).toEqual([1_000, 3_000]);
  });

  it("an LRO sleep that overruns the window is rechecked — no authenticated poll fires past the deadline", async () => {
    const f = fakeFetch([
      {
        status: 202,
        headers: {
          Location: "https://api.fabric.microsoft.com/v1/operations/op-1",
          "Retry-After": "0",
        },
      },
    ]);
    const res = await createCopyJobItem(
      { ...createArgs, deadlineAt: Date.now() + 1_100 },
      {
        ...deps(f),
        // The 1s wait "fits", but the sleep itself overruns the window —
        // the post-sleep recheck must return pending instead of polling.
        sleep: async () => {
          await new Promise((r) => setTimeout(r, 1_300));
        },
      },
    );
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_operation_pending");
    expect(!res.ok && res.indeterminate).toBe(true);
    expect(f.calls).toHaveLength(1);
  });

  it("awaitLro never schedules a poll whose wait cannot fit in the remaining budget", async () => {
    const f = fakeFetch([
      {
        status: 202,
        headers: { Location: "https://api.fabric.microsoft.com/v1/operations/op-1", "Retry-After": "0" },
      },
      // Poll answers 429 with a Retry-After far beyond the remaining
      // budget — the wait must NOT be slept and no further poll issued.
      {
        status: 429,
        headers: { "Retry-After": "60" },
        body: { errorCode: "TooManyRequests", message: "later" },
      },
    ]);
    const res = await createCopyJobItem(createArgs, { ...deps(f), lroBudgetMs: 5000 });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("fabric_operation_pending");
    // Exactly two requests: the create POST and the single throttled poll.
    expect(f.calls).toHaveLength(2);
  });

  it("Task #514 — a poll fired near the deadline carries a capped timeout, never the original per-request timeout", async () => {
    const op = "https://api.fabric.microsoft.com/v1/operations/op-1";
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: unknown) => {
      calls.push(String(url));
      if (calls.length === 1) {
        const headers = new Map([
          ["location", op],
          ["retry-after", "0"],
        ]);
        return {
          status: 202,
          headers: { get: (n: string) => headers.get(n.toLowerCase()) ?? null },
          text: async () => "",
        } as unknown as Response;
      }
      // The poll dawdles past its (capped) timeout — reject exactly as an
      // aborted fetch does, so the REAL fabricFetch code stamps the
      // timeout it actually used into the transport error.
      const err = new Error("This operation was aborted");
      err.name = "AbortError";
      throw err;
    });
    const res = await createCopyJobItem(
      { ...createArgs, timeoutMs: 30_000, deadlineAt: Date.now() + 4_000 },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => {} },
    );
    expect(res.ok).toBe(false);
    // Accepted create + lost poll = outcome unknown, exactly as before.
    expect(!res.ok && res.indeterminate).toBe(true);
    const m = (!res.ok && res.error.match(/timed out after (\d+)ms/)) || null;
    expect(m).not.toBeNull();
    // ~4s remained in the caller's deadline when the poll fired: the poll
    // ran with that remainder, not the 30s per-request timeout.
    const usedTimeoutMs = Number(m![1]);
    expect(usedTimeoutMs).toBeLessThanOrEqual(4_000);
    expect(usedTimeoutMs).toBeGreaterThanOrEqual(MIN_LRO_REQUEST_MS);
    expect(calls).toHaveLength(2);
  });

  it("Task #514 — a result fetch that no longer fits the deadline is never fired: the create ends indeterminate-pending", async () => {
    const op = "https://api.fabric.microsoft.com/v1/operations/op-1";
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const f = fakeFetch([
        { status: 202, headers: { Location: op, "Retry-After": "0" } },
        { status: 200, headers: {}, body: { status: "Succeeded" } },
        // No third response on purpose: the result fetch must never fire.
      ]);
      const baseImpl = f.impl as unknown as (u: unknown, i?: RequestInit) => Promise<Response>;
      const fetchImpl = async (url: unknown, init?: RequestInit) => {
        const isPoll = f.calls.length === 1; // this call is the status poll
        const r = await baseImpl(url, init);
        // The poll itself was slow: by the time Succeeded arrives, less
        // than a real request's worth of the deadline remains.
        if (isPoll) offset += 9_500;
        return r;
      };
      const res = await createCopyJobItem(
        { ...createArgs, deadlineAt: Date.now() + 10_000 },
        { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => {} },
      );
      expect(res.ok).toBe(false);
      expect(!res.ok && res.error).toContain("fabric_operation_pending");
      expect(!res.ok && res.error).toContain("result");
      // The operation Succeeded — the item exists, only its id is unknown:
      // the same indeterminate recovery (adopt-by-name) as ever.
      expect(!res.ok && res.indeterminate).toBe(true);
      expect(f.calls).toHaveLength(2); // POST + poll — no result fetch
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #514 — a window too small for a real poll ends pending instead of firing a doomed sub-second request", async () => {
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const f = fakeFetch([
        {
          status: 202,
          headers: {
            Location: "https://api.fabric.microsoft.com/v1/operations/op-1",
            "Retry-After": "0",
          },
        },
      ]);
      const res = await createCopyJobItem(
        { ...createArgs, deadlineAt: Date.now() + 1_500 },
        {
          ...deps(f),
          // The 1s minimum wait fits the 1.5s window and the sleep runs
          // exactly as long as promised — leaving a 500ms remainder that
          // cannot hold a real request.
          sleep: async (ms) => {
            offset += ms;
          },
        },
      );
      expect(res.ok).toBe(false);
      expect(!res.ok && res.error).toContain("fabric_operation_pending");
      expect(!res.ok && res.indeterminate).toBe(true);
      expect(f.calls).toHaveLength(1); // the create POST only — no poll
    } finally {
      nowSpy.mockRestore();
    }
  });

  describe("withThrottleRetries", () => {
    const farDeadline = () => Date.now() + 120_000;

    it("returns a clean result untouched without sleeping", async () => {
      const sleeps: number[] = [];
      const out = await withThrottleRetries(
        async () => ({ ok: true as const }),
        () => undefined,
        { deadline: farDeadline(), sleep: async (ms) => void sleeps.push(ms) },
      );
      expect(out).toEqual({ result: { ok: true }, throttleExhausted: false });
      expect(sleeps).toEqual([]);
    });

    it("honors Retry-After exactly, then returns the successful retry", async () => {
      const sleeps: number[] = [];
      const attempts = [
        { ok: false as const, throttled: { retryAfterMs: 5000 } },
        { ok: true as const, throttled: undefined },
      ];
      let i = 0;
      const out = await withThrottleRetries(
        async () => attempts[i++],
        (r) => (r.ok ? undefined : r.throttled),
        { deadline: farDeadline(), sleep: async (ms) => void sleeps.push(ms) },
      );
      expect(out.throttleExhausted).toBe(false);
      expect(out.result.ok).toBe(true);
      expect(sleeps).toEqual([5000]);
    });

    it("backs off 2s/4s/8s without Retry-After, then reports the throttle as exhausted", async () => {
      const sleeps: number[] = [];
      let calls = 0;
      const out = await withThrottleRetries(
        async () => {
          calls += 1;
          return { ok: false as const, throttled: {} };
        },
        (r) => (r.ok ? undefined : r.throttled),
        { deadline: farDeadline(), sleep: async (ms) => void sleeps.push(ms) },
      );
      expect(out.throttleExhausted).toBe(true);
      expect(calls).toBe(1 + THROTTLE_MAX_RETRIES);
      expect(sleeps).toEqual([2000, 4000, 8000]);
    });

    it("a wait that cannot finish before the deadline is never slept — exhausted immediately", async () => {
      const sleeps: number[] = [];
      let calls = 0;
      const out = await withThrottleRetries(
        async () => {
          calls += 1;
          return { ok: false as const, throttled: { retryAfterMs: 3_600_000 } };
        },
        (r) => (r.ok ? undefined : r.throttled),
        { deadline: Date.now() + 10_000, sleep: async (ms) => void sleeps.push(ms) },
      );
      expect(out.throttleExhausted).toBe(true);
      expect(calls).toBe(1);
      expect(sleeps).toEqual([]);
    });

    it("a sleep that overruns the deadline is rechecked — no retry attempt starts past it", async () => {
      const sleeps: number[] = [];
      let calls = 0;
      const out = await withThrottleRetries(
        async () => {
          calls += 1;
          return { ok: false as const, throttled: { retryAfterMs: 1 } };
        },
        (r) => (r.ok ? undefined : r.throttled),
        {
          deadline: Date.now() + 20,
          // The 1ms wait "fits", but the sleep itself overruns the
          // deadline (event-loop lag in miniature) — the post-sleep
          // recheck must exhaust instead of firing another attempt.
          sleep: async (ms) => {
            sleeps.push(ms);
            await new Promise((r) => setTimeout(r, 60));
          },
        },
      );
      expect(out.throttleExhausted).toBe(true);
      expect(calls).toBe(1);
      expect(sleeps).toEqual([1]);
    });
  });
});

describe("throttle evidence recording (Task #513)", () => {
  // The retry machinery above is proven against SIMULATED throttles only.
  // These tests pin the EVIDENCE channel the pilot uses to compare real
  // Microsoft throttles against the parser: every throttle signal that
  // passes through fabricFetch must land in the observation ring with its
  // raw wire form, and the form classifier must agree with the parser
  // branch-for-branch.
  const runArgs = { token: "tok", workspaceId: "ws-1", itemId: "item-1" };
  const listArgs = { token: "tok", workspaceId: "ws-1" };

  beforeEach(() => {
    resetFabricThrottleObservations();
    warnSpy.mockClear();
  });

  it("records the raw wire form of a 429 — verbatim Retry-After, errorCode, and what the parser made of them", async () => {
    const f = fakeFetch([
      {
        status: 429,
        headers: { "Retry-After": "7" },
        body: { errorCode: "TooManyRequests", message: "slow down" },
      },
    ]);
    await runCopyJobOnDemand(runArgs, deps(f));
    const { total, observations } = getFabricThrottleObservations();
    expect(total).toBe(1);
    expect(observations).toHaveLength(1);
    const o = observations[0];
    expect(o.method).toBe("POST");
    expect(o.path).toContain("/workspaces/ws-1/items/item-1/jobs/instances");
    expect(o.status).toBe(429);
    expect(o.errorCode).toBe("TooManyRequests");
    expect(o.errorCodeInKnownList).toBe(true);
    expect(o.retryAfterRaw).toBe("7");
    expect(o.retryAfterForm).toBe("delta-seconds");
    expect(o.retryAfterParsedMs).toBe(7000);
    expect(Date.parse(o.at)).not.toBeNaN();
    // The durable copy: one structured log line per observation.
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0][0])).toContain("[fabricApi] throttle observed");
  });

  it("records HTTP-date and unparseable Retry-After forms distinctly", async () => {
    const httpDate = new Date(Date.now() + 30_000).toUTCString();
    const f = fakeFetch([
      { status: 429, headers: { "Retry-After": httpDate }, body: { errorCode: "Throttled" } },
      { status: 429, headers: { "Retry-After": "-1" }, body: { errorCode: "Throttled" } },
      { status: 429, headers: {}, body: { errorCode: "Throttled" } },
    ]);
    await listWorkspaceItems(listArgs, deps(f));
    await listWorkspaceItems(listArgs, deps(f));
    await listWorkspaceItems(listArgs, deps(f));
    const { observations } = getFabricThrottleObservations();
    expect(observations.map((o) => o.retryAfterForm)).toEqual([
      "http-date",
      "unparseable",
      "absent",
    ]);
    expect(observations[0].retryAfterRaw).toBe(httpDate);
    expect(observations[0].retryAfterParsedMs).toBeGreaterThan(20_000);
    expect(observations[0].retryAfterParsedMs).toBeLessThanOrEqual(30_000);
    // Unparseable and absent both mean "backoff fallback" — parsed stays null.
    expect(observations[1].retryAfterParsedMs).toBeNull();
    expect(observations[2].retryAfterRaw).toBeNull();
    expect(observations[2].retryAfterParsedMs).toBeNull();
  });

  it("flags an errorCode outside FABRIC_THROTTLE_ERROR_CODES — the misfile risk the pilot must catch", async () => {
    const f = fakeFetch([
      { status: 429, headers: { "Retry-After": "3" }, body: { errorCode: "BrandNewThrottleCode" } },
    ]);
    await listWorkspaceItems(listArgs, deps(f));
    const { observations } = getFabricThrottleObservations();
    expect(observations[0].errorCode).toBe("BrandNewThrottleCode");
    expect(observations[0].errorCodeInKnownList).toBe(false);
    expect(FABRIC_THROTTLE_ERROR_CODES.has("BrandNewThrottleCode")).toBe(false);
  });

  it("records a throttle errorCode on a non-429 status; plain failures and successes are never recorded", async () => {
    const f = fakeFetch([
      { status: 400, headers: {}, body: { errorCode: "RequestBlocked", message: "throttled" } },
      { status: 404, headers: {}, body: { errorCode: "ItemNotFound", message: "gone" } },
      { status: 200, headers: {}, body: { value: [] } },
    ]);
    await listWorkspaceItems(listArgs, deps(f));
    await listWorkspaceItems(listArgs, deps(f));
    await listWorkspaceItems(listArgs, deps(f));
    const { total, observations } = getFabricThrottleObservations();
    expect(total).toBe(1);
    expect(observations[0].status).toBe(400);
    expect(observations[0].errorCode).toBe("RequestBlocked");
    expect(observations[0].errorCodeInKnownList).toBe(true);
    expect(observations[0].retryAfterForm).toBe("absent");
  });

  it("keeps only the newest observations past the ring cap, while the total keeps counting", async () => {
    const overflow = 5;
    const n = THROTTLE_OBSERVATION_CAP + overflow;
    const f = fakeFetch(
      Array.from({ length: n }, (_, i) => ({
        status: 429,
        headers: { "Retry-After": String(i) },
        body: { errorCode: "TooManyRequests" },
      })),
    );
    for (let i = 0; i < n; i += 1) {
      await listWorkspaceItems(listArgs, deps(f));
    }
    const { total, observations } = getFabricThrottleObservations();
    expect(total).toBe(n);
    expect(observations).toHaveLength(THROTTLE_OBSERVATION_CAP);
    // Oldest entries were evicted: the first kept is #overflow, the last is #n-1.
    expect(observations[0].retryAfterRaw).toBe(String(overflow));
    expect(observations[observations.length - 1].retryAfterRaw).toBe(String(n - 1));
  });

  it("a mismatch observed early is NEVER lost to ring eviction — aggregates and the pinned store survive", async () => {
    const first = {
      status: 429,
      headers: { "Retry-After": "in a bit" },
      body: { errorCode: "BrandNewThrottleCode" },
    };
    const clean = Array.from({ length: THROTTLE_OBSERVATION_CAP + 5 }, () => ({
      status: 429,
      headers: { "Retry-After": "1" },
      body: { errorCode: "TooManyRequests" },
    }));
    const f = fakeFetch([first, ...clean]);
    for (let i = 0; i < 1 + clean.length; i += 1) {
      await listWorkspaceItems(listArgs, deps(f));
    }
    const e = getFabricThrottleObservations();
    // The ring evicted the early mismatch…
    expect(e.observations).toHaveLength(THROTTLE_OBSERVATION_CAP);
    expect(e.observations.some((o) => o.errorCode === "BrandNewThrottleCode")).toBe(false);
    // …but the aggregates still count it and the pinned store holds it verbatim.
    expect(e.total).toBe(1 + clean.length);
    expect(e.unknownErrorCodeCount).toBe(1);
    expect(e.distinctUnknownErrorCodes).toEqual(["BrandNewThrottleCode"]);
    expect(e.byRetryAfterForm.unparseable).toBe(1);
    expect(e.byRetryAfterForm["delta-seconds"]).toBe(clean.length);
    expect(e.mismatchObservations).toHaveLength(1);
    expect(e.mismatchObservations[0].errorCode).toBe("BrandNewThrottleCode");
    expect(e.mismatchObservations[0].retryAfterRaw).toBe("in a bit");
    expect(e.mismatchObservationsDropped).toBe(0);
  });

  it("stores long errorCode and Retry-After values VERBATIM — no truncation on the evidence path", async () => {
    const longCode = `X${"y".repeat(4999)}`;
    const longHeader = `Z${"q".repeat(2999)}`;
    const f = fakeFetch([
      { status: 429, headers: { "Retry-After": longHeader }, body: { errorCode: longCode } },
    ]);
    await listWorkspaceItems(listArgs, deps(f));
    const e = getFabricThrottleObservations();
    expect(e.observations[0].errorCode).toBe(longCode);
    expect(e.observations[0].errorCode).toHaveLength(5000);
    expect(e.observations[0].retryAfterRaw).toBe(longHeader);
    expect(e.observations[0].retryAfterRaw).toHaveLength(3000);
    // The pinned mismatch copy and the durable log line carry the full values too.
    expect(e.mismatchObservations[0].errorCode).toBe(longCode);
    expect(String(warnSpy.mock.calls[0][0])).toContain(longCode);
    expect(String(warnSpy.mock.calls[0][0])).toContain(longHeader);
  });

  it("past the pinned-store cap further mismatches are counted, never silently dropped", async () => {
    const n = THROTTLE_MISMATCH_KEEP_CAP + 3;
    const f = fakeFetch(
      Array.from({ length: n }, (_, i) => ({
        status: 429,
        headers: { "Retry-After": "?" },
        body: { errorCode: `Unknown${i}` },
      })),
    );
    for (let i = 0; i < n; i += 1) {
      await listWorkspaceItems(listArgs, deps(f));
    }
    const e = getFabricThrottleObservations();
    expect(e.mismatchObservations).toHaveLength(THROTTLE_MISMATCH_KEEP_CAP);
    expect(e.mismatchObservations[0].errorCode).toBe("Unknown0");
    expect(e.mismatchObservationsDropped).toBe(3);
    expect(e.unknownErrorCodeCount).toBe(n);
  });

  it("reset clears the ring, the pinned mismatch store, and every aggregate", async () => {
    const f = fakeFetch([
      { status: 429, headers: { "Retry-After": "nope" }, body: { errorCode: "WeirdCode" } },
    ]);
    await listWorkspaceItems(listArgs, deps(f));
    expect(getFabricThrottleObservations().total).toBe(1);
    resetFabricThrottleObservations();
    expect(getFabricThrottleObservations()).toEqual({
      total: 0,
      observations: [],
      byRetryAfterForm: { "delta-seconds": 0, "http-date": 0, unparseable: 0, absent: 0 },
      unknownErrorCodeCount: 0,
      distinctUnknownErrorCodes: [],
      mismatchObservations: [],
      mismatchObservationsDropped: 0,
    });
  });

  it("classifyRetryAfterForm agrees with parseRetryAfterMs branch-for-branch", () => {
    const headers: (string | null)[] = [
      null,
      "",
      "   ",
      "0",
      "7",
      "120",
      " 10 ",
      "-1",
      "+5",
      "3.5",
      "soon",
      "Wed, 21 Oct 2015 07:28:00 GMT",
      new Date(Date.now() + 30_000).toUTCString(),
      new Date(Date.now() - 30_000).toUTCString(),
    ];
    for (const h of headers) {
      const form = classifyRetryAfterForm(h);
      const parsed = parseRetryAfterMs(h);
      // The invariant the evidence record relies on: a header parses to a
      // wait exactly when its form is delta-seconds or http-date.
      expect(
        parsed !== undefined,
        `form/parse disagree for ${JSON.stringify(h)}: form=${form} parsed=${parsed}`,
      ).toBe(form === "delta-seconds" || form === "http-date");
    }
    expect(classifyRetryAfterForm(null)).toBe("absent");
    expect(classifyRetryAfterForm("7")).toBe("delta-seconds");
    expect(classifyRetryAfterForm("Wed, 21 Oct 2015 07:28:00 GMT")).toBe("http-date");
    expect(classifyRetryAfterForm("-1")).toBe("unparseable");
    expect(classifyRetryAfterForm("soon")).toBe("unparseable");
  });
});
